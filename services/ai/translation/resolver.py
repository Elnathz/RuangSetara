"""Resolve a full Indonesian utterance against a reviewed, context-aware manifest."""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
import json
from pathlib import Path
import re
from typing import Literal
from unicodedata import normalize

DEFAULT_CONTEXT_ID = "general"
TRANSITION_MS = 120
SAFE_CLIP_SLUG_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")
ALLOWED_CLIP_REVIEW_STATUSES = frozenset({"approved", "pending", "candidate", "rejected"})


class UnknownContextError(ValueError):
    """Raised when a caller requests a context_id outside the allowed registry."""


def validate_context(context_id: str, allowed_contexts: Collection[str] | None) -> None:
    """Only the general context is available without a registry."""
    contexts = (DEFAULT_CONTEXT_ID,) if allowed_contexts is None else allowed_contexts
    if not context_id or not context_id.strip() or context_id not in contexts:
        raise UnknownContextError(f"Unknown context_id: {context_id!r}")


@dataclass(frozen=True)
class ContextRegistry:
    version: str
    default_context_id: str
    context_ids: frozenset[str]
    target_counts: Mapping[str, int]

    @property
    def readable_context_ids(self) -> frozenset[str]:
        """Keep existing rooms and Studio assets readable after retiring Basis Data."""
        return self.context_ids | {"db_basic"}


@dataclass(frozen=True)
class Rule:
    aliases: tuple[str, ...]
    gloss_id: str
    variant: str
    review_status: str
    review_ref: str
    context_id: str = DEFAULT_CONTEXT_ID
    concept_id: str | None = None
    following_gloss_ids: tuple[str, ...] = ()

    @property
    def sequence(self) -> tuple[str, ...]:
        return (self.gloss_id, *self.following_gloss_ids)


@dataclass(frozen=True)
class Clip:
    clip_id: str
    duration_ms: int
    rig_version: str
    library_version: str
    variant: str
    review_status: str
    review_ref: str = ""
    source_id: str = ""
    license: str = ""
    sha256: str = ""


@dataclass(frozen=True)
class ClipManifest:
    schema_version: int
    library_version: str
    rig_version: str
    entries: Mapping[str, Clip]

    @property
    def approved_clips(self) -> dict[str, Clip]:
        """Return only approved clips that match manifest versions and provenance."""
        return {
            gloss_id: clip
            for gloss_id, clip in self.entries.items()
            if clip.review_status == "approved"
            and clip.rig_version == self.rig_version
            and clip.library_version == self.library_version
            and bool(clip.review_ref.strip())
            and bool(clip.license.strip())
            and bool(clip.source_id.strip())
            and bool(SHA256_HEX_RE.match(clip.sha256))
        }


@dataclass(frozen=True)
class Resolution:
    subtitle: str | None
    mode: Literal["supported", "text_only", "unrecognized"]
    cues: list[dict[str, str | int]]
    context_id: str = DEFAULT_CONTEXT_ID
    matched_concept_ids: tuple[str, ...] = ()
    unsupported_spans: tuple[str, ...] = ()
    reason: str | None = None
    versions: dict[str, str] = field(default_factory=dict)


def _phrase(text: str) -> str:
    # Preserve question marks, leading decimal separators and operators.
    words = normalize("NFC", text).casefold().split()
    phrase = " ".join(words)
    if phrase.endswith("."):
        return phrase[:-1].rstrip()
    if phrase.endswith("!") and phrase[:-1].rstrip()[-1:].isalpha():
        return phrase[:-1].rstrip()
    return phrase


def load_contexts(path: Path) -> ContextRegistry:
    """Load and validate assets/catalog/contexts.json."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    version = str(raw.get("version", "")).strip()
    default_id = str(raw.get("default_context_id", "")).strip()
    entries = raw.get("contexts")
    if not version or default_id != DEFAULT_CONTEXT_ID or not isinstance(entries, list) or not entries:
        raise ValueError("Invalid contexts.json schema")

    targets: dict[str, int] = {}
    for item in entries:
        ctx_id = str(item.get("id", "")).strip()
        target = item.get("target_count")
        if not ctx_id or ctx_id in targets or type(target) is not int or target < 0:
            raise ValueError(f"Invalid context entry: {item!r}")
        targets[ctx_id] = target

    if default_id not in targets:
        raise ValueError("default_context_id missing from contexts list")

    return ContextRegistry(
        version=version,
        default_context_id=default_id,
        context_ids=frozenset(targets),
        target_counts=targets,
    )


def load_glossary(
    path: Path,
    *,
    allowed_contexts: Collection[str] | None = None,
    default_variant: str = "",
) -> tuple[Rule, ...]:
    """Load assets/catalog/glossary.jsonl into Rule objects.

    Planned/unreviewed entries are preserved with their non-approved status so
    resolve() never activates motion for unapproved concepts.
    """
    rules: list[Rule] = []
    seen_concepts: set[str] = set()
    for line_no, raw_line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        line = raw_line.strip()
        if not line:
            continue
        item = json.loads(line)
        concept_id = str(item.get("concept_id", "")).strip()
        ctx_id = str(item.get("context_id", "")).strip()
        term_id = str(item.get("term_id", "")).strip()
        aliases_raw = item.get("aliases", [])
        following = item.get("following_gloss_ids", [])
        if not isinstance(following, list) or any(
            not isinstance(value, str) or not value.strip() for value in following
        ):
            raise ValueError(f"Invalid following_gloss_ids at line {line_no}")
        review_ref = item.get("semantic_review_ref")
        status = str(item.get("status", "")).strip()
        if not concept_id or concept_id in seen_concepts:
            raise ValueError(f"Duplicate or empty concept_id at line {line_no}")
        if not ctx_id or (allowed_contexts is not None and ctx_id not in allowed_contexts):
            raise ValueError(f"Invalid context_id {ctx_id!r} at line {line_no}")
        if not term_id or not isinstance(aliases_raw, list) or not status:
            raise ValueError(f"Invalid glossary entry at line {line_no}")
        seen_concepts.add(concept_id)
        aliases = tuple(dict.fromkeys([term_id, *(str(a).strip() for a in aliases_raw if str(a).strip())]))
        rules.append(
            Rule(
                aliases=aliases,
                gloss_id=str(item.get("gloss_id") or "").strip(),
                variant=str(item.get("variant") or default_variant).strip(),
                review_status=status,
                review_ref=review_ref.strip() if isinstance(review_ref, str) else "",
                context_id=ctx_id,
                concept_id=concept_id,
                following_gloss_ids=tuple(value.strip() for value in following),
            )
        )
    return tuple(rules)


def load_clip_manifest(path: Path) -> ClipManifest:
    """Load and strictly validate assets/catalog/clips.json (fail-closed)."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError("Invalid clips.json schema: root must be a JSON object")

    schema_version = raw.get("schema_version")
    library_version = str(raw.get("library_version", "")).strip()
    rig_version = str(raw.get("rig_version", "")).strip()
    raw_clips = raw.get("clips")

    if type(schema_version) is not int or schema_version != 1:
        raise ValueError("Invalid clips.json schema_version (expected 1)")
    if not SAFE_CLIP_SLUG_RE.match(library_version):
        raise ValueError(f"Invalid clips.json library_version: {library_version!r}")
    if not rig_version:
        raise ValueError("Invalid clips.json rig_version")
    if not isinstance(raw_clips, list):
        raise ValueError("Invalid clips.json: clips must be an array")

    entries: dict[str, Clip] = {}
    for idx, item in enumerate(raw_clips):
        if not isinstance(item, dict):
            raise ValueError(f"Invalid clip entry at index {idx}")

        gloss_id = str(item.get("gloss_id", "")).strip()
        clip_id = str(item.get("clip_id", "")).strip()
        duration_ms = item.get("duration_ms")
        item_rig = str(item.get("rig_version", "")).strip()
        item_lib = str(item.get("library_version", "")).strip()
        variant = str(item.get("variant", "")).strip()
        review_status = str(item.get("review_status", "")).strip()
        review_ref = str(item.get("review_ref") or "").strip()
        source_id = str(item.get("source_id") or "").strip()
        license_id = str(item.get("license") or "").strip()
        sha256 = str(item.get("sha256") or "").strip().lower()

        if not gloss_id or gloss_id in entries:
            raise ValueError(f"Duplicate or empty gloss_id at index {idx}")
        if not SAFE_CLIP_SLUG_RE.match(clip_id):
            raise ValueError(f"Invalid clip_id {clip_id!r} at index {idx}")
        if type(duration_ms) is not int or duration_ms <= 0 or duration_ms > 600_000:
            raise ValueError(f"Invalid duration_ms at index {idx}")
        if not item_rig or not item_lib or not variant:
            raise ValueError(f"Missing version or variant at index {idx}")
        if review_status not in ALLOWED_CLIP_REVIEW_STATUSES:
            raise ValueError(f"Invalid review_status {review_status!r} at index {idx}")

        if review_status == "approved":
            if item_rig != rig_version or item_lib != library_version:
                raise ValueError(f"Approved clip version mismatch at index {idx}")
            if not review_ref or not source_id or not license_id:
                raise ValueError(
                    f"Approved clip {clip_id!r} requires review_ref, source_id, and license"
                )
            if not SHA256_HEX_RE.match(sha256):
                raise ValueError(f"Approved clip {clip_id!r} requires valid 64-hex sha256")

        entries[gloss_id] = Clip(
            clip_id=clip_id,
            duration_ms=duration_ms,
            rig_version=item_rig,
            library_version=item_lib,
            variant=variant,
            review_status=review_status,
            review_ref=review_ref,
            source_id=source_id,
            license=license_id,
            sha256=sha256,
        )

    return ClipManifest(
        schema_version=schema_version,
        library_version=library_version,
        rig_version=rig_version,
        entries=entries,
    )


def resolve(
    text: str,
    rules: Sequence[Rule],
    manifest: Mapping[str, Clip],
    *,
    variant: str,
    rig_version: str,
    library_version: str,
    context_id: str = DEFAULT_CONTEXT_ID,
    allowed_contexts: Collection[str] | None = None,
    glossary_version: str = "",
    transition_ms: int = TRANSITION_MS,
) -> Resolution:
    """Use only the reviewed sequence for a whole phrase. Never join word matches."""
    validate_context(context_id, allowed_contexts)
    if type(transition_ms) is not int or transition_ms < 0:
        raise ValueError("transition_ms must be a non-negative integer")

    versions = {
        "glossary_version": glossary_version,
        "library_version": library_version,
        "rig_version": rig_version,
    }

    if not text.strip():
        return Resolution(
            None,
            "unrecognized",
            [],
            context_id=context_id,
            reason="stt_unrecognized",
            versions=versions,
        )

    def fallback(reason: str, concepts: tuple[str, ...] = ()) -> Resolution:
        return Resolution(
            text,
            "text_only",
            [],
            context_id=context_id,
            matched_concept_ids=concepts,
            unsupported_spans=(text,),
            reason=reason,
            versions=versions,
        )

    phrase = _phrase(text)
    if not phrase or not all(v.strip() for v in (variant, rig_version, library_version)):
        return fallback("no_supported_sign")

    active_scopes = {context_id, DEFAULT_CONTEXT_ID}
    scoped_matches = [
        rule
        for rule in rules
        if rule.context_id in active_scopes
        and any(_phrase(alias) == phrase for alias in rule.aliases)
    ]
    # Review status determines clip eligibility, not the meaning of an alias.
    meanings = {
        ("concept", rule.concept_id) if rule.concept_id else ("sequence", rule.sequence)
        for rule in scoped_matches
    }
    if len(meanings) > 1:
        return fallback("ambiguous_context")

    approved_matches = [
        rule
        for rule in scoped_matches
        if rule.review_status == "approved"
        and isinstance(rule.review_ref, str)
        and rule.review_ref.strip()
        and rule.variant == variant
        and rule.gloss_id.strip()
        and all(isinstance(g, str) and g.strip() for g in rule.following_gloss_ids)
    ]

    sequences = {rule.sequence for rule in approved_matches}
    if len(sequences) > 1:
        return fallback("ambiguous_context")
    if not sequences:
        reason = "missing_approved_clip" if scoped_matches else "no_supported_sign"
        return fallback(reason)

    matched_concepts = tuple(sorted({r.concept_id for r in approved_matches if r.concept_id}))
    cues: list[dict[str, str | int]] = []
    at_ms = previous_ms = 0
    for gloss_id in sequences.pop():
        clip = manifest.get(gloss_id)
        if (
            clip is None
            or clip.review_status != "approved"
            or clip.variant != variant
            or clip.rig_version != rig_version
            or clip.library_version != library_version
            or not clip.clip_id.strip()
            or type(clip.duration_ms) is not int
            or clip.duration_ms <= 0
        ):
            return fallback("missing_approved_clip", matched_concepts)

        # Blend inside the cue window without extending the subtitle timeline.
        cues.append({
            "clip_id": clip.clip_id,
            "at_ms": at_ms,
            "duration_ms": clip.duration_ms,
            "transition_ms": min(transition_ms, previous_ms // 2, clip.duration_ms // 2),
        })
        at_ms += clip.duration_ms
        previous_ms = clip.duration_ms
    return Resolution(
        text,
        "supported",
        cues,
        context_id=context_id,
        matched_concept_ids=matched_concepts,
        unsupported_spans=(),
        reason=None,
        versions=versions,
    )
