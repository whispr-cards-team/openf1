#!/usr/bin/env python3
"""Seed the race selected by the calendar scheduler into the local database."""

import json
import os
import subprocess
from pathlib import Path

SESSION_FILE = Path(
    os.environ.get("PILOT_LOCAL_DATA", "/home/pi/docker/openf1-pilot/local-data")
) / "race-session.json"
MONGO_CONTAINER = "openf1-race-mongo"


def mongo_code(session):
    serialized = json.dumps(session, separators=(",", ":"))
    template = """
const s = __SESSION__;
s.date_start = new Date(s.date_start);
s.date_end = new Date(s.date_end);
const result = db.getSiblingDB('openf1-livetiming').sessions.replaceOne(
  {session_key: s.session_key}, s, {upsert: true}
);
printjson({session_key: s.session_key, result: result});
"""
    return template.replace("__SESSION__", serialized)


def main():
    try:
        session = json.loads(SESSION_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise SystemExit(f"Could not read the scheduled race session: {error}") from error
    if session.get("session_type") != "Race" or not session.get("session_key"):
        raise SystemExit("The scheduled session file does not describe a race.")

    subprocess.run(
        ["docker", "exec", MONGO_CONTAINER, "mongo", "--quiet", "--eval", mongo_code(session)],
        check=True,
    )
    print(
        f"Seeded {session['country_name']} race session {session['session_key']}.",
        flush=True,
    )


if __name__ == "__main__":
    main()
