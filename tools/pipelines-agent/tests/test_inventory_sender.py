import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from inventory_sender import InventorySendError, portal_payload, send_inventory


KEY = "i" * 40
MANIFEST = {"schemaVersion": 1, "tenantId": "TEST",
            "jobs": [{"available": True, "name": "Expedição São João", "type": "API", "table": "stg_orders", "map_id": "orders", "dynamicFields": []}],
            "mappings": [{"available": True, "id": "orders", "targetFields": ["order_id"]}],
            "counts": {"jobs": 1, "mappings": 1, "unavailableJobs": 0, "unavailableMappings": 0}}


class FakePortal(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        shared = self.server.shared
        shared["path"] = self.path
        shared["key"] = self.headers.get("Authorization")
        shared["payload"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if shared.get("redirect"):
            self.send_response(302)
            self.send_header("Location", "http://example.test/steal")
            self.end_headers()
            return
        response = json.dumps({"tenantId": "TEST", "receivedAt": "2026-12-22T20:00:00Z", "jobCount": 1,
                               "mappingCount": 1, "replay": False}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(response)))
        self.end_headers()
        self.wfile.write(response)


class InventorySenderTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakePortal)
        self.server.shared = {}
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/api/pipelines/agent/inventory"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_payload_only_has_sanitized_metadata_and_stable_ids(self):
        payload = portal_payload(MANIFEST, captured_at="2026-12-22T20:00:00Z")
        self.assertEqual(payload["source"], "local_inventory_readonly")
        self.assertEqual(payload["jobs"][0]["id"], portal_payload(MANIFEST)["jobs"][0]["id"])
        self.assertEqual(payload["mappings"][0]["sourceFields"], [])
        self.assertEqual(payload["mappings"][0]["fieldCount"], 1)
        self.assertRegex(portal_payload(MANIFEST)["capturedAt"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
        self.assertNotIn("dynamicFields", json.dumps(payload))

    def test_send_and_redirect_block(self):
        result = send_inventory(MANIFEST, self.url, KEY, allow_local_http=True)
        self.assertEqual(result["jobCount"], 1)
        self.assertEqual(self.server.shared["path"], "/api/pipelines/agent/inventory?tenantId=TEST")
        self.assertEqual(self.server.shared["key"], "Bearer " + KEY)
        self.server.shared["redirect"] = True
        with self.assertRaises(InventorySendError) as caught:
            send_inventory(MANIFEST, self.url, KEY, allow_local_http=True)
        self.assertNotIn(KEY, str(caught.exception))

    def test_unavailable_and_external_http_do_not_send(self):
        invalid = {**MANIFEST, "jobs": [{**MANIFEST["jobs"][0], "available": False}]}
        with self.assertRaises(ValueError):
            send_inventory(invalid, self.url, KEY, allow_local_http=True)
        with self.assertRaises(ValueError):
            send_inventory(MANIFEST, "http://example.test/api/pipelines/agent/inventory", KEY, allow_local_http=True)
        secret_name = {**MANIFEST, "jobs": [{**MANIFEST["jobs"][0], "name": "https://private.example/token"}]}
        with self.assertRaises(ValueError):
            send_inventory(secret_name, self.url, KEY, allow_local_http=True)
        self.assertEqual(self.server.shared, {})
