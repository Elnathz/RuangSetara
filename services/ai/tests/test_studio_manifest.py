"""Check audio timing and translation for Studio playback."""

import asyncio
import wave
from pathlib import Path
from uuid import UUID

import pytest

from live.segmenter import FRAME_BYTES
from stt import local
from studio.manifest import NoSpeechError, build_manifest
from translation.resolver import Clip, Rule, load_contexts, load_glossary

ASSET_ID = UUID(int=401)
QUIET = bytes(FRAME_BYTES)
SPEECH = b"\x01\x00" * (FRAME_BYTES // 2)


def write_wav(path, pcm, *, rate=16000):
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        out.writeframes(pcm)
    return path


def manifest(path, *, clip_ms=900, review="approved", variant="local", following=(), **options):
    return asyncio.run(build_manifest(
        path,
        asset_id=ASSET_ID,
        result_version=2,
        engine_version="fixture-stt",
        context_id="math_bangun_datar",
        allowed_contexts={"general", "math_bangun_datar"},
        glossary_version="0.1.0",
        variant=variant,
        **options,
        rig_version="rig1",
        library_version="lib1",
        rules=(Rule(("2",), "test:two", "local", "approved", "fixture-review",
                    following_gloss_ids=following),),
        clips={"test:two": Clip("two_v1", clip_ms, "rig1", "lib1", "local", review)},
    ))


async def unexpected_stt(_pcm):
    pytest.fail("This input should never reach STT")


def test_studio_requires_explicit_transcriber(tmp_path):
    with pytest.raises(TypeError, match="transcribe"):
        manifest(tmp_path / "missing.wav")
    with pytest.raises(TypeError, match="transcribe"):
        manifest(tmp_path / "missing.wav", transcribe=None)


@pytest.mark.parametrize(
    ("clip_ms", "review", "mode", "end_ms"),
    [(900, "approved", "supported", 1000),
     (901, "approved", "text_only", 400),
     (900, "candidate", "text_only", 400)],
)
def test_studio_cue_stops_at_next_subtitle(tmp_path, monkeypatch, clip_ms, review, mode, end_ms):
    path = write_wav(tmp_path / "test.wav", QUIET * 5 + SPEECH * 15 + QUIET * 30 + SPEECH * 15)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)
    texts = iter(["2", "ini persegi"])

    async def transcribe(pcm):
        assert pcm == SPEECH * 15
        return next(texts)

    result = manifest(path, clip_ms=clip_ms, review=review, transcribe=transcribe)
    assert result["schema_version"] == 1
    assert result["asset_id"] == str(ASSET_ID)
    assert result["context_id"] == "math_bangun_datar"
    assert result["duration_ms"] == 1300
    assert [result[k] for k in (
        "result_version", "engine_version", "glossary_version", "rig_version", "library_version",
    )] == [2, "fixture-stt", "0.1.0", "rig1", "lib1"]
    first, last = result["segments"]
    assert first["text_id"] == "2"
    assert (first["start_ms"], first["end_ms"], first["mode"]) == (100, end_ms, mode)
    assert first["cues"] == ([
        {"clip_id": "two_v1", "t_start_ms": 100, "t_end_ms": 1000, "transition_ms": 0}
    ] if mode == "supported" else [])
    assert (last["start_ms"], last["end_ms"]) == (1000, 1300)
    assert (last["text_id"], last["mode"], last["cues"]) == ("ini persegi", "text_only", [])
    assert UUID(first["segment_id"]) != UUID(last["segment_id"])


@pytest.mark.parametrize("empty", ["  ", None])
def test_noise_does_not_cut_previous_cue(tmp_path, monkeypatch, empty):
    path = write_wav(tmp_path / "gap.wav", SPEECH * 15 + QUIET * 30 + SPEECH * 15)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)
    texts = iter(["2", empty])

    async def recognize(_):
        return next(texts)

    segment, = manifest(path, clip_ms=1100, transcribe=recognize)["segments"]
    assert segment["mode"] == "supported"
    assert segment["end_ms"] == 1100


@pytest.mark.parametrize("duration", [450, 451])
def test_studio_fits_whole_sequence_or_none(tmp_path, monkeypatch, duration):
    path = write_wav(tmp_path / "pair.wav", QUIET * 5 + SPEECH * 15 + QUIET * 30)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)

    async def recognize(_):
        return "2"

    segment, = manifest(path, clip_ms=duration, following=("test:two",), transcribe=recognize)["segments"]
    assert segment["mode"] == ("supported" if duration == 450 else "text_only")
    assert segment["cues"] == ([
        {"clip_id": "two_v1", "t_start_ms": 100, "t_end_ms": 550, "transition_ms": 0},
        {"clip_id": "two_v1", "t_start_ms": 550, "t_end_ms": 1000, "transition_ms": 120},
    ] if duration == 450 else [])


def test_reject_blank_variant_before_open(tmp_path):
    with pytest.raises(ValueError, match="variant"):
        manifest(tmp_path / "missing.wav", variant=" ", transcribe=unexpected_stt)


def test_silent_scan_yields_to_other_tasks(tmp_path, monkeypatch):
    path = write_wav(tmp_path / "quiet.wav", QUIET * 200)
    ticks = []

    def detect(frame):
        if not ticks:
            ticks.append(False)
            asyncio.get_running_loop().call_soon(ticks.append, True)
        elif len(ticks) == 1:
            return False
        else:
            ticks.append("resumed")
        return False

    monkeypatch.setattr(local, "new_vad", lambda: detect)
    with pytest.raises(NoSpeechError):
        manifest(path, transcribe=unexpected_stt)
    assert "resumed" in ticks


def test_studio_cue_cannot_use_padding_past_end_of_media(tmp_path, monkeypatch):
    path = write_wav(tmp_path / "short.wav", SPEECH * 15 + SPEECH[:320])
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)

    async def transcribe(pcm):
        assert len(pcm) == FRAME_BYTES * 16
        return "2"

    result = manifest(path, clip_ms=311, transcribe=transcribe)
    segment, = result["segments"]
    assert result["duration_ms"] == segment["end_ms"] == 310
    assert segment["mode"] == "text_only"
    assert segment["cues"] == []


def test_silent_studio_audio_has_no_manifest(tmp_path):
    path = write_wav(tmp_path / "silent.wav", QUIET * 50)
    with pytest.raises(NoSpeechError):
        manifest(path, transcribe=unexpected_stt)


def test_studio_rejects_non_normalized_wav(tmp_path):
    path = write_wav(tmp_path / "wrong-rate.wav", QUIET * 2, rate=44100)
    with pytest.raises(ValueError, match="16 kHz"):
        manifest(path, transcribe=unexpected_stt)


@pytest.mark.parametrize("context", ["pti_basic", "db_basic"])
def test_studio_preserves_stored_context_without_unapproved_motion(tmp_path, monkeypatch, context):
    catalog = Path(__file__).resolve().parents[3] / "assets/catalog"
    registry = load_contexts(catalog / "contexts.json")
    rules = load_glossary(catalog / "glossary.jsonl", allowed_contexts=registry.context_ids)
    path = write_wav(tmp_path / "context.wav", SPEECH * 15)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: True)

    async def recognize(_pcm):
        return "Perangkat keras"

    result = asyncio.run(build_manifest(
        path, asset_id=ASSET_ID, result_version=1, engine_version="fixture",
        context_id=context, allowed_contexts=registry.readable_context_ids,
        glossary_version=registry.version, variant="local", rig_version="rig1",
        library_version="lib1", rules=rules, clips={}, transcribe=recognize,
    ))
    assert result["context_id"] == context
    assert result["glossary_version"] == "0.2.0"
    segment, = result["segments"]
    assert segment["text_id"] == "Perangkat keras"
    assert segment["mode"] == "text_only" and segment["cues"] == []
