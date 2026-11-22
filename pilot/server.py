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
}
FILTERS = {
    "year",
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
    if endpoint not in {"sessions", "meetings"}:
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
    def __init__(self, base_url, token="", interval=2.1):
        self.base = base_url.rstrip("/")
        self.token = token
        self.interval = interval
        self.lock = threading.Lock()
        self.entries = OrderedDict()
        self.bytes = 0
        self.next_request = 0

    def get(self, endpoint, query):
        normalized = validated_query(endpoint, query)
        key = (endpoint, normalized)
        with self.lock:
            now = time.monotonic()
            cached = self.entries.get(key)
            if cached and now < cached[0]:
                self.entries.move_to_end(key)
                return cached[1], "HIT"
            wait = self.next_request - now
            if wait > 0:
                time.sleep(wait)
            self.next_request = time.monotonic() + self.interval
            headers = {"Accept": "application/json", "User-Agent": "OpenF1-Pilot/1.0"}
            if self.token:
                headers["Authorization"] = "Bearer " + self.token
            try:
                request = Request(
                    self.base + "/" + endpoint + "?" + normalized, headers=headers
                )
                with urlopen(request, timeout=25) as response:
                    body = response.read(MAX_RESPONSE + 1)
                if len(body) > MAX_RESPONSE:
                    raise UpstreamError(
                        502, "De dataset is te groot. Kies een korter tijdvenster."
                    )
                if not isinstance(json.loads(body), list):
                    raise UpstreamError(502, "OpenF1 gaf een onverwacht antwoord.")
            except HTTPError as error:
                status = error.code if error.code in {401, 403, 404, 429} else 502
                with error:
                    detail = error.read(1024)
                # The public API uses this documented wire response for an empty
                # filtered window. Preserve that meaning, not an invented position.
                if status == 404 and b"No results found" in detail:
                    body = b"[]"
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
                    "OpenF1 is tijdelijk niet bereikbaar. Probeer opnieuw of open de demo.",
                ) from None
            ttl = 60 if endpoint in {"sessions", "meetings"} else 30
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

    def __init__(self, address, upstream):
        self.upstream = upstream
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
    cache = OpenF1Cache(base, os.environ.get("OPENF1_TOKEN", ""))
    host, port = os.environ.get("HOST", "0.0.0.0"), int(os.environ.get("PORT", "8080"))
    with PilotServer((host, port), cache) as server:
        print(f"OpenF1 Pilot: http://{host}:{port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    main()
