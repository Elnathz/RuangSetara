"""Synthetic rules and clips only. No production vocabulary is approved here."""

from dataclasses import replace
import json
from pathlib import Path

import pytest

from translation.resolver import (
    DEFAULT_CONTEXT_ID,
    Clip,
    Rule,
    UnknownContextError,
    load_contexts,
    load_glossary,
    resolve,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTEXTS_PATH = REPO_ROOT / "assets/catalog/contexts.json"
GLOSSARY_PATH = REPO_ROOT / "assets/catalog/glossary.jsonl"

TWO = Rule(("dua", "2"), "test:two", "local", "approved", "fixture-review")
THANKS = Rule(("terima kasih",), "test:thanks", "local", "approved", "fixture-review")
PTI_OS = Rule(
    ("sistem operasi", "operating system"),
    "test:pti_os",
    "local",
    "approved",
    "fixture-review",
    context_id="pti_basic",
    concept_id="pti.sistem_operasi",
)
MATH_SQUARE = Rule(
    ("persegi", "bujur sangkar"),
    "test:math_persegi",
    "local",
    "approved",
    "fixture-review",
    context_id="math_bangun_datar",
    concept_id="math.persegi",
)
CLIP = Clip("two_v1", 1967, "rig1", "v1", "local", "approved")
MANIFEST = {
    "test:two": CLIP,
    "test:thanks": replace(CLIP, clip_id="thanks_v1"),
    "test:pti_os": replace(CLIP, clip_id="pti_os_v1", duration_ms=1400),
    "test:math_persegi": replace(CLIP, clip_id="math_persegi_v1", duration_ms=1250),
}
ALLOWED_CONTEXTS = frozenset({"general", "ipa_wujud", "math_bangun_datar", "pti_basic"})


def lookup(text, rules=(TWO, THANKS), manifest=MANIFEST, **kwargs):
    return resolve(
        text,
        rules,
        manifest,
        variant="local",
        rig_version="rig1",
        library_version="v1",
        **kwargs,
    )


@pytest.mark.parametrize("text", ["dua", "2", "Dua!", "2."])
def test_number_alias_keeps_subtitle_and_uses_manifest_timing(text):
    result = lookup(text)
    assert result.subtitle == text
    assert result.mode == "supported"
    assert result.reason is None
    assert result.unsupported_spans == ()
    assert result.cues == [
        {"clip_id": "two_v1", "at_ms": 0, "duration_ms": 1967, "transition_ms": 0}
    ]


def test_reviewed_phrase_uses_explicit_order_and_repeats(tmp_path):
    path = tmp_path / "phrase.jsonl"
    path.write_text(json.dumps({
        "concept_id": "fixture", "context_id": "general", "term_id": "dua terima kasih",
        "gloss_id": "test:thanks", "following_gloss_ids": ["test:two", "test:two"],
        "variant": "local", "status": "approved", "semantic_review_ref": "fixture-review",
    }), encoding="utf-8")
    rules = load_glossary(path)
    result = lookup("Dua terima kasih.", rules)
    assert result.cues == [
        {"clip_id": "thanks_v1", "at_ms": 0, "duration_ms": 1967, "transition_ms": 0},
        {"clip_id": "two_v1", "at_ms": 1967, "duration_ms": 1967, "transition_ms": 120},
        {"clip_id": "two_v1", "at_ms": 3934, "duration_ms": 1967, "transition_ms": 120},
    ]
    assert lookup("tidak dua terima kasih", rules).mode == "text_only"
    assert lookup("dua terima kasih").mode == "text_only"


@pytest.mark.parametrize("tail", ["test:two", [""], [None]])
def test_invalid_sequence_cannot_silently_become_one_clip(tmp_path, tail):
    path = tmp_path / "invalid.jsonl"
    path.write_text(json.dumps({
        "concept_id": "fixture", "context_id": "general", "term_id": "uji",
        "status": "approved", "gloss_id": "test:two", "following_gloss_ids": tail,
    }), encoding="utf-8")
    with pytest.raises(ValueError, match="following_gloss_ids"):
        load_glossary(path)


def test_sequence_never_returns_partial_or_conflicting_motion():
    phrase = replace(TWO, aliases=("uji",), following_gloss_ids=("test:thanks",))
    other = replace(phrase, following_gloss_ids=("test:two",))
    assert lookup("uji", (phrase, other)).reason == "ambiguous_context"
    for clips in ({"test:two": CLIP}, {**MANIFEST, "test:thanks": replace(CLIP, review_status="pending")}):
        result = lookup("uji", (phrase,), clips)
        assert (result.mode, result.cues, result.unsupported_spans) == ("text_only", [], ("uji",))
    short = {**MANIFEST, "test:two": replace(CLIP, duration_ms=80)}
    assert lookup("uji", (phrase,), short).cues[1]["transition_ms"] == 40
    assert lookup("uji", (phrase,), transition_ms=160).cues[1]["transition_ms"] == 160
    assert lookup("uji", (phrase,), transition_ms=200).cues[1]["transition_ms"] == 200
    assert lookup("uji", (phrase,), transition_ms=0).cues[1]["transition_ms"] == 0
    blank_tail = replace(phrase, following_gloss_ids=("  ",))
    assert lookup("uji", (blank_tail,), {**MANIFEST, "  ": CLIP}).mode == "text_only"
    for bad in (-1, True, 120.5):
        with pytest.raises(ValueError, match="transition_ms"):
            lookup("uji", (phrase,), transition_ms=bad)


def test_whole_phrase_preserves_original_spacing():
    result = lookup("Terima   KASIH.")
    assert result.subtitle == "Terima   KASIH."
    assert result.cues[0]["clip_id"] == "thanks_v1"


@pytest.mark.parametrize("text", [
    ".2", ",2", "-2", "2,5", "2!", "2!!", "2 !", "dua puluh", "bukan dua", "jangan dua",
    "dua?", "2 + 3 = 5", "terima kasih dua", "kata asing",
    "Sistem operasi bukan perangkat keras",
])
def test_unsupported_context_keeps_whole_subtitle(text):
    result = lookup(
        text, rules=(TWO, THANKS, PTI_OS), context_id="pti_basic",
        allowed_contexts=ALLOWED_CONTEXTS,
    )
    assert result.subtitle == text
    assert result.mode == "text_only"
    assert result.cues == []
    assert result.unsupported_spans == (text,)


@pytest.mark.parametrize("change", [
    {"review_status": "candidate"}, {"review_ref": "   "}, {"variant": "other"},
])
def test_rule_requires_review_and_matching_variant(change):
    result = lookup("dua", (replace(TWO, **change),))
    assert result.mode == "text_only"
    assert result.reason == "missing_approved_clip"


@pytest.mark.parametrize("change", [
    {"review_status": "candidate"}, {"rig_version": "rig2"}, {"library_version": "v2"},
    {"clip_id": ""}, {"duration_ms": 0}, {"duration_ms": -1}, {"duration_ms": True},
])
def test_unusable_clip_falls_back_to_text(change):
    result = lookup("dua", manifest={"test:two": replace(CLIP, **change)})
    assert result.mode == "text_only"
    assert result.reason == "missing_approved_clip"
    assert result.cues == []


def test_missing_clip_or_ambiguous_approved_rules_cannot_trigger_motion():
    missing = lookup("dua", manifest={})
    assert missing.mode == "text_only"
    assert missing.reason == "missing_approved_clip"

    conflict = replace(THANKS, aliases=("Dua",))
    ambiguous = lookup("dua", (TWO, conflict))
    assert ambiguous.mode == "text_only"
    assert ambiguous.reason == "ambiguous_context"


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
    assert result.reason == "stt_unrecognized"
    assert result.cues == []


def test_context_scoping_resolves_topic_aliases_only_in_matching_context():
    rules = (TWO, PTI_OS, MATH_SQUARE)
    for phrase in ("operating system", "Sistem Operasi."):
        hit = lookup(
            phrase,
            rules=rules,
            context_id="pti_basic",
            allowed_contexts=ALLOWED_CONTEXTS,
            glossary_version="0.1.0",
        )
        assert hit.mode == "supported"
        assert hit.subtitle == phrase
        assert hit.context_id == "pti_basic"
        assert hit.matched_concept_ids == ("pti.sistem_operasi",)
        assert hit.cues[0]["clip_id"] == "pti_os_v1"
        assert hit.versions == {
            "glossary_version": "0.1.0",
            "library_version": "v1",
            "rig_version": "rig1",
        }

    # General rules stay available inside topic contexts.
    general_in_pti = lookup("dua", rules=rules, context_id="pti_basic", allowed_contexts=ALLOWED_CONTEXTS)
    assert general_in_pti.mode == "supported"

    # Topic concepts must not leak into general or another topic.
    for other_ctx in ("general", "math_bangun_datar"):
        miss = lookup("operating system", rules=rules, context_id=other_ctx, allowed_contexts=ALLOWED_CONTEXTS)
        assert miss.mode == "text_only"
        assert miss.reason == "no_supported_sign"
        assert miss.cues == []


def test_context_collision_between_general_and_topic_falls_back_as_ambiguous():
    general_key = Rule(("sistem operasi",), "test:general_key", "local", "approved", "fixture-review")
    result = lookup(
        "sistem operasi",
        rules=(general_key, PTI_OS),
        context_id="pti_basic",
        allowed_contexts=ALLOWED_CONTEXTS,
    )
    assert result.mode == "text_only"
    assert result.reason == "ambiguous_context"
    assert result.cues == []


@pytest.mark.parametrize("topic", [
    replace(PTI_OS, review_status="planned", review_ref="", variant="", gloss_id=""),
    replace(PTI_OS, review_ref=""),
    replace(PTI_OS, gloss_id="test:general_key"),
])
def test_ambiguous_meaning_blocks_motion_before_review_filter(topic):
    general = Rule(
        ("sistem operasi",), "test:general_key", "local", "approved", "fixture-review",
        concept_id="general.key",
    )
    clips = {"test:general_key": replace(CLIP, clip_id="general_key_v1")}
    text = "Sistem   Operasi."
    result = lookup(
        text, (general, topic), clips, context_id="pti_basic", allowed_contexts=ALLOWED_CONTEXTS,
    )
    assert result.subtitle == text
    assert result.mode == "text_only"
    assert result.reason == "ambiguous_context"
    assert result.cues == []
    assert lookup(text, (general, topic), clips).mode == "supported"


def test_duplicate_meaning_does_not_block_motion():
    assert lookup("dua", (TWO, TWO)).mode == "supported"


def test_unknown_context_raises_for_http_400_handling():
    with pytest.raises(UnknownContextError):
        lookup("dua", context_id="pti_basic")
    with pytest.raises(UnknownContextError):
        lookup("dua", context_id="fisika_kuantum", allowed_contexts=ALLOWED_CONTEXTS)
    with pytest.raises(UnknownContextError):
        lookup("dua", context_id="   ", allowed_contexts=ALLOWED_CONTEXTS)


@pytest.mark.parametrize("ref", [True, 1, [""], {"review": None}, "   ", "review-123"])
def test_glossary_only_accepts_nonblank_string_review_reference(tmp_path, ref):
    entry = {
        "concept_id": "general.dua",
        "context_id": "general",
        "term_id": "dua",
        "gloss_id": "test:two",
        "variant": "local",
        "status": "approved",
        "semantic_review_ref": ref,
    }
    path = tmp_path / "glossary.jsonl"
    path.write_text(json.dumps(entry), encoding="utf-8")
    result = lookup("dua", rules=load_glossary(path))
    if ref == "review-123":
        assert result.mode == "supported"
    else:
        assert result.mode == "text_only"
        assert result.cues == []
        assert result.subtitle == "dua"


def test_catalog_contexts_and_glossary_registry_integrity():
    registry = load_contexts(CONTEXTS_PATH)
    assert registry.default_context_id == DEFAULT_CONTEXT_ID
    assert registry.version == "0.2.0"
    assert registry.target_counts == {
        "general": 70, "ipa_wujud": 10, "math_bangun_datar": 10, "pti_basic": 10,
    }
    assert registry.context_ids == ALLOWED_CONTEXTS
    assert sum(registry.target_counts.values()) == 100

    rules = load_glossary(GLOSSARY_PATH, allowed_contexts=registry.context_ids, default_variant="local")
    assert len(rules) == 100
    terms = [rule for rule in rules if rule.context_id == "pti_basic"]
    assert len(terms) == 10
    assert {rule.aliases[0] for rule in terms} == {
        "komputer", "perangkat keras", "monitor", "keyboard", "mouse",
        "perangkat lunak", "sistem operasi", "aplikasi", "program", "peramban",
    }
    for rule in rules:
        if rule.context_id == DEFAULT_CONTEXT_ID:
            continue
        assert rule.review_status == "planned" and not rule.gloss_id
        for phrase in rule.aliases:
            result = lookup(phrase, rules, context_id=rule.context_id, allowed_contexts=registry.context_ids)
            assert result.mode == "text_only" and not result.cues
            assert result.subtitle == phrase
    assert all(rule.review_status != "approved" for rule in rules)

    # Planned glossary terms must never trigger motion even if a clip exists.
    res = resolve(
        "operating system",
        rules,
        MANIFEST,
        variant="local",
        rig_version="rig1",
        library_version="v1",
        context_id="pti_basic",
        allowed_contexts=registry.context_ids,
        glossary_version=registry.version,
    )
    assert res.mode == "text_only"
    assert res.reason == "missing_approved_clip"
    assert res.cues == []
