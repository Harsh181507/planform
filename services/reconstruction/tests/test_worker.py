import asyncio
import json
import time

import httpx
import numpy as np
import pytest
from PIL import Image

from planform_recon import worker
from planform_recon.contract import QueuePayload, TaskError
from planform_recon.inference import registry
from planform_recon.runner import run_child


def payload(**over):
    base = dict(contract=3, jobId="j", attempt=1, jobType="INGEST_ASSET", projectId="p", inputs=[{"mimeType": "image/png"}],
                sourceType="FLOOR_PLAN", timeoutMs=60000)
    return QueuePayload(**{**base, **over})


class FakeApi:
    def __init__(self, data: bytes):
        self.data, self.events, self.outputs = data, [], {}
        self.cancel_after = None
        self.fail_first = 0

    def __call__(self, req: httpx.Request) -> httpx.Response:
        if self.fail_first > 0:
            self.fail_first -= 1
            return httpx.Response(503)
        if "/inputs/" in req.url.path:
            return httpx.Response(200, content=self.data)
        if "/outputs/" in req.url.path:
            self.outputs[req.url.path.rsplit("/", 1)[1]] = req.content
            return httpx.Response(204)
        self.events.append(json.loads(req.content))
        stop = self.cancel_after is not None and len(self.events) > self.cancel_after
        return httpx.Response(200, json={"accepted": not stop, "cancelled": stop})

    def run(self, p: QueuePayload, **kw):
        async def go():
            async with httpx.AsyncClient(transport=httpx.MockTransport(self), base_url="http://api") as http:
                return await worker.process(p, http, **kw)
        return asyncio.run(go())


def test_happy_path_reports_in_order(plan_png):
    api = FakeApi(plan_png.read_bytes())
    assert api.run(payload()) == "completed"
    assert [e["status"] for e in api.events] == ["ANALYZING", "ANALYZING", "ANALYZING", "EXPORTING", "COMPLETED"]
    seqs = [e["seq"] for e in api.events]
    assert seqs == sorted(set(seqs))
    assert set(api.outputs) == {"preview.webp", "thumbnail.webp"}
    assert api.events[-1]["result"]["inspection"]["widthPx"] == 1400


def test_bad_file_is_reported_not_raised():
    api = FakeApi(b"not an image")
    assert api.run(payload()) == "failed"
    assert api.events[-1]["error"]["retryable"] is False
    assert api.outputs == {}


def test_refused_first_event_stops_before_any_work(plan_png):
    api = FakeApi(plan_png.read_bytes())
    api.cancel_after = 0
    assert api.run(payload()) == "cancelled"
    assert len(api.events) == 1


def test_short_api_outage_is_survived(plan_png):
    api = FakeApi(plan_png.read_bytes())
    api.fail_first = 2
    assert api.run(payload()) == "completed"


def test_largest_accepted_image_fits_the_memory_limit(tmp_path):
    side = 8900
    rows = np.tile(np.arange(side, dtype=np.uint8)[:, None], (1, side))
    Image.fromarray(np.dstack([rows, rows, rows])).save(tmp_path / "big.png", compress_level=1)
    api = FakeApi((tmp_path / "big.png").read_bytes())
    assert api.run(payload()) == "completed"
    assert api.events[-1]["result"]["inspection"]["widthPx"] == side


def child(code: str, tmp_path, monkeypatch, timeout: float):
    (tmp_path / "fakechild.py").write_text(code)
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))

    async def ignore(*_):
        pass
    return asyncio.run(run_child([], timeout, ignore, module="fakechild"))


def test_hanging_child_is_killed(tmp_path, monkeypatch):
    start = time.monotonic()
    with pytest.raises(TaskError) as e:
        child("import time; time.sleep(60)", tmp_path, monkeypatch, 1.5)
    assert e.value.code == "TIMEOUT" and time.monotonic() - start < 10


def test_crashing_child_is_retryable(tmp_path, monkeypatch):
    with pytest.raises(TaskError) as e:
        child("import os; os._exit(139)", tmp_path, monkeypatch, 20)
    assert (e.value.code, e.value.retryable) == ("CRASHED", True)


def test_child_does_not_inherit_credentials(tmp_path, monkeypatch):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "secret")
    monkeypatch.setenv("REDIS_URL", "redis://secret")
    code = "import os, json; print('@planform ' + json.dumps({'kind': 'result', 'env': sorted(os.environ)}))"
    env = child(code, tmp_path, monkeypatch, 20)["env"]
    assert "INTERNAL_API_TOKEN" not in env and "REDIS_URL" not in env


def test_cancellation_kills_a_busy_child(monkeypatch, tmp_path, plan_png):
    (tmp_path / "fakechild.py").write_text("import time; time.sleep(60)")
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))

    async def slow(args, timeout, report):
        return await run_child(args, timeout, report, module="fakechild")
    monkeypatch.setattr(worker, "run_child", slow)
    api = FakeApi(plan_png.read_bytes())
    api.cancel_after = 2
    start = time.monotonic()
    assert api.run(payload(), heartbeat_s=0.5) == "cancelled"
    assert time.monotonic() - start < 10


def test_missing_engine_is_an_error_not_a_fallback():
    with pytest.raises(TaskError) as e:
        registry.get("segmenter")
    assert e.value.code == "ENGINE_UNAVAILABLE"


def test_log_lines_are_json_whatever_they_say():
    import json
    import logging

    from planform_recon.worker import JsonFormatter
    r = logging.LogRecord("w", logging.INFO, "f", 1, 'bad "quote"\nline %s', ("x",), None)
    assert json.loads(JsonFormatter().format(r))["message"] == 'bad "quote"\nline x'
