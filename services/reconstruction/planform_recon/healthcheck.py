"""Docker health check for the worker: the presence loop must have run recently."""

import os
import sys
import time

path = os.environ.get("WORKER_HEARTBEAT_FILE", "")
sys.exit(0 if path and os.path.exists(path) and time.time() - os.path.getmtime(path) < 45 else 1)
