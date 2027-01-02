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
w.write(b'RS02')
w.flush()
while header := r.read(4):
    buf = r.read(int.from_bytes(header, 'little'))
    if not buf:
        continue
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


@pytest.mark.parametrize("broken", [False, True])
def test_cancel_after_response_header_drains_only_one_reply(children, monkeypatch, broken):
    async def scenario():
        scripts, started = children
        scripts.append(CHILD)
        if broken:
            scripts[0] = CHILD.replace(
                "w.write(len(text).to_bytes(4, 'little') + text)",
                "w.write((3).to_bytes(4, 'little') + b'd'); break",
            )
        async with local.SpeechWorker().live_session() as live:
            header = asyncio.Event()
            release = asyncio.Event()
            reader = started[0].stdout
            read = reader.readexactly

            async def delay_body(size):
                if size == 3:
                    header.set()
                    await release.wait()
                return await read(size)

            monkeypatch.setattr(reader, "readexactly", delay_body)
            old = asyncio.create_task(live(PCM))
            await asyncio.wait_for(header.wait(), 2)
            old.cancel()
            next_word = asyncio.create_task(live(b"\x02\x00" * 4800))
            await asyncio.sleep(0)
            release.set()
            with pytest.raises(asyncio.CancelledError):
                await old
            assert await asyncio.wait_for(next_word, 2) == "tiga"
            assert len(started) == (2 if broken else 1)
        assert all(child.returncode is not None for child in started)

    asyncio.run(scenario())


def test_double_cancel_during_drain_stops_child_without_leaking_task(children, monkeypatch):
    async def scenario():
        loop = asyncio.get_running_loop()
        loop_errors = []
        loop.set_exception_handler(lambda _loop, ctx: loop_errors.append(ctx))
        scripts, started = children
        scripts.append(CHILD)
        async with local.SpeechWorker().live_session() as live:
            header = asyncio.Event()
            release = asyncio.Event()
            reader = started[0].stdout
            read = reader.readexactly

            async def delay_body(size):
                if size == 3:
                    header.set()
                    await release.wait()
                return await read(size)

            monkeypatch.setattr(reader, "readexactly", delay_body)
            old = asyncio.create_task(live(PCM))
            await asyncio.wait_for(header.wait(), 2)
            old.cancel()
            await asyncio.sleep(0)
            # Second cancellation during the drain window must abort immediately.
            old.cancel()
            with pytest.raises(asyncio.CancelledError):
                await asyncio.wait_for(old, 0.3)
            assert started[0].returncode is not None
            assert await asyncio.wait_for(live(b"\x02\x00" * 4800), 2) == "tiga"
            assert len(started) == 2
        await asyncio.sleep(0)
        assert not loop_errors
        assert all(child.returncode is not None for child in started)

    asyncio.run(scenario())


def test_cancelled_request_never_reuses_unread_response(children):
    async def scenario():
        loop = asyncio.get_running_loop()
        loop_errors = []
        loop.set_exception_handler(lambda _loop, ctx: loop_errors.append(ctx))
        scripts, started = children
        scripts.insert(0, CHILD.replace("text = b'dua'", "import time; time.sleep(60); text = b'dua'"))
        async with local.SpeechWorker().live_session() as live:
            with pytest.raises(TimeoutError):
                await asyncio.wait_for(live(PCM), 0.2)
            assert started[0].returncode is not None
            assert await live(b"\x02\x00" * 4800) == "tiga"
            assert len(started) == 2
        await asyncio.sleep(0)
        assert not loop_errors
        assert started[-1].returncode is not None

    asyncio.run(scenario())


def test_reject_bad_startup(children):
    async def scenario():
        scripts, started = children
        scripts[0] = CHILD.replace("RS02", "RS01")
        with pytest.raises(RuntimeError):
            async with local.SpeechWorker().live_session():
                pytest.fail("invalid worker accepted")
        assert started[0].returncode is not None

    asyncio.run(scenario())


def test_cancel_sends_marker_and_keeps_same_worker(children, monkeypatch):
    async def scenario():
        scripts, started = children
        scripts[0] = CHILD.replace(
            "    text = b'dua'",
            "    if buf[0] == 1:\n"
            "        assert r.read(4) == bytes(4)\n"
            "        w.write(bytes(4))\n"
            "        w.flush()\n"
            "        continue\n"
            "    text = b'dua'",
        )
        async with local.SpeechWorker().live_session() as live:
            waiting = asyncio.Event()
            reader = started[0].stdout
            read = reader.readexactly

            async def signal_read(size):
                waiting.set()
                return await read(size)

            monkeypatch.setattr(reader, "readexactly", signal_read)
            old = asyncio.create_task(live(PCM))
            await asyncio.wait_for(waiting.wait(), 2)
            old.cancel()
            with pytest.raises(asyncio.CancelledError):
                await old
            assert await asyncio.wait_for(live(b"\x02\x00" * 4800), 2) == "tiga"
            assert len(started) == 1

    asyncio.run(scenario())


def test_second_cancellation_discards_pending_worker(children, monkeypatch):
    async def scenario():
        loop = asyncio.get_running_loop()
        loop_errors = []
        loop.set_exception_handler(lambda _loop, ctx: loop_errors.append(ctx))
        scripts, started = children
        scripts.insert(0, CHILD.replace("text = b'dua'", "import time; time.sleep(60); text = b'dua'"))
        async with local.SpeechWorker().live_session() as live:
            child = started[0]
            written = asyncio.Event()
            marker = asyncio.Event()
            write = child.stdin.write

            def observe(data):
                write(data)
                (marker if data == bytes(4) else written).set()

            monkeypatch.setattr(child.stdin, "write", observe)
            task = asyncio.create_task(live(PCM))
            await asyncio.wait_for(written.wait(), 2)
            task.cancel()
            await asyncio.wait_for(marker.wait(), 2)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            assert child.returncode is not None
            assert await asyncio.wait_for(live(b"\x02\x00" * 4800), 2) == "tiga"
            assert len(started) == 2
        await asyncio.sleep(0)
        assert not loop_errors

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
