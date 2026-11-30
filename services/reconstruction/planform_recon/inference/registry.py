from collections.abc import Callable
from typing import Any

from ..contract import TaskError

_factories: dict[str, Callable[[], Any]] = {}
_instances: dict[str, Any] = {}


def register(kind: str, factory: Callable[[], Any]) -> None:
    _factories[kind] = factory
    _instances.pop(kind, None)


def available(kind: str) -> bool:
    return kind in _factories


def get(kind: str) -> Any:
    """Loads a model on first use. A missing engine is an error, never a silent fallback."""
    if kind not in _factories:
        raise TaskError("ENGINE_UNAVAILABLE", f"This server has no {kind} engine installed.")
    if kind not in _instances:
        _instances[kind] = _factories[kind]()
    return _instances[kind]


def release(kind: str) -> None:
    """Models are used one after another, so they need not all fit in memory at once."""
    _instances.pop(kind, None)
    import gc

    gc.collect()
