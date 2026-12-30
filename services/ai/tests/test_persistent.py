"""Exercise a real duplex subprocess without installing a model in CI."""

import asyncio
import sys
from unittest.mock import AsyncMock

import pytest

from stt import local

PCM = b"\x01\x00" * 4800
CHILD = """
import sys
r, w = sys.stdin.buffer, sys.stdout.buffer
w.write(b'RS01')
w.flush()
while header := r.read(4):
    buf = r.read(int.from_bytes(header, 'little'))
    assert len(buf) == 9600
    text = b'dua' if buf[0] == 1 else b'tiga'
    w.write(len(text).to_bytes(4, 'little') + text)
    w.flush()
"""


@pytest.fixture
def children(monkeypatch):
    started = []
    spawn = asyncio.create_subprocess_exec

    async def launch(exe, weights, **options):
        assert str(exe) == "test-worker"
        assert weights.name == "ggml-small-id-q8_0.bin"
        child = await spawn(sys.executable, "-B", "-c", scripts.pop(0), **options)
        started.append(child)
        return child

    scripts = [CHILD]
    monkeypatch.setenv("RS_WHISPER_WORKER", "test-worker")
    monkeypatch.setattr(asyncio, "create_subprocess_exec", launch)
    monkeypatch.setattr(local, "has_speech", any)
    return scripts, started


def test_live_reuses_small_and_releases_studio(children, monkeypatch):
    async def scenario():
        _, started = children
        worker = local.SpeechWorker()
        studio = AsyncMock(return_value="studio")
        monkeypatch.setattr(local, "transcribe", studio)
        async with worker.live_session() as live:
            assert len(started) == 1
            pending = asyncio.create_task(worker.studio(PCM))
            assert await live(bytes(len(PCM))) is None
            assert await asyncio.gather(live(PCM), live(b"\x02\x00" * 4800)) == ["dua", "tiga"]
            assert not pending.done()
            assert len(started) == 1
            with pytest.raises(ValueError):
                await live(b"x" * 160640)
        assert started[0].returncode is not None
        assert await asyncio.wait_for(pending, 2) == "studio"
        with pytest.raises(RuntimeError):
            await live(PCM)

    asyncio.run(scenario())


def test_cancelled_request_never_reuses_unread_response(children):
    async def scenario():
        scripts, started = children
        scripts.insert(0, CHILD.replace("text = b'dua'", "import time; time.sleep(60); text = b'dua'"))
        async with local.SpeechWorker().live_session() as live:
            with pytest.raises(TimeoutError):
                await asyncio.wait_for(live(PCM), 0.2)
            assert started[0].returncode is not None
            assert await live(b"\x02\x00" * 4800) == "tiga"
            assert len(started) == 2
        assert started[-1].returncode is not None

    asyncio.run(scenario())


def test_reject_bad_startup(children):
    async def scenario():
        scripts, started = children
        scripts[0] = CHILD.replace("RS01", "FAIL")
        with pytest.raises(RuntimeError):
            async with local.SpeechWorker().live_session():
                pytest.fail("invalid worker accepted")
        assert started[0].returncode is not None

    asyncio.run(scenario())


@pytest.mark.parametrize("size", [16385, 8])
def test_broken_reply_is_not_a_caption(children, size):
    async def scenario():
        scripts, started = children
        broken = CHILD.split("while header")[0] + (
            f"r.read(9604)\nw.write(({size}).to_bytes(4, 'little') + b'dua')\nw.flush()"
        )
        scripts.insert(0, broken)
        async with local.SpeechWorker().live_session() as live:
            with pytest.raises((RuntimeError, asyncio.IncompleteReadError)):
                await live(PCM)
            assert started[0].returncode is not None
            assert await live(b"\x02\x00" * 4800) == "tiga"

    asyncio.run(scenario())
