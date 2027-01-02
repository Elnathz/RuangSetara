"""Safe PyAV audio extraction and normalization for Studio jobs (TDD §12.1)."""

from __future__ import annotations

import os
import wave
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from stt import local

TARGET_RATE = local.RATE  # 16_000 Hz
TARGET_CHANNELS = 1
TARGET_SAMPLE_WIDTH = 2  # PCM16 little-endian
MAX_DURATION_SECONDS = 600
MAX_SAMPLES = TARGET_RATE * MAX_DURATION_SECONDS
ALLOWED_SOURCE_FORMATS = frozenset({"mp4", "mp3", "wav"})

_FORMAT_ALIASES: dict[str, frozenset[str]] = {
    "mp4": frozenset({"mp4", "mov", "m4a", "3gp", "3g2", "mj2"}),
    "mp3": frozenset({"mp3"}),
    "wav": frozenset({"wav"}),
}


class StudioMediaError(ValueError):
    """Permanent media validation or decode error mapped to a Studio error_code."""

    def __init__(self, code: str, message: str, *, is_transient: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.is_transient = is_transient


class StudioAbortedError(RuntimeError):
    """Raised when extraction stops early because the job was cancelled or shut down."""


@dataclass(frozen=True)
class NormalizedAudio:
    wav_path: Path
    duration_ms: int
    samples: int


def _safe_unlink(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def extract_normalized_wav(
    source_path: Path,
    output_path: Path,
    *,
    expected_format: str | None = None,
    max_seconds: int = MAX_DURATION_SECONDS,
    thread_count: int = 2,
    should_abort: Callable[[], bool] | None = None,
) -> NormalizedAudio:
    """Decode local MP4/MP3/WAV into a 16 kHz mono PCM16 WAV via PyAV.

    Security boundaries (TDD §12.1):
    - Restricts FFmpeg protocols strictly to local ``file`` (no network URLs).
    - Bounds decoder thread count and decoded sample duration (<= 10 minutes).
    - Streams resampled PCM directly to a temp WAV and atomically renames on success.
    """
    if not source_path.is_file():
        raise StudioMediaError(
            "UNSUPPORTED_MEDIA",
            "Berkas sumber Studio tidak ditemukan di volume penyimpanan.",
        )
    try:
        if source_path.stat().st_size <= 0:
            raise StudioMediaError("UNSUPPORTED_MEDIA", "Berkas sumber Studio kosong.")
    except OSError as exc:
        raise StudioMediaError(
            "UNSUPPORTED_MEDIA",
            "Berkas sumber Studio tidak dapat dibaca.",
        ) from exc

    normalized_fmt: str | None = None
    if expected_format is not None:
        normalized_fmt = expected_format.strip().lower()
        if normalized_fmt not in ALLOWED_SOURCE_FORMATS:
            raise StudioMediaError("UNSUPPORTED_MEDIA", "Format sumber Studio tidak didukung.")

    if type(max_seconds) is not int or max_seconds < 1 or max_seconds > MAX_DURATION_SECONDS:
        raise ValueError("max_seconds must be an integer between 1 and 600")
    max_samples = TARGET_RATE * max_seconds
    safe_threads = max(1, min(4, int(thread_count)))

    import av

    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_name(f".{output_path.name}.tmp")
    total_samples = 0

    try:
        with av.open(
            str(source_path),
            mode="r",
            options={"protocol_whitelist": "file"},
        ) as container:
            fmt_names = {
                name.strip().lower()
                for name in (container.format.name or "").split(",")
                if name.strip()
            }
            if normalized_fmt is not None:
                allowed_aliases = _FORMAT_ALIASES[normalized_fmt]
                if not (fmt_names & allowed_aliases):
                    raise StudioMediaError(
                        "UNSUPPORTED_MEDIA",
                        f"Container media tidak cocok dengan format {normalized_fmt}.",
                    )

            audio_streams = list(container.streams.audio)
            if not audio_streams:
                raise StudioMediaError(
                    "NO_SPEECH",
                    "Berkas media tidak memiliki trek audio.",
                )

            # Fast pre-check for wildly oversized container durations (allow 2s header slack;
            # exact sample count below is authoritative).
            if (
                container.duration is not None
                and container.duration > (max_seconds + 2) * 1_000_000
            ):
                raise StudioMediaError(
                    "DURATION_LIMIT",
                    "Durasi berkas melebihi batas maksimal 10 menit.",
                )

            stream = audio_streams[0]
            stream.thread_count = safe_threads
            resampler = av.audio.resampler.AudioResampler(
                format="s16",
                layout="mono",
                rate=TARGET_RATE,
            )

            next_abort_check = TARGET_RATE

            with wave.open(str(tmp_path), "wb") as wav_out:
                wav_out.setparams(
                    (TARGET_CHANNELS, TARGET_SAMPLE_WIDTH, TARGET_RATE, 0, "NONE", "not compressed")
                )

                def _write_resampled(resampled_frames: list[av.AudioFrame]) -> None:
                    nonlocal total_samples, next_abort_check
                    for out_frame in resampled_frames:
                        if out_frame.samples <= 0:
                            continue
                        pcm_bytes = (
                            out_frame.to_ndarray()
                            .astype("<i2", copy=False)
                            .tobytes()
                        )
                        sample_count = len(pcm_bytes) // TARGET_SAMPLE_WIDTH
                        total_samples += sample_count
                        if total_samples > max_samples:
                            raise StudioMediaError(
                                "DURATION_LIMIT",
                                "Durasi berkas melebihi batas maksimal 10 menit.",
                            )
                        wav_out.writeframes(pcm_bytes)
                        if should_abort is not None and total_samples >= next_abort_check:
                            next_abort_check = total_samples + TARGET_RATE
                            if should_abort():
                                raise StudioAbortedError("Studio audio extraction aborted")

                for frame in container.decode(stream):
                    if should_abort is not None and should_abort():
                        raise StudioAbortedError("Studio audio extraction aborted")
                    _write_resampled(resampler.resample(frame))

                _write_resampled(resampler.resample(None))

        if total_samples <= 0:
            raise StudioMediaError(
                "NO_SPEECH",
                "Berkas media tidak menghasilkan sampel audio yang dapat diproses.",
            )

        os.replace(tmp_path, output_path)
        duration_ms = max(1, total_samples * 1000 // TARGET_RATE)
        return NormalizedAudio(
            wav_path=output_path,
            duration_ms=duration_ms,
            samples=total_samples,
        )
    except (StudioMediaError, StudioAbortedError):
        _safe_unlink(tmp_path)
        raise
    except Exception as exc:
        _safe_unlink(tmp_path)
        raise StudioMediaError(
            "UNSUPPORTED_MEDIA",
            "Berkas media rusak atau codec audio tidak dapat didekode.",
        ) from exc
