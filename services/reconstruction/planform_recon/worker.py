"""BullMQ consumer."""

import asyncio
import contextlib
import json
import logging
import os
import signal
import socket
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
import redis.asyncio as aioredis
from bullmq import Worker

from .api_client import Cancelled, JobApi
from . import capabilities
from .contract import ENGINES_KEY, OUTPUTS, QUEUES, WORKERS_KEY, QueuePayload, TaskError
from .runner import run_child
from .settings import Settings

log = logging.getLogger("worker")
HEARTBEAT_S = 5
PRESENCE_S = 10


async def process(payload: QueuePayload, http: httpx.AsyncClient, heartbeat_s: float = HEARTBEAT_S) -> str:
    api = JobApi(http, payload.jobId, payload.attempt)
    state = {"status": "ANALYZING", "progress": 5.0, "stage": "Fetching the file"}

    async def report(status: str, progress: float, stage: str) -> None:
        state.update(status=status, progress=progress, stage=stage)
        await api.event(status, progress, stage)

    async def heartbeat() -> None:
        while True:
            await asyncio.sleep(heartbeat_s)
            await api.event(state["status"], state["progress"], state["stage"])

    async def work() -> dict:
        with tempfile.TemporaryDirectory(prefix="planform-", ignore_cleanup_errors=True) as tmp:
            out = Path(tmp, "out")
            out.mkdir()
            paths = [Path(tmp, f"input{i}") for i in range(len(payload.inputs))]
            for i, p in enumerate(paths):
                await api.download(p, i)
            spec = Path(tmp, "task.json")
            spec.write_text(json.dumps({
                "jobType": payload.jobType, "sourceType": payload.sourceType, "outDir": str(out),
                "inputs": [{"path": str(p), "mimeType": i.mimeType} for p, i in zip(paths, payload.inputs)],
            }))
            args = [str(spec)]
            result = await run_child(args, payload.timeoutMs / 1000, report)
            for name in OUTPUTS[payload.jobType]:
                if (out / name).exists():
                    await api.upload(name, out / name)
            return result["result"]

    beat = None
    try:
        await report("ANALYZING", 5, "Fetching the file")
        beat, main = asyncio.create_task(heartbeat()), asyncio.create_task(work())
        try:
            # The heartbeat only ever finishes by raising, which is how cancellation reaches a busy job.
            await asyncio.wait({beat, main}, return_when=asyncio.FIRST_COMPLETED)
            if not main.done():
                await beat
            result = await main
        finally:
            for t in (beat, main):
                t.cancel()
            await asyncio.gather(beat, main, return_exceptions=True)
        await api.event("COMPLETED", 100, "Done", result=result)
        return "completed"
    except Cancelled:
        return "cancelled"
    except TaskError as e:
        with contextlib.suppress(Cancelled):
            await api.event("FAILED", state["progress"], state["stage"], error=e.as_dict())
        return "failed"


async def presence(r: aioredis.Redis, settings: Settings, name: str) -> None:
    """Lets the API count live workers and know what they can run, and Docker see that this one can reach Redis."""
    engines = json.dumps(await asyncio.to_thread(capabilities.report))
    while True:
        try:
            await r.zadd(WORKERS_KEY, {name: time.time()})
            await r.hset(ENGINES_KEY, name, engines)
            gone = await r.zrangebyscore(WORKERS_KEY, 0, time.time() - 3600)
            if gone:
                await r.zrem(WORKERS_KEY, *gone)
                await r.hdel(ENGINES_KEY, *gone)
            if settings.heartbeat_file:
                Path(settings.heartbeat_file).touch()
        except aioredis.RedisError as e:
            log.warning("redis unreachable: %s", e)
        await asyncio.sleep(PRESENCE_S)


class JsonFormatter(logging.Formatter):
    def format(self, r: logging.LogRecord) -> str:
        out = {"time": datetime.now(timezone.utc).isoformat(timespec="milliseconds"), "level": r.levelname, "logger": r.name, "message": r.getMessage()}
        if r.exc_info:
            out["error"] = self.formatException(r.exc_info)
        return json.dumps(out)


def json_handler() -> logging.Handler:
    h = logging.StreamHandler()
    h.setFormatter(JsonFormatter())
    return h


async def main() -> None:
    logging.basicConfig(level=logging.INFO, handlers=[json_handler()])
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = Settings.from_env()
    if settings.queue not in QUEUES:
        raise SystemExit(f"WORKER_QUEUE must be one of {QUEUES}")
    r = aioredis.from_url(settings.redis_url)
    # The API counts workers per queue by this prefix.
    name = f"{settings.queue}@{socket.gethostname()}:{os.getpid()}"
    async with httpx.AsyncClient(
        base_url=settings.api_url, headers={"Authorization": f"Bearer {settings.token}"}, timeout=httpx.Timeout(30, connect=5),
    ) as http:

        async def handle(job, _token: str):
            payload = QueuePayload.model_validate(job.data)
            started = time.monotonic()
            outcome = await process(payload, http)
            log.info("job %s attempt %d %s in %.1fs", payload.jobId, payload.attempt, outcome, time.monotonic() - started)
            return json.dumps(outcome)

        worker = Worker(settings.queue, handle, {"connection": settings.redis_url, "concurrency": settings.concurrency, "maxStalledCount": 0})
        stop = asyncio.Event()
        for sig in (signal.SIGINT, signal.SIGTERM):
            with contextlib.suppress(NotImplementedError):  # Windows
                asyncio.get_running_loop().add_signal_handler(sig, stop.set)
        here = asyncio.create_task(presence(r, settings, name))
        log.info("ready, concurrency %d", settings.concurrency)
        try:
            await stop.wait()
        finally:
            here.cancel()
            with contextlib.suppress(Exception):
                await r.zrem(WORKERS_KEY, name)
                await r.hdel(ENGINES_KEY, name)
            # Unfinished jobs are abandoned. Their heartbeat goes stale and the API queues a new attempt.
            await worker.close(force=True)
            await r.aclose()


if __name__ == "__main__":
    with contextlib.suppress(KeyboardInterrupt):
        asyncio.run(main())
