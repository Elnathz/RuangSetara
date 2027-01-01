from fastapi import FastAPI

from studio.upload import router as studio_upload_router

app = FastAPI(
    title="RuangSetara AI",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
app.include_router(studio_upload_router)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Liveness only. Does not claim that any model is loaded."""
    return {"status": "ok", "service": "ai"}
