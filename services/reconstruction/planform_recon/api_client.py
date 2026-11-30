import asyncio
import time
from pathlib import Path

import httpx

RETRY_DELAYS = (0.5, 1, 2, 4, 8)


class Cancelled(Exception):
    """The API said this attempt should stop."""


class JobApi:
    """One attempt's view of the internal API."""

    def __init__(self, http: httpx.AsyncClient, job_id: str, attempt: int):
        self.http, self.job_id, self.attempt = http, job_id, attempt
        self._seq = 0
        self._lock = asyncio.Lock()

    def _next_seq(self) -> int:
        # Clock-based, so a redelivered attempt outranks the process it replaces.
        self._seq = max(self._seq + 1, int(time.time() * 1000))
        return self._seq

    async def _send(self, method: str, path: str, **kw) -> httpx.Response:
        for delay in (*RETRY_DELAYS, None):
            try:
                r = await self.http.request(method, f"/internal/v1/jobs/{self.job_id}{path}", **kw)
                if r.status_code < 500 or delay is None:
                    break
            except httpx.TransportError:
                if delay is None:
                    raise
            await asyncio.sleep(delay)
        if r.status_code in (404, 409):
            raise Cancelled
        r.raise_for_status()
        return r

    async def event(self, status: str, progress: float, stage: str, error: dict | None = None, result: dict | None = None) -> None:
        async with self._lock:
            body = {"attempt": self.attempt, "seq": self._next_seq(), "status": status, "progress": progress, "stage": stage}
            if error:
                body["error"] = error
            if result:
                body["result"] = result
            ack = (await self._send("POST", "/events", json=body)).json()
        # A refused event means another process owns this job, or the same event was already applied.
        if ack["cancelled"] or not ack["accepted"]:
            raise Cancelled

    async def download(self, dest: Path, index: int = 0) -> None:
        url = f"/internal/v1/jobs/{self.job_id}/inputs/{index}"
        for delay in (*RETRY_DELAYS, None):
            try:
                async with self.http.stream("GET", url, params={"attempt": self.attempt}) as r:
                    if r.status_code in (404, 409):
                        raise Cancelled
                    r.raise_for_status()
                    with dest.open("wb") as f:
                        async for chunk in r.aiter_bytes(256 * 1024):
                            f.write(chunk)
                return
            except (httpx.TransportError, httpx.HTTPStatusError):
                if delay is None:
                    raise
                await asyncio.sleep(delay)

    async def upload(self, name: str, path: Path) -> None:
        await self._send(
            "PUT", f"/outputs/{name}", params={"attempt": self.attempt},
            content=path.read_bytes(), headers={"Content-Type": "application/octet-stream"},
        )
