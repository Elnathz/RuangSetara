from fastapi import FastAPI

app = FastAPI(
    title="RuangSetara AI",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Liveness only. Does not claim that any model is loaded."""
    return {"status": "ok", "service": "ai"}
