"""One private whisper.cpp child per Live session. No concurrent pipe readers."""

import asyncio
from pathlib import Path

from live.segmenter import FRAME_BYTES, MAX_SEGMENT_BYTES


class PersistentWhisper:
    def __init__(self, executable: str, weights: Path):
        self.executable = executable
        self.weights = weights
        self._child: asyncio.subprocess.Process | None = None
        self._closed = False

    async def start(self):
        if self._closed:
            raise RuntimeError("Live session ended")
        if self._child is None:
            child = await asyncio.create_subprocess_exec(
                self.executable, self.weights,
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
            )
            self._child = child
            try:
                async with asyncio.timeout(20):
                    if await child.stdout.readexactly(4) != b"RS01":
                        raise RuntimeError("Invalid Whisper worker handshake")
            except BaseException:
                await self._stop()
                raise

    async def transcribe(self, pcm: bytes) -> str:
        if not pcm or len(pcm) % FRAME_BYTES or len(pcm) > MAX_SEGMENT_BYTES:
            raise ValueError("Expected complete 20 ms frames, up to 5 seconds")
        await self.start()
        child = self._child
        assert child is not None
        try:
            async with asyncio.timeout(8):
                child.stdin.write(len(pcm).to_bytes(4, "little") + pcm)
                await child.stdin.drain()
                size = int.from_bytes(await child.stdout.readexactly(4), "little")
                if size > 16384:
                    raise RuntimeError("Oversized Whisper response")
                data = await child.stdout.readexactly(size)
                return " ".join(data.decode("utf-8").split())
        except BaseException:
            # Discard the entire pipe before accepting another speaker's audio.
            await self._stop()
            raise

    async def _stop(self):
        child, self._child = self._child, None
        if child is not None:
            child.stdin.close()
            if child.returncode is None:
                try:
                    child.kill()
                except ProcessLookupError:
                    pass
            await child.wait()

    async def close(self):
        self._closed = True
        await self._stop()
