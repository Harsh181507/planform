import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    redis_url: str
    api_url: str
    token: str
    concurrency: int
    heartbeat_file: str | None
    queue: str

    @staticmethod
    def from_env() -> "Settings":
        def need(name: str) -> str:
            value = os.environ.get(name)
            if not value:
                raise SystemExit(f"{name} is required")
            return value

        return Settings(
            redis_url=need("REDIS_URL"),
            api_url=need("INTERNAL_API_URL").rstrip("/"),
            token=need("INTERNAL_API_TOKEN"),
            concurrency=int(os.environ.get("WORKER_CONCURRENCY") or 2),
            queue=os.environ.get("WORKER_QUEUE") or "recon",
            heartbeat_file=os.environ.get("WORKER_HEARTBEAT_FILE") or None,
        )
