"""Real HTTP contract and failure tests with a deterministic upstream."""
import gzip
import io
import json
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import (  # noqa: E402
    OpenF1Cache,
    PilotServer,
    UpstreamError,
    validated_query,
)


class FixtureHandler(BaseHTTPRequestHandler):
    calls = 0
    mode = "ok"

    def do_GET(self):
        type(self).calls += 1
        if self.mode == "empty":
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b'{"detail":"No results found."}')
        elif self.mode in {"quota", "unavailable"}:
            self.send_response(429 if self.mode == "quota" else 401)
            self.end_headers()
        else:
            body = json.dumps(
                [{"driver_number": 1, "full_name": "Max Verstappen"}]
            ).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def log_message(self, *_args):
        pass


class PilotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = ThreadingHTTPServer(("127.0.0.1", 0), FixtureHandler)
        cls.worker = threading.Thread(target=cls.fixture.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.fixture.shutdown()
        cls.fixture.server_close()
        cls.worker.join()

    def setUp(self):
        FixtureHandler.mode = "ok"
        FixtureHandler.calls = 0
        self.cache = OpenF1Cache(
            "http://127.0.0.1:" + str(self.fixture.server_port), interval=0
        )

    def test_data_integrity_shared_cache_coalesces_requests(self):
        with ThreadPoolExecutor(max_workers=5) as pool:
            results = list(
                pool.map(
                    lambda _: self.cache.get("drivers", "session_key=1234"), range(5)
                )
            )
        self.assertEqual(FixtureHandler.calls, 1)
        self.assertEqual(sum(status == "MISS" for _, status in results), 1)
        self.assertEqual(json.loads(results[0][0])[0]["full_name"], "Max Verstappen")

    def test_data_integrity_auth_and_quota_errors_are_not_empty_successes(self):
        for mode, status in [("quota", 429), ("unavailable", 401)]:
            FixtureHandler.mode = mode
            self.cache.next_request = 0
            with self.assertRaises(UpstreamError) as context:
                self.cache.get("drivers", "session_key=1234")
            self.assertEqual(context.exception.status, status)
            self.assertEqual(len(self.cache.entries), 0)

    def test_data_integrity_empty_window_is_not_a_connection_failure(self):
        FixtureHandler.mode = "empty"
        body, _ = self.cache.get("drivers", "session_key=1234")
        self.assertEqual(json.loads(body), [])

    def test_circuit_reference_has_fixed_host_and_never_receives_openf1_credentials(
        self,
    ):
        requests = []
        body = json.dumps(
            {"marshalSectors": [{"number": 1, "trackPosition": {"x": 10, "y": 20}}]}
        ).encode()

        def source(request, timeout):
            requests.append(request)
            return io.BytesIO(body)

        cache = OpenF1Cache(
            "http://localhost:9999", token="test-only-openf1-token", interval=0
        )
        with patch("server.urlopen", source):
            first, _ = cache.get("circuit", "circuit_key=55&year=2025")
            second, status = cache.get("circuit", "year=2025&circuit_key=55")
        self.assertEqual(first, body)
        self.assertEqual(second, body)
        self.assertEqual(status, "HIT")
        self.assertEqual(len(requests), 1)
        self.assertEqual(
            requests[0].full_url, "https://api.multiviewer.app/api/v1/circuits/55/2025"
        )
        self.assertIsNone(requests[0].get_header("Authorization"))
        for query in [
            "year=2025",
            "circuit_key=55&year=2025&url=example",
            "circuit_key=0&year=2025",
            "circuit_key=55&year=9999",
        ]:
            with self.subTest(query=query), self.assertRaises(ValueError):
                validated_query("circuit", query)

    def test_pilot_safety_rejects_unbounded_queries_and_arbitrary_targets(self):
        for endpoint, query in [
            ("https://example.com", ""),
            ("drivers", ""),
            ("drivers", "session_key=123&token=secret"),
            ("location", "session_key=123"),
            (
                "location",
                "session_key=123&date%3E=2025-08-31T13:00:00Z&date%3C=2025-08-31T14:00:00Z",
            ),
        ]:
            with self.subTest(endpoint=endpoint, query=query), self.assertRaises(
                ValueError
            ):
                validated_query(endpoint, query)
        self.assertIn(
            "session_key=123",
            validated_query(
                "location",
                "session_key=123&date%3E=2025-08-31T13:00:00Z&date%3C=2025-08-31T13:01:30Z",
            ),
        )

    def test_replay_location_cache_survives_scrubbing_and_compresses_delivery(self):
        # A real HTTP response with a large GPS block must round-trip losslessly.
        body = json.dumps(
            [{"driver_number": 1, "x": i, "y": 20} for i in range(1000)]
        ).encode()
        query = (
            "session_key=1234&date%3E=2025-08-31T13:00:00Z&date%3C=2025-08-31T13:03:00Z"
        )
        normalized = validated_query("location", query)
        import time

        self.cache.entries[("location", normalized)] = (time.monotonic() + 900, body)
        self.cache.bytes = len(body)
        server = PilotServer(("127.0.0.1", 0), self.cache)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            request = Request(
                "http://127.0.0.1:"
                + str(server.server_port)
                + "/api/location?"
                + query,
                headers={"Accept-Encoding": "gzip"},
            )
            with urlopen(request) as response:
                self.assertEqual(response.headers["Content-Encoding"], "gzip")
                self.assertEqual(response.headers["X-OpenF1-Cache"], "HIT")
                compressed = response.read()
            self.assertEqual(gzip.decompress(compressed), body)
            self.assertLess(len(compressed), len(body) / 4)
            self.assertEqual(FixtureHandler.calls, 0)
        finally:
            server.shutdown()
            server.server_close()
            worker.join()

    def test_website_http_headers_traversal_and_install_assets(self):
        server = PilotServer(("127.0.0.1", 0), self.cache)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        base = "http://127.0.0.1:" + str(server.server_port)
        try:
            with urlopen(base + "/") as response:
                self.assertIn(b"OpenF1 Pitwall", response.read())
                self.assertIn(
                    "object-src 'none'", response.headers["Content-Security-Policy"]
                )
            for path in [
                "/server.py",
                "/../server.py",
                "/%2e%2e/server.py",
                "/api/unknown",
                "/api/drivers",
            ]:
                with self.subTest(path=path), self.assertRaises(HTTPError) as context:
                    urlopen(base + path)
                self.assertIn(context.exception.code, [400, 404])
                context.exception.close()
            with urlopen(base + "/api/drivers?session_key=1234") as response:
                self.assertEqual(json.load(response)[0]["driver_number"], 1)
            with urlopen(base + "/manifest.webmanifest") as response:
                manifest = json.load(response)
            self.assertEqual(manifest["display"], "standalone")
            for icon in manifest["icons"]:
                with urlopen(base + icon["src"]) as response:
                    self.assertTrue(response.read().startswith(b"\x89PNG"))
        finally:
            server.shutdown()
            server.server_close()
            worker.join()


if __name__ == "__main__":
    unittest.main()
