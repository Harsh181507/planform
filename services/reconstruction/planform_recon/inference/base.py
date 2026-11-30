from dataclasses import dataclass
from typing import Protocol

import numpy as np


@dataclass(frozen=True)
class Mask:
    mask: np.ndarray  # bool, H x W
    score: float
    label: str | None


@dataclass(frozen=True)
class Depth:
    values: np.ndarray  # float32, H x W
    metric: bool  # False means relative depth: no real-world scale


@dataclass(frozen=True)
class Pose:
    image: str
    rotation: np.ndarray  # 3 x 3, world to camera
    translation: np.ndarray  # 3


@dataclass(frozen=True)
class SparseResult:
    poses: list[Pose]
    points: np.ndarray  # N x 3
    registered_ratio: float
    reprojection_error_px: float


class Segmenter(Protocol):
    def segment(self, rgb: np.ndarray) -> list[Mask]: ...


class DepthEstimator(Protocol):
    def estimate(self, rgb: np.ndarray) -> Depth: ...


class MultiViewReconstructor(Protocol):
    def reconstruct(self, images: list[str], work_dir: str) -> SparseResult: ...
