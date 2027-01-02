"""Build a Studio playback manifest from a normalized local WAV."""

import asyncio
import wave
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from live.segmenter import FRAME_BYTES, FRAME_MS, LiveSegmenter, Segment
from stt import local
from translation.resolver import Clip, Rule, resolve, validate_context

MAX_AUDIO_SECONDS = 600


class NoSpeechError(ValueError):
    """The source did not produce a usable subtitle."""


class StudioPausedError(Exception):
    """Cooperative pause for Live priority with resumable resolved state."""

    def __init__(self, cursor_ms: int, resolved: list[dict[str, Any]]) -> None:
        super().__init__(f"Studio job paused at {cursor_ms} ms")
        self.cursor_ms = cursor_ms
        self.resolved = resolved


class StudioCancelledError(Exception):
    """Raised when a running Studio job was cancelled or lost its lease."""


def _validate_initial_resolved(
    initial_resolved: Sequence[Mapping[str, Any]] | None,
    resume_from_ms: int,
) -> list[dict[str, Any]]:
    if not initial_resolved:
        return []
    restored: list[dict[str, Any]] = []
    prev_end_ms = 0
    for item in initial_resolved:
        if not isinstance(item, Mapping):
            raise ValueError("Invalid checkpoint resolved entry")
        start_ms = item.get("start_ms")
        end_ms = item.get("end_ms")
        subtitle = item.get("subtitle")
        cues = item.get("cues")
        if (
            type(start_ms) is not int
            or type(end_ms) is not int
            or start_ms < prev_end_ms
            or end_ms <= start_ms
            or end_ms > resume_from_ms
            or not isinstance(subtitle, str)
            or not subtitle.strip()
            or not isinstance(cues, list)
        ):
            raise ValueError("Invalid checkpoint segment bounds")
        restored.append({
            "start_ms": start_ms,
            "end_ms": end_ms,
            "subtitle": subtitle,
            "cues": [dict(cue) for cue in cues if isinstance(cue, Mapping)],
        })
        prev_end_ms = end_ms
    return restored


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
    resume_from_ms: int = 0,
    initial_resolved: Sequence[Mapping[str, Any]] | None = None,
    on_progress: Callable[[int, int], Awaitable[None]] | None = None,
    on_checkpoint: Callable[[int, list[dict[str, Any]]], Awaitable[None]] | None = None,
    should_pause: Callable[[], Awaitable[bool]] | None = None,
    should_cancel: Callable[[], Awaitable[bool]] | None = None,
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
    if type(resume_from_ms) is not int or resume_from_ms < 0 or resume_from_ms % FRAME_MS != 0:
        raise ValueError("resume_from_ms must be a non-negative multiple of 20 ms")

    resolved = _validate_initial_resolved(initial_resolved, resume_from_ms)

    async def _check_cancel() -> None:
        if should_cancel is not None and await should_cancel():
            raise StudioCancelledError("Studio job cancelled or lease lost")

    async def translate(segment: Segment) -> None:
        await _check_cancel()
        text = await transcribe(segment.pcm)
        await _check_cancel()
        if text is None or not text.strip():
            return
        result = resolve(
            text.strip(), rules, clips, variant=variant,
            rig_version=rig_version, library_version=library_version,
            context_id=context_id, allowed_contexts=allowed_contexts,
            glossary_version=glossary_version,
        )
        abs_start_ms = resume_from_ms + segment.start_ms
        abs_end_ms = resume_from_ms + segment.end_ms
        if result.subtitle and abs_start_ms < min(abs_end_ms, duration_ms):
            resolved.append({
                "start_ms": abs_start_ms,
                "end_ms": abs_end_ms,
                "subtitle": result.subtitle,
                "cues": [dict(cue) for cue in result.cues],
            })

    with wave.open(str(wav_path), "rb") as source:
        if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, local.RATE):
            raise ValueError("Studio requires 16 kHz mono PCM16 WAV")
        samples = source.getnframes()
        if samples > local.RATE * MAX_AUDIO_SECONDS:
            raise ValueError("Studio audio exceeds 10 minutes")
        duration_ms = samples * 1000 // local.RATE
        if resume_from_ms > duration_ms:
            raise ValueError("resume_from_ms exceeds audio duration")

        resume_samples = resume_from_ms * local.RATE // 1000
        if resume_samples > 0:
            source.setpos(resume_samples)

        segmenter = LiveSegmenter()
        segmenter.select("studio")
        detect = local.new_vad()
        samples_per_frame = FRAME_BYTES // source.getsampwidth()
        frame_clock_ms = resume_from_ms
        last_safe_cursor_ms = resume_from_ms
        max_aligned_ms = (duration_ms // FRAME_MS) * FRAME_MS

        for offset in range(resume_samples, samples, samples_per_frame):
            count = min(samples_per_frame, samples - offset)
            has_more_frames = (offset + count) < samples

            # Silent stretches never await STT. Yield once per second of input.
            if offset > resume_samples and (offset - resume_samples) % local.RATE == 0:
                await asyncio.sleep(0)
                await _check_cancel()
                if on_progress is not None and duration_ms > 0:
                    await on_progress(min(frame_clock_ms, duration_ms), duration_ms)
                if (
                    has_more_frames
                    and should_pause is not None
                    and not getattr(segmenter, "_pcm", None)
                    and frame_clock_ms <= max_aligned_ms
                    and await should_pause()
                ):
                    if on_checkpoint is not None:
                        await on_checkpoint(frame_clock_ms, [dict(item) for item in resolved])
                    raise StudioPausedError(frame_clock_ms, [dict(item) for item in resolved])

            pcm = source.readframes(count)
            if len(pcm) != count * 2:
                raise ValueError("Studio WAV ended before its declared duration")
            pcm = pcm.ljust(FRAME_BYTES, b"\x00")
            frame_clock_ms += FRAME_MS

            if segment := segmenter.push(segmenter.turn, pcm, speech=detect(pcm)):
                try:
                    await translate(segment)
                except StudioPausedError:
                    raise StudioPausedError(last_safe_cursor_ms, [dict(item) for item in resolved])
                checkpoint_ms = min(frame_clock_ms, max_aligned_ms)
                last_safe_cursor_ms = max(last_safe_cursor_ms, checkpoint_ms)
                if on_progress is not None and duration_ms > 0:
                    await on_progress(min(frame_clock_ms, duration_ms), duration_ms)
                if has_more_frames and on_checkpoint is not None:
                    await on_checkpoint(last_safe_cursor_ms, [dict(item) for item in resolved])
                if has_more_frames and should_pause is not None and await should_pause():
                    raise StudioPausedError(last_safe_cursor_ms, [dict(item) for item in resolved])

        if segment := segmenter.flush():
            try:
                await translate(segment)
            except StudioPausedError:
                raise StudioPausedError(last_safe_cursor_ms, [dict(item) for item in resolved])
        if on_progress is not None and duration_ms > 0:
            await on_progress(duration_ms, duration_ms)

    segments = []
    prev_end_ms = 0
    for idx, entry in enumerate(resolved):
        start_ms = int(entry["start_ms"])
        speech_end_ms = int(entry["end_ms"])
        limit = int(resolved[idx + 1]["start_ms"]) if idx + 1 < len(resolved) else duration_ms
        if start_ms < prev_end_ms:
            start_ms = prev_end_ms
        end_ms = min(speech_end_ms, limit, duration_ms)
        if end_ms <= start_ms:
            continue
        cues = []
        for cue in entry["cues"]:
            cue_start = start_ms + int(cue["at_ms"])
            cue_end = cue_start + int(cue["duration_ms"])
            if cue_end > limit or cue_end > duration_ms:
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
        prev_end_ms = end_ms
        segments.append({
            "segment_id": str(uuid4()),
            "start_ms": start_ms,
            "end_ms": end_ms,
            "text_id": str(entry["subtitle"]),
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
