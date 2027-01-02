"""Fail-closed BISINDO canonical clip validator, publisher, and catalog verifier.

Bridges reviewed local clips into the web runtime library:
- Validates canonical JSON clips with 1:1 parity against
  apps/web/features/avatar/contracts.ts:validateCanonicalClip
- Enforces mandatory human review_ref, license, source_id, and variant
- Publishes normalized JSON to apps/web/public/animations/<library_version>/<clip_id>.json
- Atomically updates assets/catalog/clips.json and the matching concept in glossary.jsonl
- Verifies full catalog + file SHA-256 + resolver consistency (--verify-catalog)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
AI_ROOT = REPO_ROOT / "services" / "ai"
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

from translation.resolver import (  # noqa: E402
    SAFE_CLIP_SLUG_RE,
    load_clip_manifest,
    load_contexts,
    load_glossary,
    resolve,
)

SUPPORTED_RIG_VERSION = "rs-humanoid-v1"
PLACEHOLDER_REFS = frozenset({"tbd", "todo", "pending", "none", "null", "n/a", "test", "draft"})
_MAX_DURATION_MS = 600_000


def _is_finite_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def validate_canonical_clip(
    raw: Any,
    *,
    expected_rig_version: str = SUPPORTED_RIG_VERSION,
) -> dict[str, Any]:
    """Validate and normalize a canonical VRM clip JSON (parity with contracts.ts)."""
    if not isinstance(raw, dict):
        raise ValueError("Clip JSON root must be an object")

    clip_id = raw.get("clip_id")
    if not isinstance(clip_id, str) or not SAFE_CLIP_SLUG_RE.match(clip_id.strip()):
        raise ValueError("Invalid clip_id (must match [A-Za-z0-9._-]{1,128})")
    clip_id = clip_id.strip()

    rig_version = raw.get("rig_version")
    if not isinstance(rig_version, str) or rig_version.strip() != expected_rig_version:
        raise ValueError(
            f"rig_version mismatch: expected {expected_rig_version!r}, got {rig_version!r}"
        )

    duration_ms = raw.get("duration_ms")
    if (
        not _is_finite_number(duration_ms)
        or duration_ms <= 0
        or duration_ms > _MAX_DURATION_MS
    ):
        raise ValueError("duration_ms must be a finite positive number <= 600000")
    duration_ms_int = int(round(duration_ms))
    if duration_ms_int <= 0:
        raise ValueError("duration_ms must round to a positive integer")

    tracks_raw = raw.get("tracks")
    if not isinstance(tracks_raw, list) or not tracks_raw:
        raise ValueError("tracks must be a non-empty list of bone tracks")

    validated_tracks: list[dict[str, Any]] = []
    for t_idx, item in enumerate(tracks_raw):
        if not isinstance(item, dict):
            raise ValueError(f"Track {t_idx} must be an object")
        bone = item.get("bone")
        if not isinstance(bone, str) or not bone.strip():
            raise ValueError(f"Track {t_idx} missing valid bone name")
        t_ms = item.get("t_ms")
        q_xyzw = item.get("q_xyzw")
        if not isinstance(t_ms, list) or not isinstance(q_xyzw, list):
            raise ValueError(f"Track {bone!r} must contain t_ms and q_xyzw arrays")
        if not t_ms or len(t_ms) != len(q_xyzw):
            raise ValueError(f"Track {bone!r} t_ms and q_xyzw must be non-empty and equal length")

        times: list[int | float] = []
        quats: list[list[float]] = []
        prev_t = -1.0
        for k_idx, (t_val, q_val) in enumerate(zip(t_ms, q_xyzw)):
            if not _is_finite_number(t_val) or t_val < 0 or t_val < prev_t:
                raise ValueError(f"Track {bone!r} keyframe {k_idx} has invalid timestamp {t_val!r}")
            if (
                not isinstance(q_val, list)
                or len(q_val) != 4
                or not all(_is_finite_number(c) for c in q_val)
            ):
                raise ValueError(f"Track {bone!r} keyframe {k_idx} requires 4 finite quaternion values")
            norm = math.sqrt(sum(float(c) * float(c) for c in q_val))
            if norm < 1e-6:
                raise ValueError(f"Track {bone!r} keyframe {k_idx} has zero-norm quaternion")
            prev_t = float(t_val)
            times.append(int(t_val) if isinstance(t_val, int) else round(float(t_val), 3))
            quats.append([round(float(c) / norm, 6) for c in q_val])

        validated_tracks.append({"bone": bone.strip(), "t_ms": times, "q_xyzw": quats})

    validated_expressions: list[dict[str, Any]] = []
    if raw.get("expression_tracks") is not None:
        expr_raw = raw.get("expression_tracks")
        if not isinstance(expr_raw, list):
            raise ValueError("expression_tracks must be an array")
        for e_idx, item in enumerate(expr_raw):
            if not isinstance(item, dict):
                raise ValueError(f"expression_tracks[{e_idx}] must be an object")
            expr = item.get("expression")
            t_ms = item.get("t_ms")
            values = item.get("values")
            if (
                not isinstance(expr, str)
                or not expr.strip()
                or not isinstance(t_ms, list)
                or not isinstance(values, list)
                or not t_ms
                or len(t_ms) != len(values)
            ):
                raise ValueError(f"Invalid expression_tracks entry at index {e_idx}")
            times_e: list[int | float] = []
            vals_e: list[float] = []
            prev_t = -1.0
            for t_val, v_val in zip(t_ms, values):
                if not _is_finite_number(t_val) or t_val < 0 or t_val < prev_t or not _is_finite_number(v_val):
                    raise ValueError(f"Invalid keyframe in expression {expr!r}")
                prev_t = float(t_val)
                times_e.append(int(t_val) if isinstance(t_val, int) else round(float(t_val), 3))
                vals_e.append(round(min(1.0, max(0.0, float(v_val))), 6))
            validated_expressions.append(
                {"expression": expr.strip(), "t_ms": times_e, "values": vals_e}
            )

    normalized: dict[str, Any] = {
        "clip_id": clip_id,
        "rig_version": expected_rig_version,
        "duration_ms": duration_ms_int,
        "tracks": validated_tracks,
    }
    if _is_finite_number(raw.get("fps_source")) and float(raw["fps_source"]) > 0:
        normalized["fps_source"] = raw["fps_source"]
    if validated_expressions:
        normalized["expression_tracks"] = validated_expressions
    if isinstance(raw.get("label"), str) and raw["label"].strip():
        normalized["label"] = raw["label"].strip()
    if isinstance(raw.get("review_status"), str) and raw["review_status"].strip():
        normalized["review_status"] = raw["review_status"].strip()
    return normalized


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    try:
        data = text.encode("utf-8")
        with tmp.open("wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def _validate_review_provenance(
    *,
    review_ref: str,
    license_id: str,
    source_id: str,
    variant: str,
) -> tuple[str, str, str, str]:
    ref = review_ref.strip()
    lic = license_id.strip()
    src = source_id.strip()
    var = variant.strip()
    if not ref or ref.casefold() in PLACEHOLDER_REFS or len(ref) < 4:
        raise ValueError("review_ref must be a real, non-placeholder human review reference")
    if not lic or lic.casefold() in PLACEHOLDER_REFS:
        raise ValueError("license is required (e.g. 'CC BY 4.0')")
    if not src or src.casefold() in PLACEHOLDER_REFS:
        raise ValueError("source_id is required (e.g. 'D3:Sapaan/Halo/Halo_041.npy')")
    if not var or not re.match(r"^[A-Za-z0-9._-]{2,64}$", var):
        raise ValueError("variant must be a valid identifier (e.g. 'bisindo')")
    return ref, lic, src, var


def verify_catalog(
    *,
    catalog_dir: Path,
    public_animations_dir: Path,
    candidate_clip_files: dict[Path, bytes] | None = None,
) -> dict[str, Any]:
    """Verify contexts.json, glossary.jsonl, clips.json, and published clip files end-to-end."""
    registry = load_contexts(catalog_dir / "contexts.json")
    rules = load_glossary(
        catalog_dir / "glossary.jsonl",
        allowed_contexts=registry.context_ids,
    )
    clip_manifest = load_clip_manifest(catalog_dir / "clips.json")

    approved_clips = clip_manifest.approved_clips
    overrides = candidate_clip_files or {}
    seen_paths: dict[Path, str] = {}
    for gloss_id, clip in approved_clips.items():
        clip_file = public_animations_dir / clip.library_version / f"{clip.clip_id}.json"
        if clip_file in seen_paths:
            raise ValueError(
                f"Duplicate published clip path {clip_file} shared by "
                f"{seen_paths[clip_file]!r} and {gloss_id!r}"
            )
        seen_paths[clip_file] = gloss_id
        if clip_file in overrides:
            raw_bytes = overrides[clip_file]
        else:
            if not clip_file.is_file():
                raise ValueError(
                    f"Missing published clip file for {gloss_id!r}: {clip_file}"
                )
            raw_bytes = clip_file.read_bytes()
        actual_sha = hashlib.sha256(raw_bytes).hexdigest()
        if actual_sha != clip.sha256:
            raise ValueError(
                f"SHA-256 mismatch for {clip_file}: expected {clip.sha256}, got {actual_sha}"
            )
        parsed = validate_canonical_clip(
            json.loads(raw_bytes.decode("utf-8")),
            expected_rig_version=clip_manifest.rig_version,
        )
        if parsed["clip_id"] != clip.clip_id or parsed["duration_ms"] != clip.duration_ms:
            raise ValueError(f"Clip metadata mismatch between clips.json and {clip_file}")

    approved_rules = [r for r in rules if r.review_status == "approved"]
    for rule in approved_rules:
        res = resolve(
            rule.aliases[0],
            rules,
            approved_clips,
            variant=rule.variant,
            rig_version=clip_manifest.rig_version,
            library_version=clip_manifest.library_version,
            context_id=rule.context_id,
            allowed_contexts=registry.readable_context_ids,
            glossary_version=registry.version,
        )
        if res.mode != "supported" or not res.cues:
            raise ValueError(
                f"Approved rule {rule.concept_id!r} failed resolution: mode={res.mode} reason={res.reason}"
            )

    return {
        "glossary_version": registry.version,
        "library_version": clip_manifest.library_version,
        "rig_version": clip_manifest.rig_version,
        "total_concepts": len(rules),
        "approved_rules": len(approved_rules),
        "approved_clips": len(approved_clips),
    }


def publish_approved_clip(
    *,
    clip_source: Path,
    concept_id: str,
    gloss_id: str,
    variant: str,
    review_ref: str,
    license_id: str,
    source_id: str,
    catalog_dir: Path,
    public_animations_dir: Path,
    dry_run: bool = False,
    allow_shared_gloss_update: bool = False,
) -> dict[str, Any]:
    """Validate and promote a human-reviewed clip into clips.json, glossary.jsonl, and public/animations."""
    ref, lic, src, var = _validate_review_provenance(
        review_ref=review_ref,
        license_id=license_id,
        source_id=source_id,
        variant=variant,
    )
    concept_id = concept_id.strip()
    gloss_id = gloss_id.strip()
    if not concept_id or not gloss_id:
        raise ValueError("concept_id and gloss_id are required")

    clips_path = catalog_dir / "clips.json"
    glossary_path = catalog_dir / "glossary.jsonl"
    contexts_path = catalog_dir / "contexts.json"

    registry = load_contexts(contexts_path)
    manifest = load_clip_manifest(clips_path)

    raw_clip = json.loads(clip_source.read_text(encoding="utf-8"))
    normalized = validate_canonical_clip(
        raw_clip,
        expected_rig_version=manifest.rig_version,
    )
    normalized["review_status"] = "approved"
    clip_bytes = (json.dumps(normalized, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    clip_sha = hashlib.sha256(clip_bytes).hexdigest()

    glossary_lines = glossary_path.read_text(encoding="utf-8").splitlines()
    updated_lines: list[str] = []
    matched_term = None
    other_concepts: set[str] = set()
    for line in glossary_lines:
        stripped = line.strip()
        if not stripped:
            continue
        item = json.loads(stripped)
        item_concept = item.get("concept_id")
        if item.get("gloss_id") == gloss_id and item_concept != concept_id and isinstance(item_concept, str):
            other_concepts.add(item_concept)
        if item_concept == concept_id:
            item["gloss_id"] = gloss_id
            item["variant"] = var
            item["status"] = "approved"
            item["semantic_review_ref"] = ref
            matched_term = item["term_id"]
        updated_lines.append(json.dumps(item, ensure_ascii=False, separators=(",", ":")))

    if matched_term is None:
        raise ValueError(f"concept_id {concept_id!r} not found in {glossary_path}")

    raw_manifest = json.loads(clips_path.read_text(encoding="utf-8"))
    existing = {entry["gloss_id"]: entry for entry in raw_manifest.get("clips", [])}

    # Prevent two distinct gloss_ids from targeting the same published <library_version>/<clip_id>.json path.
    collisions = sorted(
        key
        for key, entry in existing.items()
        if key != gloss_id
        and entry.get("clip_id") == normalized["clip_id"]
        and entry.get("library_version", manifest.library_version) == manifest.library_version
    )
    if collisions:
        raise ValueError(
            f"clip_id {normalized['clip_id']!r} is already used by gloss_id(s) {collisions}"
        )

    new_entry = {
        "gloss_id": gloss_id,
        "clip_id": normalized["clip_id"],
        "duration_ms": normalized["duration_ms"],
        "rig_version": manifest.rig_version,
        "library_version": manifest.library_version,
        "variant": var,
        "review_status": "approved",
        "review_ref": ref,
        "source_id": src,
        "license": lic,
        "sha256": clip_sha,
    }

    prev_entry = existing.get(gloss_id)
    if other_concepts and prev_entry != new_entry and not allow_shared_gloss_update:
        raise ValueError(
            f"gloss_id {gloss_id!r} is shared with other concept(s) {sorted(other_concepts)}; "
            "pass allow_shared_gloss_update=True (--allow-shared-gloss-update) after reviewing all affected concepts"
        )

    existing[gloss_id] = new_entry
    raw_manifest["clips"] = [existing[k] for k in sorted(existing)]

    target_file = public_animations_dir / manifest.library_version / f"{normalized['clip_id']}.json"
    candidate_manifest_text = json.dumps(raw_manifest, ensure_ascii=False, indent=2) + "\n"
    candidate_glossary_text = "\n".join(updated_lines) + "\n"

    # Pre-validate the full candidate catalog (including resolver consistency for all approved rules)
    # in an isolated staging dir before touching any active file on disk.
    with tempfile.TemporaryDirectory(prefix="rs-catalog-verify-") as tmp_dir:
        stage_catalog = Path(tmp_dir)
        shutil.copy2(contexts_path, stage_catalog / "contexts.json")
        (stage_catalog / "clips.json").write_text(candidate_manifest_text, encoding="utf-8")
        (stage_catalog / "glossary.jsonl").write_text(candidate_glossary_text, encoding="utf-8")
        verify_catalog(
            catalog_dir=stage_catalog,
            public_animations_dir=public_animations_dir,
            candidate_clip_files={target_file: clip_bytes},
        )

    if not dry_run:
        _atomic_write_text(target_file, clip_bytes.decode("utf-8"))
        _atomic_write_text(clips_path, candidate_manifest_text)
        _atomic_write_text(glossary_path, candidate_glossary_text)
        verify_catalog(
            catalog_dir=catalog_dir,
            public_animations_dir=public_animations_dir,
        )

    return {
        "concept_id": concept_id,
        "term_id": matched_term,
        "gloss_id": gloss_id,
        "clip_id": normalized["clip_id"],
        "duration_ms": normalized["duration_ms"],
        "library_version": manifest.library_version,
        "rig_version": manifest.rig_version,
        "target_file": str(target_file),
        "sha256": clip_sha,
        "glossary_version": registry.version,
        "affected_concepts": sorted({concept_id, *other_concepts}),
        "dry_run": dry_run,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify-catalog", action="store_true", help="Verify catalog and published clips only")
    parser.add_argument("--clip", type=Path, help="Path to local canonical clip JSON")
    parser.add_argument("--concept-id", help="Target concept_id in assets/catalog/glossary.jsonl")
    parser.add_argument("--gloss-id", help="Unique gloss_id to bind in clips.json and glossary.jsonl")
    parser.add_argument("--variant", default="bisindo", help="BISINDO regional variant identifier")
    parser.add_argument("--review-ref", help="Human Deaf reviewer reference ID (required)")
    parser.add_argument("--license", dest="license_id", help="Verified source license (e.g. 'CC BY 4.0')")
    parser.add_argument("--source-id", help="Provenance reference (e.g. 'D3:Sapaan/Halo/Halo_041.npy')")
    parser.add_argument("--dry-run", action="store_true", help="Validate without writing files")
    parser.add_argument(
        "--allow-shared-gloss-update",
        action="store_true",
        help="Explicitly confirm overwriting a gloss_id shared by multiple concepts",
    )
    parser.add_argument("--catalog-dir", type=Path, default=REPO_ROOT / "assets" / "catalog")
    parser.add_argument(
        "--public-animations-dir",
        type=Path,
        default=REPO_ROOT / "apps" / "web" / "public" / "animations",
    )
    args = parser.parse_args(argv)

    if args.verify_catalog:
        summary = verify_catalog(
            catalog_dir=args.catalog_dir,
            public_animations_dir=args.public_animations_dir,
        )
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0

    required = ("clip", "concept_id", "gloss_id", "review_ref", "license_id", "source_id")
    missing = [name for name in required if not getattr(args, name)]
    if missing:
        parser.error(f"Missing required arguments for publish: {', '.join(missing)}")

    result = publish_approved_clip(
        clip_source=args.clip,
        concept_id=args.concept_id,
        gloss_id=args.gloss_id,
        variant=args.variant,
        review_ref=args.review_ref,
        license_id=args.license_id,
        source_id=args.source_id,
        catalog_dir=args.catalog_dir,
        public_animations_dir=args.public_animations_dir,
        dry_run=args.dry_run,
        allow_shared_gloss_update=args.allow_shared_gloss_update,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
