from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI

from stt.local import SpeechWorker
from studio.media import router as studio_media_router
from studio.upload import router as studio_upload_router
from studio.worker import StudioWorkerRunner

speech_worker = SpeechWorker()
studio_worker_runner = StudioWorkerRunner(speech_worker=speech_worker)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    await studio_worker_runner.start()
    try:
        yield
    finally:
        await studio_worker_runner.stop()

app = FastAPI(
    title="RuangSetara AI",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=_lifespan,
)
app.include_router(studio_upload_router)
app.include_router(studio_media_router)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Liveness only. Does not claim that any model is loaded."""
    return {"status": "ok", "service": "ai"}
