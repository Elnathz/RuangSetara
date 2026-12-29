"""Resolve a full Indonesian utterance against a reviewed, context-aware manifest."""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
import json
from pathlib import Path
from typing import Literal
from unicodedata import normalize

DEFAULT_CONTEXT_ID = "general"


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


@dataclass(frozen=True)
class Rule:
    aliases: tuple[str, ...]
    gloss_id: str
    variant: str
    review_status: str
    review_ref: str
    context_id: str = DEFAULT_CONTEXT_ID
    concept_id: str | None = None


@dataclass(frozen=True)
class Clip:
    clip_id: str
    duration_ms: int
    rig_version: str
    library_version: str
    variant: str
    review_status: str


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
            )
        )
    return tuple(rules)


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
) -> Resolution:
    """Match one complete segment to one approved clip within active contexts."""
    validate_context(context_id, allowed_contexts)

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
        ("concept", rule.concept_id) if rule.concept_id else ("gloss", rule.gloss_id)
        for rule in scoped_matches
    }
    if len(meanings) > 1:
        return fallback("ambiguous_context")

    approved_matches = [
        rule
        for rule in scoped_matches
        if rule.review_status == "approved"
        and rule.review_ref.strip()
        and rule.variant == variant
        and rule.gloss_id.strip()
    ]

    approved_gloss_ids = {rule.gloss_id for rule in approved_matches}
    if len(approved_gloss_ids) > 1:
        return fallback("ambiguous_context")
    if not approved_gloss_ids:
        reason = "missing_approved_clip" if scoped_matches else "no_supported_sign"
        return fallback(reason)

    gloss_id = approved_gloss_ids.pop()
    matched_concepts = tuple(sorted({r.concept_id for r in approved_matches if r.concept_id}))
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

    cue = {
        "clip_id": clip.clip_id,
        "at_ms": 0,
        "duration_ms": clip.duration_ms,
        "transition_ms": 0,
    }
    return Resolution(
        text,
        "supported",
        [cue],
        context_id=context_id,
        matched_concept_ids=matched_concepts,
        unsupported_spans=(),
        reason=None,
        versions=versions,
    )
