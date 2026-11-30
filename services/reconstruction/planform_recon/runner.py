"""Runs a task in a child process that can be killed, and that never sees credentials."""

import asyncio
import json
import os
import sys
from collections.abc import Awaitable, Callable

from .contract import TaskError
from .tasks.child import PREFIX

# Allow-list: credentials stay out because they are not named here.
ENV_KEEP = ("PATH", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "LANG", "PYTHONPATH", "VIRTUAL_ENV", "HOME", "USERPROFILE", "LOCALAPPDATA",
            "MODELS_DIR", "ALLOW_METRIC_DEPTH", "TASK_MEMORY_MB", "HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "TASK_THREADS", "NVIDIA_VISIBLE_DEVICES", "LD_LIBRARY_PATH")
OnProgress = Callable[[str, float, str], Awaitable[None]]


async def run_child(args: list[str], timeout_s: float, on_progress: OnProgress, module: str = "planform_recon.tasks.child") -> dict:
    env = {k: v for k, v in os.environ.items() if k.upper() in ENV_KEEP}
    # Each BLAS thread reserves address space, which the child's memory limit counts.
    env |= {"PYTHONIOENCODING": "utf-8", "OMP_NUM_THREADS": os.environ.get("TASK_THREADS") or "2", "OPENBLAS_NUM_THREADS": "1"}
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-m", module, *args, env=env,
        stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, limit=4 * 1024 * 1024,
    )
    final: dict | None = None
    tail = b""

    async def read_out() -> None:
        nonlocal final
        assert proc.stdout
        async for raw in proc.stdout:
            line = raw.decode("utf-8", "replace").strip()
            if not line.startswith(PREFIX):
                continue
            msg = json.loads(line[len(PREFIX):])
            if msg["kind"] == "progress":
                await on_progress(msg["status"], msg["progress"], msg["stage"])
            else:
                final = msg

    async def read_err() -> None:
        # Drained so a chatty library cannot fill the pipe and stall the child.
        nonlocal tail
        assert proc.stderr
        while chunk := await proc.stderr.read(4096):
            tail = (tail + chunk)[-4000:]

    try:
        async with asyncio.timeout(timeout_s):
            await asyncio.gather(read_out(), read_err())
            await proc.wait()
    except TimeoutError as e:
        raise TaskError("TIMEOUT", "Reading the file took too long.", retryable=True) from e
    finally:
        # Also reached on cancellation: the child must not outlive the job.
        if proc.returncode is None:
            proc.kill()
            await proc.wait()

    if final is None:
        print(f"child exited {proc.returncode}: {tail.decode('utf-8', 'replace')}", file=sys.stderr)
        raise TaskError("CRASHED", "Processing stopped unexpectedly.", retryable=True)
    if final["kind"] == "error":
        e = final["error"]
        raise TaskError(e["code"], e["message"], e["retryable"])
    return final
