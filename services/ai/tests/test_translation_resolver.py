"""Synthetic rules and clips only. No production vocabulary is approved here."""

from dataclasses import replace

import pytest

from translation.resolver import Clip, Rule, resolve

TWO = Rule(("dua", "2"), "test:two", "local", "approved", "fixture-review")
THANKS = Rule(("terima kasih",), "test:thanks", "local", "approved", "fixture-review")
CLIP = Clip("two_v1", 1967, "rig1", "v1", "local", "approved")
MANIFEST = {"test:two": CLIP, "test:thanks": replace(CLIP, clip_id="thanks_v1")}


def lookup(text, rules=(TWO, THANKS), manifest=MANIFEST):
    return resolve(text, rules, manifest, variant="local", rig_version="rig1", library_version="v1")


@pytest.mark.parametrize("text", ["dua", "2", "Dua!", "2."])
def test_number_alias_keeps_subtitle_and_uses_manifest_timing(text):
    result = lookup(text)
    assert result.subtitle == text
    assert result.mode == "supported"
    assert result.cues == [
        {"clip_id": "two_v1", "at_ms": 0, "duration_ms": 1967, "transition_ms": 0}
    ]


def test_whole_phrase_preserves_original_spacing():
    result = lookup("Terima   KASIH.")
    assert result.subtitle == "Terima   KASIH."
    assert result.cues[0]["clip_id"] == "thanks_v1"


@pytest.mark.parametrize("text", [
    ".2", ",2", "-2", "2,5", "2!", "2!!", "2 !", "dua puluh", "bukan dua", "jangan dua",
    "dua?", "2 + 3 = 5", "terima kasih dua", "kata asing",
])
def test_unsupported_context_keeps_whole_subtitle(text):
    result = lookup(text)
    assert result.subtitle == text
    assert result.mode == "text_only"
    assert result.cues == []


@pytest.mark.parametrize("change", [
    {"review_status": "candidate"}, {"review_ref": "   "}, {"variant": "other"},
])
def test_rule_requires_review_and_matching_variant(change):
    assert lookup("dua", (replace(TWO, **change),)).mode == "text_only"


@pytest.mark.parametrize("change", [
    {"review_status": "candidate"}, {"rig_version": "rig2"}, {"library_version": "v2"},
    {"clip_id": ""}, {"duration_ms": 0}, {"duration_ms": -1}, {"duration_ms": True},
])
def test_unusable_clip_falls_back_to_text(change):
    result = lookup("dua", manifest={"test:two": replace(CLIP, **change)})
    assert result.mode == "text_only"
    assert result.cues == []


def test_missing_clip_or_ambiguous_approved_rules_cannot_trigger_motion():
    assert lookup("dua", manifest={}).mode == "text_only"
    conflict = replace(THANKS, aliases=("Dua",))
    assert lookup("dua", (TWO, conflict)).mode == "text_only"


def test_shared_gloss_cannot_reuse_motion_from_another_variant():
    other = replace(TWO, variant="other")
    result = resolve(
        "dua", (TWO, other), MANIFEST, variant="other", rig_version="rig1", library_version="v1"
    )
    assert result.mode == "text_only"
    assert result.cues == []


def test_silence_creates_no_caption():
    result = lookup("  ")
    assert result.subtitle is None
    assert result.mode == "unrecognized"
    assert result.cues == []
