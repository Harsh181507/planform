"""Entry point of the task child process. Talks to the parent through prefixed JSON lines on stdout."""

import json
import os
import sys

from pathlib import Path

from ..contract import TaskError

PREFIX = "@planform "
MEMORY_LIMIT_BYTES = int(os.environ.get("TASK_MEMORY_MB") or 2048) * 1024**2


def emit(kind: str, data: dict) -> None:
    sys.stdout.write(PREFIX + json.dumps({"kind": kind, **data}) + "\n")
    sys.stdout.flush()


def limit_memory() -> None:
    try:
        import resource
    except ImportError:  # Windows development machines
        return
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT_BYTES, MEMORY_LIMIT_BYTES))


def report(status: str, progress: float, stage: str) -> None:
    emit("progress", {"status": status, "progress": progress, "stage": stage})


def execute(spec: dict) -> dict:
    """Each job type imports only what it needs."""
    job_type, source_type, out_dir = spec["jobType"], spec["sourceType"], spec["outDir"]
    path, mime = spec["inputs"][0]["path"], spec["inputs"][0]["mimeType"]
    if job_type == "INGEST_ASSET":
        from . import ingest

        return {"inspection": ingest.run(path, mime, source_type, out_dir, report)}
    if job_type == "VECTORIZE_PLAN":
        from . import plan

        return {"plan": plan.run(path, mime, out_dir, report)}
    if job_type == "RECONSTRUCT_PHOTOS":
        from . import photos

        return {"plan": photos.run([i["path"] for i in spec["inputs"]], [i["mimeType"] for i in spec["inputs"]], out_dir, report)}
    if job_type == "BUILD_MODEL":
        from . import model

        return {"model": model.run(path, out_dir, report)}
    raise TaskError("UNSUPPORTED", "Unknown job type")


def main() -> int:
    limit_memory()
    try:
        emit("result", {"result": execute(json.loads(Path(sys.argv[1]).read_text()))})
    except TaskError as e:
        emit("error", {"error": e.as_dict()})
    except MemoryError:
        emit("error", {"error": TaskError("OUT_OF_MEMORY", "The file needs too much memory to open. Scale it down.").as_dict()})
    return 0


if __name__ == "__main__":
    sys.exit(main())
