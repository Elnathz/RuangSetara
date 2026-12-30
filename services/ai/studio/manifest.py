"""Build a Studio playback manifest from a normalized local WAV."""

import asyncio
import wave
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from pathlib import Path
from uuid import UUID, uuid4

from live.segmenter import FRAME_BYTES, LiveSegmenter, Segment
from stt import local
from translation.resolver import Clip, Resolution, Rule, resolve, validate_context

MAX_AUDIO_SECONDS = 600


class NoSpeechError(ValueError):
    """The source did not produce a usable subtitle."""


async def build_manifest(
    wav_path: Path,
    *,
    asset_id: UUID,
    result_version: int,
    engine_version: str,
    context_id: str,
    allowed_contexts: Collection[str],
    glossary_version: str,
    variant: str,
    rig_version: str,
    library_version: str,
    rules: Sequence[Rule],
    clips: Mapping[str, Clip],
    transcribe: Callable[[bytes], Awaitable[str | None]],
) -> dict:
    """Return a versioned timeline from 16 kHz, mono, PCM16 WAV."""
    if not callable(transcribe):
        raise TypeError("transcribe must be an async callable")
    validate_context(context_id, allowed_contexts)
    if not isinstance(variant, str) or not variant.strip():
        raise ValueError("Expected a non-empty variant")
    if type(result_version) is not int or result_version < 1:
        raise ValueError("result_version must be a positive integer")
    if not all(value.strip() for value in (engine_version, glossary_version, rig_version, library_version)):
        raise ValueError("Studio manifest versions must be non-empty")

    resolved: list[tuple[int, int, Resolution]] = []

    async def translate(segment: Segment) -> None:
        text = await transcribe(segment.pcm)
        if text is None or not text.strip():
            return
        result = resolve(
            text.strip(), rules, clips, variant=variant,
            rig_version=rig_version, library_version=library_version,
            context_id=context_id, allowed_contexts=allowed_contexts,
            glossary_version=glossary_version,
        )
        if result.subtitle and segment.start_ms < min(segment.end_ms, duration_ms):
            resolved.append((segment.start_ms, segment.end_ms, result))

    with wave.open(str(wav_path), "rb") as source:
        if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, local.RATE):
            raise ValueError("Studio requires 16 kHz mono PCM16 WAV")
        samples = source.getnframes()
        if samples > local.RATE * MAX_AUDIO_SECONDS:
            raise ValueError("Studio audio exceeds 10 minutes")
        duration_ms = samples * 1000 // local.RATE
        segmenter = LiveSegmenter()
        segmenter.select("studio")
        detect = local.new_vad()
        samples_per_frame = FRAME_BYTES // source.getsampwidth()
        for offset in range(0, samples, samples_per_frame):
            # Silent stretches never await STT. Yield once per second of input.
            if offset and offset % local.RATE == 0:
                await asyncio.sleep(0)
            count = min(samples_per_frame, samples - offset)
            pcm = source.readframes(count)
            if len(pcm) != count * 2:
                raise ValueError("Studio WAV ended before its declared duration")
            pcm = pcm.ljust(FRAME_BYTES, b"\x00")
            if segment := segmenter.push(segmenter.turn, pcm, speech=detect(pcm)):
                await translate(segment)
        if segment := segmenter.flush():
            await translate(segment)

    segments = []
    for idx, (start_ms, speech_end_ms, result) in enumerate(resolved):
        end_ms = min(speech_end_ms, duration_ms)
        limit = resolved[idx + 1][0] if idx + 1 < len(resolved) else duration_ms
        cues = []
        for cue in result.cues:
            cue_start = start_ms + int(cue["at_ms"])
            cue_end = cue_start + int(cue["duration_ms"])
            if cue_end > limit:
                cues.clear()
                break
            cues.append({
                "clip_id": cue["clip_id"],
                "t_start_ms": cue_start,
                "t_end_ms": cue_end,
                "transition_ms": cue["transition_ms"],
            })
        if cues:
            end_ms = max(end_ms, int(cues[-1]["t_end_ms"]))
        segments.append({
            "segment_id": str(uuid4()),
            "start_ms": start_ms,
            "end_ms": end_ms,
            "text_id": result.subtitle,
            "mode": "supported" if cues else "text_only",
            "cues": cues,
        })
    if not segments:
        raise NoSpeechError("No speech recognized in Studio audio")

    return {
        "schema_version": 1,
        "asset_id": str(asset_id),
        "context_id": context_id,
        "result_version": result_version,
        "engine_version": engine_version,
        "glossary_version": glossary_version,
        "rig_version": rig_version,
        "library_version": library_version,
        "duration_ms": duration_ms,
        "segments": segments,
    }
