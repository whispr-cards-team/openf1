"""Small read-only pilot: static PWA plus a bounded OpenF1 API cache.

No imports from the ingestion service, no database, no client credentials.
The global upstream lock coalesces cache misses and enforces the public quota.
"""

import gzip
import json
import logging
import os
import re
import threading
import time
from collections import OrderedDict
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit
from urllib.request import Request, urlopen

WEB = Path(__file__).resolve().parent / "web"
ENDPOINTS = {
    "sessions",
    "drivers",
    "laps",
    "position",
    "stints",
    "weather",
    "race_control",
    "location",
    "intervals",
    "meetings",
    "circuit",
    "session_result",
    "championship_drivers",
    "championship_teams",
}
FILTERS = {
    "year",
    "circuit_key",
    "meeting_key",
    "session_key",
    "driver_number",
    "lap_number",
    "date",
    "date_start",
    "date_end",
    "session_name",
    "session_type",
}
MAX_RESPONSE = 12 * 1024 * 1024
CACHE_BYTES = 48 * 1024 * 1024
CACHE_ENTRIES = 128


def validated_query(endpoint, query):
    if endpoint not in ENDPOINTS:
        raise ValueError("Onbekend data-endpoint.")
    if len(query) > 1600:
        raise ValueError("De query is te lang.")
    pairs = parse_qsl(query, keep_blank_values=True, max_num_fields=12)
    for key, value in pairs:
        if key.rstrip(">=<") not in FILTERS or len(value) > 100:
            raise ValueError("Ongeldig filter.")
        if not re.fullmatch(r"[\w .:+\-TZ]*", value):
            raise ValueError("Ongeldige filterwaarde.")
    if endpoint == "circuit":
        filters = dict(pairs)
        if (
            set(filters) != {"circuit_key", "year"}
            or not filters["circuit_key"].isdigit()
            or not filters["year"].isdigit()
        ):
            raise ValueError("Circuitnummer en jaar zijn vereist.")
        if (
            not 1 <= int(filters["circuit_key"]) <= 10000
            or not 1950 <= int(filters["year"]) <= 2100
        ):
            raise ValueError("Ongeldig circuitnummer of jaar.")
    if endpoint not in {"sessions", "meetings", "circuit"}:
        if not any(
            k == "session_key" and (v.isdigit() or v == "latest") for k, v in pairs
        ):
            raise ValueError("Kies eerst een sessie.")
    if endpoint in {"location", "intervals"}:
        keys = {k for k, _ in pairs}
        if not {"date>", "date<"}.issubset(keys):
            raise ValueError("Locatiedata vereist een begrensd tijdvenster.")
        from datetime import datetime

        dates = dict(pairs)
        try:
            seconds = (
                datetime.fromisoformat(dates["date<"].replace("Z", "+00:00"))
                - datetime.fromisoformat(dates["date>"].replace("Z", "+00:00"))
            ).total_seconds()
        except (ValueError, TypeError):
            raise ValueError("Ongeldig tijdvenster.")
        if not 0 < seconds <= 180:
            raise ValueError("Het tijdvenster mag maximaal 180 seconden zijn.")
    return urlencode(sorted(pairs))


class UpstreamError(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


class OpenF1Cache:
    def __init__(
        self, base_url, token="", interval=2.1, local_base="", local_session_file=""
    ):
        self.base = base_url.rstrip("/")
        self.local_base = local_base.rstrip("/")
        self.local_session_file = local_session_file
        self.token = token
        self.interval = interval
        self.lock = threading.Lock()
        self.entries = OrderedDict()
        self.bytes = 0
        self.next_request = 0

    def _capture_matches(self, normalized):
        if not self.local_base or not self.local_session_file:
            return False
        requested = dict(parse_qsl(normalized)).get("session_key")
        if not requested:
            return False
        try:
            with open(self.local_session_file, encoding="utf-8") as capture:
                return str(json.load(capture).get("session_key")) == requested
        except (OSError, ValueError, TypeError):
            return False

    @staticmethod
    def _fetch_list(base, endpoint, normalized):
        request = Request(
            f"{base.rstrip('/')}/{endpoint}?{normalized}",
            headers={"Accept": "application/json"},
        )
        with urlopen(request, timeout=12) as response:
            body = response.read(MAX_RESPONSE + 1)
        if len(body) > MAX_RESPONSE:
            raise UpstreamError(502, "De dataset is te groot. Kies een korter tijdvenster.")
        if not isinstance(json.loads(body), list):
            raise UpstreamError(502, "De datadienst gaf een onverwacht antwoord.")
        return body

    def get(self, endpoint, query):
        normalized = validated_query(endpoint, query)
        key = (endpoint, normalized)
        with self.lock:
            now = time.monotonic()
            cached = self.entries.get(key)
            if cached and now < cached[0]:
                self.entries.move_to_end(key)
                return cached[1], "HIT"
            local_capture = endpoint != "circuit" and self._capture_matches(normalized)
            if not local_capture:
                wait = self.next_request - now
                if wait > 0:
                    time.sleep(wait)
                self.next_request = time.monotonic() + self.interval
            headers = {"Accept": "application/json", "User-Agent": "OpenF1-Pilot/1.0"}
            if self.token and endpoint != "circuit":
                headers["Authorization"] = "Bearer " + self.token
            try:
                body = None
                if endpoint != "circuit" and self._capture_matches(normalized):
                    try:
                        captured = self._fetch_list(self.local_base, endpoint, normalized)
                        if json.loads(captured):
                            body = captured
                    except (HTTPError, URLError, TimeoutError, OSError, UpstreamError):
                        pass
                if body is None:
                    if local_capture:
                        wait = self.next_request - time.monotonic()
                        if wait > 0:
                            time.sleep(wait)
                        self.next_request = time.monotonic() + self.interval
                    if endpoint == "circuit":
                        filters = dict(parse_qsl(normalized))
                        url = (
                            "https://api.multiviewer.app/api/v1/circuits/"
                            + filters["circuit_key"]
                            + "/"
                            + filters["year"]
                        )
                    else:
                        url = self.base + "/" + endpoint + "?" + normalized
                    request = Request(url, headers=headers)
                    with urlopen(request, timeout=25) as response:
                        body = response.read(MAX_RESPONSE + 1)
                if len(body) > MAX_RESPONSE:
                    raise UpstreamError(
                        502, "De dataset is te groot. Kies een korter tijdvenster."
                    )
                payload = json.loads(body)
                if endpoint == "circuit":
                    if not isinstance(payload, dict) or not isinstance(
                        payload.get("marshalSectors"), list
                    ):
                        raise UpstreamError(502, "Sectorgrenzen zijn niet beschikbaar.")
                elif not isinstance(payload, list):
                    raise UpstreamError(502, "OpenF1 gaf een onverwacht antwoord.")
            except HTTPError as error:
                status = error.code if error.code in {401, 403, 404, 429} else 502
                with error:
                    detail = error.read(1024)
                # The public API uses this documented wire response for an empty
                # filtered window. Preserve that meaning, not an invented position.
                if status == 404 and b"No results found" in detail:
                    body = b"[]"
                elif (
                    status == 401
                    and endpoint != "circuit"
                    and b"Live F1 session in progress" in detail
                    and self.local_base
                ):
                    try:
                        body = self._fetch_list(self.local_base, endpoint, normalized)
                        if not json.loads(body):
                            raise UpstreamError(status, "OpenF1-data is tijdelijk geblokkeerd tijdens een live sessie. Probeer het na afloop opnieuw.")
                    except (HTTPError, URLError, TimeoutError, OSError, UpstreamError):
                        raise UpstreamError(status, "OpenF1-data is tijdelijk geblokkeerd tijdens een live sessie. Probeer het na afloop opnieuw.") from None
                else:
                    if status in {401, 403}:
                        message = "Deze sessie vereist OpenF1 live-toegang. Kies een afgelopen sessie."
                    elif status == 429:
                        self.next_request = time.monotonic() + 30
                        message = "OpenF1 heeft de datalimiet bereikt. Probeer over 30 seconden opnieuw."
                    else:
                        message = (
                            "OpenF1 kon deze gegevens niet leveren. Probeer opnieuw."
                        )
                    raise UpstreamError(status, message) from None
            except (URLError, TimeoutError, OSError, json.JSONDecodeError):
                raise UpstreamError(
                    502,
                    "OpenF1 is tijdelijk niet bereikbaar. Probeer het later opnieuw.",
                ) from None
            ttl = 60 if endpoint in {"sessions", "meetings"} else 30
            if endpoint == "circuit":
                ttl = 86400
            if endpoint == "location":
                from datetime import datetime

                query_end = dict(parse_qsl(normalized)).get("date<", "")
                if (
                    datetime.fromisoformat(query_end.replace("Z", "+00:00")).timestamp()
                    < time.time() - 1800
                ):
                    ttl = 900
            if cached:
                self.bytes -= len(cached[1])
            self.entries[key] = (time.monotonic() + ttl, body)
            self.entries.move_to_end(key)
            self.bytes += len(body)
            while len(self.entries) > CACHE_ENTRIES or self.bytes > CACHE_BYTES:
                _, (_, removed) = self.entries.popitem(last=False)
                self.bytes -= len(removed)
            return body, "MISS"


class PilotHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB), **kwargs)

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
        )
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def reply(self, status, body, media="application/json", extra=None):
        if isinstance(body, dict):
            body = json.dumps(body, ensure_ascii=False).encode()
        compressed = len(body) > 4096 and "gzip" in self.headers.get(
            "Accept-Encoding", ""
        )
        if compressed:
            body = gzip.compress(body, compresslevel=1)
        self.send_response(status)
        self.send_header("Vary", "Accept-Encoding")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Type", media + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        path = urlsplit(self.path)
        if path.path == "/healthz":
            self.reply(200, {"status": "ok", "service": "openf1-pilot"})
            return
        if path.path == "/api/wec/current":
            try:
                snapshot_path = self.server.wec_snapshot_file
                if not snapshot_path:
                    raise FileNotFoundError
                with open(snapshot_path, "rb") as source:
                    body = source.read(3 * 1024 * 1024 + 1)
                if len(body) > 3 * 1024 * 1024:
                    self.reply(502, {"error": "WEC-timingbestand is te groot."})
                    return
                snapshot = json.loads(body)
                if not isinstance(snapshot, dict):
                    raise ValueError("Invalid WEC snapshot")
                self.reply(200, snapshot)
            except FileNotFoundError:
                self.reply(200, {"data": None, "error": "WEC-pilot wacht op de eerste timinggegevens."})
            except (OSError, ValueError, json.JSONDecodeError):
                self.reply(502, {"error": "WEC-timinggegevens zijn tijdelijk onleesbaar."})
            return
        if path.path.startswith("/api/"):
            try:
                body, cache = self.server.upstream.get(path.path[5:], path.query)
                self.reply(200, body, extra={"X-OpenF1-Cache": cache})
            except ValueError as error:
                self.reply(400, {"error": str(error)})
            except UpstreamError as error:
                self.reply(
                    error.status,
                    {"error": str(error)},
                    extra={"Retry-After": "30"} if error.status == 429 else None,
                )
            return
        # Explicit files only: never expose a directory index or anything outside web/.
        target = (WEB / path.path.lstrip("/")).resolve()
        if path.path == "/":
            target = WEB / "index.html"
        if not target.is_relative_to(WEB) or not target.is_file():
            self.reply(404, {"error": "Pagina niet gevonden."})
            return
        super().do_GET()

    def do_HEAD(self):
        self.do_GET()


class PilotServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 32

    def __init__(self, address, upstream, wec_snapshot_file=""):
        self.upstream = upstream
        self.wec_snapshot_file = wec_snapshot_file
        super().__init__(address, PilotHandler)


def main():
    base = os.environ.get("OPENF1_UPSTREAM", "https://api.openf1.org/v1")
    parsed = urlsplit(base)
    if (
        parsed.scheme not in {"https", "http"}
        or not parsed.hostname
        or parsed.query
        or parsed.fragment
        or parsed.username
    ):
        raise SystemExit(
            "OPENF1_UPSTREAM must be an HTTP(S) base URL without credentials or query."
        )
    local_base = os.environ.get("OPENF1_LOCAL_UPSTREAM", "")
    if local_base:
        local = urlsplit(local_base)
        if (
            local.scheme not in {"http", "https"}
            or not local.hostname
            or local.query
            or local.fragment
            or local.username
        ):
            raise SystemExit("OPENF1_LOCAL_UPSTREAM must be an HTTP(S) base URL without credentials or query.")
    cache = OpenF1Cache(
        base,
        os.environ.get("OPENF1_TOKEN", ""),
        local_base=local_base,
        local_session_file=os.environ.get("OPENF1_LOCAL_SESSION_FILE", ""),
    )
    host, port = os.environ.get("HOST", "0.0.0.0"), int(os.environ.get("PORT", "8080"))
    with PilotServer(
        (host, port), cache, os.environ.get("WEC_SNAPSHOT_FILE", "")
    ) as server:
        print(f"OpenF1 Pilot: http://{host}:{port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    main()
