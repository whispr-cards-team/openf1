#!/usr/bin/env python3
"""Capture the public JSON linked by FIA WEC's live timing page."""

import gzip
import hashlib
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

SOURCE = "https://storage.googleapis.com/ecm-prod/live/WEC/data.json"
USER_AGENT = "OpenF1-Pitwall-WEC-Pilot/1.0"
LOG = logging.getLogger("wec-collector")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def fetch_headers():
    query = urlencode({"_fresh": str(time.time_ns())})
    request = Request(
        f"{SOURCE}?{query}",
        method="HEAD",
        headers={"User-Agent": USER_AGENT, "Cache-Control": "no-cache"},
    )
    with urlopen(request, timeout=15) as response:
        return dict(response.headers.items())


def fetch_data():
    query = urlencode({"_fresh": str(time.time_ns())})
    request = Request(
        f"{SOURCE}?{query}",
        headers={
            "User-Agent": USER_AGENT,
            "Cache-Control": "no-cache",
            "Accept": "application/json",
        },
    )
    with urlopen(request, timeout=20) as response:
        raw = response.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("Publieke WEC-timingfeed overschrijdt 2 MB.")
    data = json.loads(raw)
    if not isinstance(data, dict) or not isinstance(data.get("params"), dict) or not isinstance(data.get("entries"), list):
        raise ValueError("De publieke WEC-feed heeft een onverwachte indeling.")
    return data


def load_state(path):
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
        return state if isinstance(state, dict) else {}
    except (OSError, ValueError):
        return {}


def write_state(path, state):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(state, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(path)


def archive_snapshot(data_dir, data, source_modified):
    params = data["params"]
    session = re.sub(r"[^A-Za-z0-9_-]", "_", str(params.get("sessionId", "unknown")))[:50]
    start = re.sub(r"[^A-Za-z0-9_-]", "_", str(params.get("startTime", "unknown")))[:50]
    archive_dir = data_dir / "wec-history"
    archive_dir.mkdir(parents=True, exist_ok=True)
    path = archive_dir / f"session-{session}-{start}.jsonl.gz"
    record = {"capturedAt": now(), "sourceLastModified": source_modified, "data": data}
    with gzip.open(path, "at", encoding="utf-8", compresslevel=1) as archive:
        archive.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
    cutoff = time.time() - 90 * 86400
    for old in archive_dir.glob("session-*.jsonl.gz"):
        try:
            if old.stat().st_mtime < cutoff:
                old.unlink()
        except OSError:
            LOG.warning("Could not apply retention to %s", old.name)


def active(state):
    data = (state or {}).get("data") or {}
    params = data.get("params") or {}
    try:
        percent = float(params.get("percentProgressLive", 100))
    except (TypeError, ValueError):
        percent = 100
    return bool(params.get("sessionName")) and percent < 100 and str(params.get("raceState", "")).lower() not in {"chk", "fin", "term"}


def once(data_dir):
    state_path = data_dir / "wec-current.json"
    state = load_state(state_path)
    try:
        headers = fetch_headers()
        etag = headers.get("ETag")
        source_modified = headers.get("Last-Modified")
        changed = not state.get("data") or (etag and etag != state.get("etag")) or (source_modified and source_modified != state.get("sourceLastModified"))
        if changed:
            data = fetch_data()
            snapshot_hash = hashlib.sha256(json.dumps(data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
            if snapshot_hash != state.get("snapshotHash"):
                archive_snapshot(data_dir, data, source_modified)
                state.update({"data": data, "fetchedAt": now(), "snapshotHash": snapshot_hash})
            state["etag"] = etag
            state["sourceLastModified"] = source_modified
        state["checkedAt"] = now()
        state["error"] = None
    except Exception as error:
        LOG.warning("WEC public feed check failed: %s", error)
        state["checkedAt"] = now()
        state["error"] = f"Feedcontrole mislukt: {type(error).__name__}."
    write_state(state_path, state)
    if state.get("data"):
        params = state["data"].get("params", {})
        LOG.info("%s / %s; %s; active=%s", params.get("eventName", "WEC"), params.get("sessionName", "—"), params.get("raceState", "—"), active(state))
    return active(state)


def main():
    data_dir = Path(os.environ.get("WEC_DATA_DIR", "/home/pi/docker/openf1-pilot/local-data"))
    LOG.info("Following public FIA WEC timing data into %s", data_dir)
    while True:
        live = once(data_dir)
        time.sleep(10 if live else 300)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    main()
