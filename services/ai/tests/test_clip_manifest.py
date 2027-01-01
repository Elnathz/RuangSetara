"""Tests for BISINDO animation library manifest loader and fail-closed clip publisher."""

from __future__ import annotations

import importlib.util
import json
import shutil
from pathlib import Path

import pytest

from translation.resolver import load_clip_manifest, load_contexts, load_glossary, resolve

REPO_ROOT = Path(__file__).resolve().parents[3]


def _load_publish_module():
    spec = importlib.util.spec_from_file_location(
        "publish_clip",
        REPO_ROOT / "tools" / "motion" / "publish_clip.py",
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _sample_clip(*, clip_id: str = "halo_v1", rig_version: str = "rs-humanoid-v1") -> dict:
    return {
        "clip_id": clip_id,
        "rig_version": rig_version,
        "duration_ms": 1400,
        "fps_source": 30,
        "label": "Halo",
        "tracks": [
            {
                "bone": "rightUpperArm",
                "t_ms": [0, 700, 1400],
                "q_xyzw": [
                    [0.0, 0.0, 0.0, 1.0],
                    [0.0, 0.5, 0.0, 0.866025],
                    [0.0, 0.0, 0.0, 1.0],
                ],
            }
        ],
        "expression_tracks": [
            {"expression": "happy", "t_ms": [0, 700, 1400], "values": [0.0, 0.6, 0.0]}
        ],
    }


def test_repo_clips_manifest_is_valid_and_honestly_empty():
    catalog = REPO_ROOT / "assets" / "catalog"
    manifest = load_clip_manifest(catalog / "clips.json")
    assert manifest.schema_version == 1
    assert manifest.library_version == "rs-lib-v1"
    assert manifest.rig_version == "rs-humanoid-v1"
    assert manifest.entries == {}
    assert manifest.approved_clips == {}

    mod = _load_publish_module()
    summary = mod.verify_catalog(
        catalog_dir=catalog,
        public_animations_dir=REPO_ROOT / "apps" / "web" / "public" / "animations",
    )
    assert summary["approved_clips"] == 0
    assert summary["approved_rules"] == 0
    assert summary["total_concepts"] == 100


@pytest.mark.parametrize(
    "override",
    [
        {"review_ref": ""},
        {"license": ""},
        {"source_id": ""},
        {"sha256": "not-a-sha"},
        {"rig_version": "rs-humanoid-v2"},
        {"library_version": "rs-lib-v99"},
        {"clip_id": "../escape"},
        {"duration_ms": 0},
    ],
)
def test_load_clip_manifest_rejects_incomplete_or_mismatched_approved_entries(
    tmp_path: Path, override: dict
):
    entry = {
        "gloss_id": "bisindo:halo",
        "clip_id": "halo_v1",
        "duration_ms": 1400,
        "rig_version": "rs-humanoid-v1",
        "library_version": "rs-lib-v1",
        "variant": "bisindo",
        "review_status": "approved",
        "review_ref": "REV-2027-01-02-01",
        "source_id": "D3:Sapaan/Halo/Halo_041.npy",
        "license": "CC BY 4.0",
        "sha256": "a" * 64,
        **override,
    }
    manifest_file = tmp_path / "clips.json"
    manifest_file.write_text(
        json.dumps(
            {
                "schema_version": 1,
                "library_version": "rs-lib-v1",
                "rig_version": "rs-humanoid-v1",
                "clips": [entry],
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(ValueError):
        load_clip_manifest(manifest_file)


def test_load_clip_manifest_keeps_pending_clips_out_of_approved_clips(tmp_path: Path):
    manifest_file = tmp_path / "clips.json"
    manifest_file.write_text(
        json.dumps(
            {
                "schema_version": 1,
                "library_version": "rs-lib-v1",
                "rig_version": "rs-humanoid-v1",
                "clips": [
                    {
                        "gloss_id": "bisindo:halo",
                        "clip_id": "halo_v1",
                        "duration_ms": 1400,
                        "rig_version": "rs-humanoid-v1",
                        "library_version": "rs-lib-v1",
                        "variant": "bisindo",
                        "review_status": "pending",
                        "review_ref": None,
                        "source_id": "D3:Sapaan/Halo/Halo_041.npy",
                        "license": "CC BY 4.0",
                        "sha256": "",
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    manifest = load_clip_manifest(manifest_file)
    assert "bisindo:halo" in manifest.entries
    assert manifest.approved_clips == {}


def test_validate_canonical_clip_parity_rejects_bad_rig_quats_and_timestamps():
    mod = _load_publish_module()

    ok = mod.validate_canonical_clip(_sample_clip())
    assert ok["clip_id"] == "halo_v1"
    assert ok["duration_ms"] == 1400

    with pytest.raises(ValueError, match="rig_version"):
        mod.validate_canonical_clip(_sample_clip(rig_version="wrong-rig"))

    bad_quat = _sample_clip()
    bad_quat["tracks"][0]["q_xyzw"][0] = [0.0, 0.0, 0.0, 0.0]
    with pytest.raises(ValueError, match="zero-norm"):
        mod.validate_canonical_clip(bad_quat)

    unsorted = _sample_clip()
    unsorted["tracks"][0]["t_ms"] = [0, 800, 400]
    with pytest.raises(ValueError, match="timestamp"):
        mod.validate_canonical_clip(unsorted)


def test_publish_approved_clip_roundtrip_and_tamper_detection(tmp_path: Path):
    mod = _load_publish_module()
    catalog = tmp_path / "catalog"
    public_anims = tmp_path / "public" / "animations"
    catalog.mkdir()
    for name in ("contexts.json", "glossary.jsonl", "clips.json"):
        shutil.copy2(REPO_ROOT / "assets" / "catalog" / name, catalog / name)

    src_clip = tmp_path / "halo-local.json"
    src_clip.write_text(json.dumps(_sample_clip()), encoding="utf-8")

    # Placeholder review_ref must be rejected fail-closed
    with pytest.raises(ValueError, match="review_ref"):
        mod.publish_approved_clip(
            clip_source=src_clip,
            concept_id="general.halo",
            gloss_id="bisindo:halo",
            variant="bisindo",
            review_ref="TBD",
            license_id="CC BY 4.0",
            source_id="D3:Sapaan/Halo/Halo_041.npy",
            catalog_dir=catalog,
            public_animations_dir=public_anims,
        )

    # Dry-run validates without mutating files
    dry = mod.publish_approved_clip(
        clip_source=src_clip,
        concept_id="general.halo",
        gloss_id="bisindo:halo",
        variant="bisindo",
        review_ref="REV-2027-01-02-01",
        license_id="CC BY 4.0",
        source_id="D3:Sapaan/Halo/Halo_041.npy",
        catalog_dir=catalog,
        public_animations_dir=public_anims,
        dry_run=True,
    )
    assert dry["dry_run"] is True
    assert not (public_anims / "rs-lib-v1" / "halo_v1.json").exists()

    # Real publish writes public clip, updates clips.json + glossary.jsonl, and resolves cleanly
    published = mod.publish_approved_clip(
        clip_source=src_clip,
        concept_id="general.halo",
        gloss_id="bisindo:halo",
        variant="bisindo",
        review_ref="REV-2027-01-02-01",
        license_id="CC BY 4.0",
        source_id="D3:Sapaan/Halo/Halo_041.npy",
        catalog_dir=catalog,
        public_animations_dir=public_anims,
    )
    out_file = public_anims / "rs-lib-v1" / "halo_v1.json"
    assert out_file.is_file()
    assert published["term_id"] == "halo"

    registry = load_contexts(catalog / "contexts.json")
    rules = load_glossary(catalog / "glossary.jsonl", allowed_contexts=registry.context_ids)
    clip_manifest = load_clip_manifest(catalog / "clips.json")
    resolution = resolve(
        "Halo!",
        rules,
        clip_manifest.approved_clips,
        variant="bisindo",
        rig_version=clip_manifest.rig_version,
        library_version=clip_manifest.library_version,
        context_id="general",
        allowed_contexts=registry.readable_context_ids,
        glossary_version=registry.version,
    )
    assert resolution.mode == "supported"
    assert resolution.cues == [
        {"clip_id": "halo_v1", "at_ms": 0, "duration_ms": 1400, "transition_ms": 0}
    ]

    summary = mod.verify_catalog(catalog_dir=catalog, public_animations_dir=public_anims)
    assert summary["approved_clips"] == 1
    assert summary["approved_rules"] == 1

    # Tampering with published file must fail SHA-256 verification
    out_file.write_text(out_file.read_text(encoding="utf-8") + " ", encoding="utf-8")
    with pytest.raises(ValueError, match="SHA-256"):
        mod.verify_catalog(catalog_dir=catalog, public_animations_dir=public_anims)
