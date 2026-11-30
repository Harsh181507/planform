from fastapi import FastAPI

from . import capabilities

app = FastAPI(title="Planform reconstruction", version="0.1.0", docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/v1/capabilities")
def get_capabilities() -> dict:
    return capabilities.report()
