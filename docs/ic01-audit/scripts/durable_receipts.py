"""Write a private SDK event journal before dispatching notifications to an observer."""

import json
import os
from pathlib import Path


def _public_data(value):
    if isinstance(value, list):
        return [_public_data(item) for item in value]
    if not isinstance(value, dict):
        return value
    kind = value.get("type")
    if isinstance(kind, str) and kind.startswith("reasoning"):
        return {"type": kind}
    return {
        key: _public_data(item)
        for key, item in value.items()
        if key != "stream" and not (key == "data" and kind == "image")
    }


class ReceiptJournal:
    def __init__(self, path: Path):
        self.path = path
        self._file = path.open("xb")

    def record(self, notification, *, elapsed_seconds):
        method = notification.get("method")
        if method not in ("session.event", "session.status"):
            return
        record = _public_data(notification) if method == "session.status" else None
        if record is None:
            params = notification["params"]
            event = params["event"]
            kind = event["type"]
            if kind == "request/header":
                config = event.get("data", {}).get("header", {}).get("config", {})
                safe = {
                    key: config[key]
                    for key in ("provider", "model", "reasoningEffort", "maxTokens")
                    if key in config
                }
                event = {"type": kind, "data": {"config": safe}}
            elif kind in ("request/body", "request/headers"):
                event = {"type": kind, "data": {}}
            else:
                event = _public_data(event)
            record = {
                "method": method,
                "params": {"sessionId": params["sessionId"], "event": event},
            }

        payload = {"elapsed_seconds": elapsed_seconds, "notification": record}
        line = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self._file.write(line + b"\n")
        self._file.flush()
        os.fsync(self._file.fileno())

    def close(self):
        self._file.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def read_committed(path: Path) -> tuple[list, bytes]:
    """Return complete records and the last torn line, preserving the original bytes."""
    rows = []
    with path.open("rb") as stream:
        for line in stream:
            if not line.endswith(b"\n"):
                return rows, line
            rows.append(json.loads(line))
    return rows, b""
