#!/usr/bin/env python3
"""Select the next scheduled F1 race and start capture 90 minutes beforehand."""

import argparse
import json
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path("/home/pi/docker/openf1-collector")
PILOT_DATA = Path("/home/pi/docker/openf1-pilot/local-data")
SCHEDULE_CACHE = ROOT / "state" / "schedule-cache.json"
SESSION_FILE = PILOT_DATA / "race-session.json"
SCHEDULE_MAX_AGE = timedelta(hours=12)
CAPTURE_LEAD = timedelta(minutes=90)


def fetch_schedule(year):
    request = Request(
        f"https://api.openf1.org/v1/sessions?year={year}",
        headers={"Accept": "application/json", "User-Agent": "OpenF1-Pitwall-Capture/1.0"},
    )
    with urlopen(request, timeout=20) as response:
        sessions = json.loads(response.read())
    if not isinstance(sessions, list):
        raise ValueError("OpenF1 returned an invalid session schedule.")
    return {"fetched_at": datetime.now(timezone.utc).isoformat(), "sessions": sessions}


def load_schedule(now):
    cached = None
    try:
        cached = json.loads(SCHEDULE_CACHE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass

    if cached:
        try:
            fetched_at = datetime.fromisoformat(cached["fetched_at"])
            if fetched_at.tzinfo is None:
                fetched_at = fetched_at.replace(tzinfo=timezone.utc)
            if now - fetched_at < SCHEDULE_MAX_AGE:
                return cached["sessions"]
        except (KeyError, TypeError, ValueError):
            cached = None

    try:
        refreshed = fetch_schedule(now.year)
        SCHEDULE_CACHE.parent.mkdir(parents=True, exist_ok=True)
        temp = SCHEDULE_CACHE.with_suffix(".tmp")
        temp.write_text(json.dumps(refreshed), encoding="utf-8")
        temp.replace(SCHEDULE_CACHE)
        return refreshed["sessions"]
    except Exception as error:
        if cached and isinstance(cached.get("sessions"), list):
            print(f"Schedule refresh failed; using cached calendar: {error}", file=sys.stderr)
            return cached["sessions"]
        raise RuntimeError(f"Could not load the F1 race schedule: {error}") from error


def session_time(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def select_next_race(sessions, now):
    candidates = []
    for session in sessions:
        if session.get("session_type") != "Race" or session.get("is_cancelled"):
            continue
        try:
            end = session_time(session["date_end"])
            start = session_time(session["date_start"])
        except (KeyError, TypeError, ValueError):
            continue
        if end > now:
            candidates.append((start, end, session))
    return min(candidates, key=lambda candidate: candidate[0]) if candidates else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="show selection without writing or starting capture")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    try:
        sessions = load_schedule(now)
    except RuntimeError as error:
        print(error, file=sys.stderr)
        return 1

    selected = select_next_race(sessions, now)
    if not selected:
        print("No upcoming race is listed in the OpenF1 calendar.")
        return 0

    start, end, session = selected
    due = start - CAPTURE_LEAD <= now < end
    print(
        f"Next race: {session.get('country_name')} ({session.get('session_key')}), "
        f"starts {start.isoformat()}, capture due={due}.",
        flush=True,
    )
    if args.dry_run:
        return 0

    if due:
        SESSION_FILE.parent.mkdir(parents=True, exist_ok=True)
        temp = SESSION_FILE.with_suffix(".tmp")
        temp.write_text(json.dumps(session), encoding="utf-8")
        temp.replace(SESSION_FILE)
        result = subprocess.run(
            ["systemctl", "start", "--no-block", "openf1-race-capture.service"],
            check=False,
        )
        if result.returncode:
            print("Could not start the race capture service.", file=sys.stderr)
            return result.returncode
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
