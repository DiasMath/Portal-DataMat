import json
import unittest
from datetime import datetime

from catalog_observation import compare_catalog_observation


INVENTORY = {"schemaVersion": 1, "tenantId": "TEST", "jobs": [
    {"available": True, "name": "Pedidos"}, {"available": True, "name": "Clientes"}]}
SNAPSHOT = {"schemaVersion": 1, "tenantId": "TEST", "runs": [{"startedAt": "2026-12-22T08:00:00",
            "jobs": [{"name": "Pedidos", "status": "succeeded"}, {"name": "Fora do catálogo: private-token", "status": "failed"}]}]}


class CatalogObservationTests(unittest.TestCase):
    def test_current_run_reports_missing_and_outside_without_raw_name_or_failure(self):
        result = compare_catalog_observation(INVENTORY, SNAPSHOT, now_local=datetime(2026, 12, 22, 9))
        self.assertEqual(result["recency"]["state"], "current")
        self.assertEqual(result["counts"]["matchedJobs"], 1)
        self.assertEqual(result["counts"]["notRecentlyObserved"], 1)
        self.assertEqual(result["counts"]["observedOutsideCatalog"], 1)
        serialized = json.dumps(result)
        self.assertNotIn("private-token", serialized)
        self.assertNotIn("failed", serialized)
        self.assertNotIn("succeeded", serialized)

    def test_stale_run_marks_all_catalog_as_not_recent_without_inferred_failure(self):
        result = compare_catalog_observation(INVENTORY, SNAPSHOT, now_local=datetime(2026, 12, 25, 9))
        self.assertEqual(result["recency"]["state"], "stale")
        self.assertEqual(result["counts"]["notRecentlyObserved"], 2)
        self.assertEqual(len(result["catalogNotRecentlyObservedIds"]), 2)

    def test_no_run_and_duplicate_identity_are_unknown_or_ambiguous(self):
        empty = {**SNAPSHOT, "runs": []}
        result = compare_catalog_observation(INVENTORY, empty, now_local=datetime(2026, 12, 22, 9))
        self.assertEqual(result["recency"]["state"], "unknown")
        self.assertIsNone(result["counts"]["notRecentlyObserved"])
        duplicate = {**SNAPSHOT, "runs": [{**SNAPSHOT["runs"][0], "jobs": [{"name": "Pedidos"}, {"name": "Pedidos"}]}]}
        result = compare_catalog_observation(INVENTORY, duplicate, now_local=datetime(2026, 12, 22, 9))
        self.assertEqual(result["counts"]["ambiguousNames"], 1)
        self.assertEqual(result["counts"]["matchedJobs"], 0)

    def test_tenant_mismatch_is_rejected(self):
        with self.assertRaises(ValueError):
            compare_catalog_observation(INVENTORY, {**SNAPSHOT, "tenantId": "OTHER"},
                                        now_local=datetime(2026, 12, 22, 9))

    def test_invalid_time_is_not_returned_as_raw_log_text(self):
        malformed = {**SNAPSHOT, "runs": [{**SNAPSHOT["runs"][0], "startedAt": "private-token"}]}
        result = compare_catalog_observation(INVENTORY, malformed, now_local=datetime(2026, 12, 22, 9))
        self.assertIsNone(result["lastRunStartedAt"])
        self.assertEqual(result["recency"]["state"], "unknown")
        self.assertNotIn("private-token", json.dumps(result))
        with self.assertRaises(ValueError):
            compare_catalog_observation({**INVENTORY, "tenantId": "private-token@example"}, SNAPSHOT,
                                        now_local=datetime(2026, 12, 22, 9))


if __name__ == "__main__":
    unittest.main()
