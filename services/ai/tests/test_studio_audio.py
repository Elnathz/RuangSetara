"""Unit tests for Studio PyAV audio extraction and normalization."""

from __future__ import annotations

import math
import struct
import wave
from pathlib import Path

import av
import pytest

from studio.audio import (
    TARGET_CHANNELS,
    TARGET_RATE,
    TARGET_SAMPLE_WIDTH,
    StudioAbortedError,
    StudioMediaError,
    extract_normalized_wav,
)


def _write_stereo_44k_wav(path: Path, *, duration_sec: float = 1.0) -> Path:
    rate = 44100
    total_frames = int(rate * duration_sec)
    samples = bytearray()
    for i in range(total_frames):
        val = int(12000 * math.sin(2 * math.pi * 440 * i / rate))
        samples.extend(struct.pack("<hh", val, val))
    with wave.open(str(path), "wb") as wav:
        wav.setparams((2, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(samples))
    return path


def _write_synthetic_encoded(path: Path, *, codec: str, duration_frames: int = 20) -> Path:
    rate = 44100
    frame_samples = 1024 if codec == "aac" else 1152
    with av.open(str(path), mode="w") as container:
        stream = container.add_stream(codec, rate=rate)
        for _ in range(duration_frames):
            frame = av.AudioFrame(format="fltp", layout="stereo", samples=frame_samples)
            frame.sample_rate = rate
            for plane in frame.planes:
                plane.update(bytes(plane.buffer_size))
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return path


def _write_video_only_mp4(path: Path) -> Path:
    with av.open(str(path), mode="w") as container:
        stream = container.add_stream("mpeg4", rate=10)
        stream.width = 64
        stream.height = 64
        stream.pix_fmt = "yuv420p"
        for i in range(5):
            frame = av.VideoFrame(64, 64, "yuv420p")
            frame.pts = i
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return path


def test_extract_normalized_wav_from_stereo_44k_wav(tmp_path: Path):
    src = _write_stereo_44k_wav(tmp_path / "source.wav", duration_sec=1.0)
    out = tmp_path / "out" / "norm.wav"

    result = extract_normalized_wav(src, out, expected_format="wav")

    assert result.wav_path == out
    assert out.is_file()
    assert not out.with_name(f".{out.name}.tmp").exists()
    assert 950 <= result.duration_ms <= 1050
    with wave.open(str(out), "rb") as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) == (
            TARGET_CHANNELS,
            TARGET_SAMPLE_WIDTH,
            TARGET_RATE,
        )
        assert wav.getnframes() == result.samples


@pytest.mark.parametrize(
    ("filename", "codec", "fmt"),
    [
        ("clip.mp4", "aac", "mp4"),
        ("clip.mp3", "mp3", "mp3"),
    ],
)
def test_extract_normalized_wav_from_mp4_and_mp3(
    tmp_path: Path, filename: str, codec: str, fmt: str
):
    src = _write_synthetic_encoded(tmp_path / filename, codec=codec, duration_frames=18)
    out = tmp_path / "norm.wav"

    result = extract_normalized_wav(src, out, expected_format=fmt)

    assert out.is_file()
    assert result.duration_ms > 200
    with wave.open(str(out), "rb") as wav:
        assert (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) == (
            1,
            2,
            16000,
        )
        assert wav.getnframes() == result.samples


def test_extract_rejects_video_only_mp4_as_no_speech(tmp_path: Path):
    src = _write_video_only_mp4(tmp_path / "silent-video.mp4")
    out = tmp_path / "norm.wav"

    with pytest.raises(StudioMediaError) as exc_info:
        extract_normalized_wav(src, out, expected_format="mp4")

    assert exc_info.value.code == "NO_SPEECH"
    assert not out.exists()


def test_extract_rejects_format_mismatch_and_corrupt_bytes(tmp_path: Path):
    wav_src = _write_stereo_44k_wav(tmp_path / "fake.mp4", duration_sec=0.5)
    with pytest.raises(StudioMediaError) as mismatch:
        extract_normalized_wav(wav_src, tmp_path / "a.wav", expected_format="mp4")
    assert mismatch.value.code == "UNSUPPORTED_MEDIA"

    corrupt = tmp_path / "corrupt.mp3"
    corrupt.write_bytes(b"not-a-valid-media-file-at-all")
    with pytest.raises(StudioMediaError) as corrupt_err:
        extract_normalized_wav(corrupt, tmp_path / "b.wav", expected_format="mp3")
    assert corrupt_err.value.code == "UNSUPPORTED_MEDIA"

    with pytest.raises(StudioMediaError) as missing_err:
        extract_normalized_wav(tmp_path / "missing.wav", tmp_path / "c.wav", expected_format="wav")
    assert missing_err.value.code == "UNSUPPORTED_MEDIA"


def test_extract_enforces_duration_limit_and_cleans_temp(tmp_path: Path):
    src = _write_stereo_44k_wav(tmp_path / "long.wav", duration_sec=2.5)
    out = tmp_path / "norm.wav"

    with pytest.raises(StudioMediaError) as exc_info:
        extract_normalized_wav(src, out, expected_format="wav", max_seconds=1)

    assert exc_info.value.code == "DURATION_LIMIT"
    assert not out.exists()
    assert not out.with_name(f".{out.name}.tmp").exists()


def test_extract_supports_cooperative_abort_and_cleans_temp(tmp_path: Path):
    src = _write_stereo_44k_wav(tmp_path / "abort.wav", duration_sec=2.5)
    out = tmp_path / "norm.wav"
    calls = 0

    def should_abort() -> bool:
        nonlocal calls
        calls += 1
        return calls >= 2

    with pytest.raises(StudioAbortedError):
        extract_normalized_wav(src, out, expected_format="wav", should_abort=should_abort)

    assert not out.exists()
    assert not out.with_name(f".{out.name}.tmp").exists()
