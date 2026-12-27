"""Resolve a full Indonesian utterance against a reviewed, in-memory manifest."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Literal
from unicodedata import normalize


@dataclass(frozen=True)
class Rule:
    aliases: tuple[str, ...]
    gloss_id: str
    variant: str
    review_status: str
    review_ref: str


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


def _phrase(text: str) -> str:
    # Preserve question marks, leading decimal separators and operators.
    words = normalize("NFC", text).casefold().split()
    phrase = " ".join(words)
    if phrase.endswith("."):
        return phrase[:-1].rstrip()
    if phrase.endswith("!") and phrase[:-1].rstrip()[-1:].isalpha():
        return phrase[:-1].rstrip()
    return phrase


def resolve(
    text: str,
    rules: Sequence[Rule],
    manifest: Mapping[str, Clip],
    *,
    variant: str,
    rig_version: str,
    library_version: str,
) -> Resolution:
    """Match one complete segment to one clip. Manifest keys are gloss IDs."""
    if not text.strip():
        return Resolution(None, "unrecognized", [])

    fallback = Resolution(text, "text_only", [])
    phrase = _phrase(text)
    if not phrase or not all(v.strip() for v in (variant, rig_version, library_version)):
        return fallback

    matches = {
        rule.gloss_id
        for rule in rules
        if rule.review_status == "approved"
        and rule.review_ref.strip()
        and rule.variant == variant
        and any(_phrase(alias) == phrase for alias in rule.aliases)
    }
    if len(matches) != 1:
        return fallback

    gloss_id = matches.pop()
    clip = manifest.get(gloss_id)
    if (
        not gloss_id.strip()
        or clip is None
        or clip.review_status != "approved"
        or clip.variant != variant
        or clip.rig_version != rig_version
        or clip.library_version != library_version
        or not clip.clip_id.strip()
        or type(clip.duration_ms) is not int
        or clip.duration_ms <= 0
    ):
        return fallback

    cue = {
        "clip_id": clip.clip_id,
        "at_ms": 0,
        "duration_ms": clip.duration_ms,
        "transition_ms": 0,
    }
    return Resolution(text, "supported", [cue])
