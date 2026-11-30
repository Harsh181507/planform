"""Mirror of packages/contracts/src/queue.ts. See docs/JOB_CONTRACT.md."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

QUEUES = ("recon", "photo")
WORKERS_KEY = "planform:workers"
ENGINES_KEY = "planform:engines"

OUTPUTS = {
    "INGEST_ASSET": ("thumbnail.webp", "preview.webp"),
    "VECTORIZE_PLAN": ("plan.webp",),
    "RECONSTRUCT_PHOTOS": ("plan.webp", "photo.glb"),
    "BUILD_MODEL": ("model.glb",),
}


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mimeType: str


class QueuePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    contract: Literal[3]
    jobId: str
    attempt: int
    jobType: Literal["INGEST_ASSET", "VECTORIZE_PLAN", "RECONSTRUCT_PHOTOS", "BUILD_MODEL"]
    projectId: str
    inputs: list[Input] = Field(min_length=1, max_length=40)
    sourceType: Literal["FLOOR_PLAN", "ROOM_PHOTOS"]
    timeoutMs: int


class TaskError(Exception):
    """A failure with a message the user can act on."""

    def __init__(self, code: str, message: str, retryable: bool = False):
        super().__init__(message)
        self.code, self.message, self.retryable = code, message, retryable

    def as_dict(self) -> dict:
        return {"code": self.code, "message": self.message, "retryable": self.retryable}
