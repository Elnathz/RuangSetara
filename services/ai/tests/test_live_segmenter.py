r"""Pantau simulasi dari folder utama repo dengan PowerShell.

.\services\ai\.venv\Scripts\python.exe -m pytest -s -q services/ai/tests/test_live_segmenter.py
"""

import pytest

from live.segmenter import LiveSegmenter

# Two distinguishable 20 ms frames of signed 16 kHz mono PCM.
A = b"\x01\x00" * 320
B = b"\x02\x00" * 320
QUIET = bytes(640)


def feed(stream, frame, count, *, speech=True):
    segments = []
    for _ in range(count):
        segment = stream.push(stream.turn, frame, speech=speech)
        if segment:
            segments.append(segment)
    return segments


def test_timeline():
    """Small, reproducible terminal monitor. All names and audio are synthetic."""
    stream = LiveSegmenter()
    stream.select("A")
    assert feed(stream, A, 40) == []
    first = stream.select("B")
    assert first.turn.speaker_id == "A" and first.turn.epoch == 1
    assert first.pcm == A * 40
    assert (first.start_ms, first.end_ms) == (0, 800)
    assert feed(stream, B, 30) == []
    assert feed(stream, QUIET, 29, speech=False) == []
    second, = feed(stream, QUIET, 1, speech=False)
    assert second.pcm == B * 30
    assert (second.start_ms, second.end_ms) == (800, 1400)
    assert stream.is_current(second)

    stream.select("A")
    third, = feed(stream, A, 250)
    assert (third.start_ms, third.end_ms) == (2000, 7000)
    assert third.turn.epoch == 3 and stream.is_current(third)
    assert not stream.is_current(first)
    assert not stream.is_current(second)

    print("\nS2-01 | Simulasi lokal | Waktu audio dalam milidetik")
    for part, reason in [
        (first, "ganti pembicara"),
        (second, "hening 600 ms"),
        (third, "batas 5 detik"),
    ]:
        status = "aktif" if stream.is_current(part) else "hasil lama ditolak"
        print(
            f"{part.start_ms:4} - {part.end_ms:4} | {part.turn.speaker_id} "
            f"giliran {part.turn.epoch} | {part.end_ms - part.start_ms:4} ms | {reason} | {status}"
        )


def test_silence_and_short_noise_never_produce_captions():
    stream = LiveSegmenter()
    stream.select("A")
    assert feed(stream, QUIET, 400, speech=False) == []
    assert feed(stream, A, 12) == []
    assert feed(stream, QUIET, 30, speech=False) == []
    assert stream.flush() is None
    print("Hening 8 detik dan bunyi 240 ms | tidak ada segmen")


def test_switch_discards_short_speech_and_late_frames_even_when_a_returns():
    stream = LiveSegmenter()
    stream.select("A")
    old = stream.turn
    feed(stream, A, 12)
    assert stream.select("B") is None
    assert stream.select("A") is None
    for _ in range(20):
        assert stream.push(old, B, speech=True) is None
    feed(stream, A, 13)
    segment = stream.flush()
    assert segment.turn.epoch == 3
    assert segment.pcm == A * 13
    assert stream.flush() is None


def test_short_pause_preserved_without_counting_it_as_speech():
    stream = LiveSegmenter()
    stream.select("A")
    feed(stream, A, 6)
    feed(stream, QUIET, 29, speech=False)
    feed(stream, A, 6)
    assert stream.flush() is None
    feed(stream, A, 7)
    feed(stream, QUIET, 3, speech=False)
    feed(stream, A, 6)
    part = stream.flush()
    assert part.pcm == A * 7 + QUIET * 3 + A * 6
    assert (part.start_ms, part.end_ms) == (820, 1140)


def test_long_speech_splits_without_losing_tail_or_changing_speaker():
    stream = LiveSegmenter()
    stream.select("A")
    first, second = feed(stream, A, 515)
    last = stream.flush()
    assert first.pcm == second.pcm == A * 250
    assert last.pcm == A * 15
    assert (first.start_ms, first.end_ms) == (0, 5000)
    assert (second.start_ms, second.end_ms) == (5000, 10000)
    assert (last.start_ms, last.end_ms) == (10000, 10300)
    assert all(stream.is_current(item) for item in (first, second, last))


def test_continuous_speech_keeps_short_tail_after_five_seconds():
    stream = LiveSegmenter()
    stream.select("A")
    first, = feed(stream, A, 262)
    tail, = feed(stream, QUIET, 30, speech=False)
    assert first.pcm + tail.pcm == A * 262
    assert (tail.start_ms, tail.end_ms) == (5000, 5240)
    print(f"Ucapan {tail.end_ms} ms | {first.end_ms} ms + {tail.end_ms - tail.start_ms} ms"
          " | seluruh sampel terjaga")


@pytest.mark.parametrize("boundary", ["silence", "switch", "flush"])
def test_new_noise_after_limit_is_not_a_continuation(boundary):
    stream = LiveSegmenter()
    stream.select("A")
    feed(stream, A, 250)
    if boundary == "silence":
        assert feed(stream, QUIET, 30, speech=False) == []
    elif boundary == "switch":
        assert stream.select("B") is None
    else:
        assert stream.flush() is None
    feed(stream, B, 12)
    assert stream.flush() is None


def test_repeated_selection_keeps_audio_and_disconnection_invalidates_results():
    stream = LiveSegmenter()
    stream.select("A")
    feed(stream, A, 8)
    assert stream.select("A") is None
    feed(stream, A, 7)
    result = stream.select(None)
    assert result.pcm == A * 15
    assert not stream.is_current(result)
    assert stream.push(None, B, speech=True) is None
    assert stream.flush() is None


def test_restarted_room_rejects_same_speaker_and_epoch_from_old_worker():
    old = LiveSegmenter()
    new = LiveSegmenter()
    for room in (old, new):
        room.select("A")
    feed(old, A, 15)
    assert not new.is_current(old.flush())
    assert new.push(old.turn, A, speech=True) is None
    assert new.flush() is None


@pytest.mark.parametrize("invalid", [b"", bytes(639), bytes(641), bytes(1280)])
def test_bad_frame_does_not_advance_time(invalid):
    stream = LiveSegmenter()
    stream.select("A")
    with pytest.raises(ValueError):
        stream.push(stream.turn, invalid, speech=True)
    feed(stream, A, 13)
    assert stream.flush().start_ms == 0
