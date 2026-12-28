import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from operational_health import project_operational_health
from inventory import build_inventory
from monitor import PipelineMonitor
from inventory_sender import portal_payload


INVENTORY = {"schemaVersion": 1, "tenantId": "TEST", "jobs": [
    {"available": True, "name": "Pedidos"}, {"available": True, "name": "Clientes"}]}
SNAPSHOT = {"schemaVersion": 1, "tenantId": "TEST", "runs": [{"startedAt": "2026-12-22T08:00:00",
    "jobs": [{"name": "Pedidos", "durationSeconds": 20, "durationBasis": "measured",
              "stages": [{"stage": "extraction", "durationSeconds": 12, "basis": "measured"},
                         {"stage": "load", "durationSeconds": 7, "basis": "log_timestamps"}]},
             {"name": "private-token-from-log", "durationSeconds": 500, "stages": []}]}]}
NOW = datetime(2026, 12, 22, 12, tzinfo=timezone.utc)
STATE = {"tenantId": "TEST", "lastSentAt": NOW.timestamp() - 60}


class OperationalHealthTests(unittest.TestCase):
    def project(self, inventory=INVENTORY, snapshot=SNAPSHOT, state=STATE, now=NOW):
        return project_operational_health(inventory, snapshot, state, now_utc=now,
                                          time_zone="America/Sao_Paulo")

    def test_freshness_coverage_and_slowest_are_sanitized(self):
        result = self.project()
        self.assertEqual(result["bridge"]["state"], "fresh")
        self.assertEqual(result["lastRun"]["state"], "fresh")
        self.assertEqual(result["coverage"]["catalogWithoutObservation"], 1)
        self.assertEqual(result["coverage"]["observedOutsideCatalog"], 1)
        self.assertEqual(result["coverage"]["stageDurations"]["extraction"], 1)
        self.assertEqual(result["slowestObservedJobs"][0]["stages"][0]["durationSeconds"], 12)
        serialized = json.dumps(result)
        self.assertNotIn("private-token", serialized)
        self.assertNotIn("succeeded", serialized)

    def test_stale_and_missing_times_do_not_claim_etl_failure(self):
        result = self.project(state={"tenantId": "TEST", "lastSentAt": NOW.timestamp() - 99999},
                              now=datetime(2026, 12, 30, tzinfo=timezone.utc))
        self.assertEqual(result["bridge"]["state"], "stale")
        self.assertEqual(result["lastRun"]["state"], "stale")
        empty = {**SNAPSHOT, "runs": []}
        result = self.project(snapshot=empty, state={"tenantId": "TEST", "lastSentAt": 0})
        self.assertEqual(result["bridge"]["state"], "unknown")
        self.assertEqual(result["lastRun"]["state"], "unknown")
        self.assertNotIn("failed", json.dumps(result))

    def test_tenant_mismatch_and_ambiguous_job_are_handled(self):
        with self.assertRaises(ValueError):
            self.project(snapshot={**SNAPSHOT, "tenantId": "OTHER"})
        duplicate = {**SNAPSHOT, "runs": [{**SNAPSHOT["runs"][0], "jobs": [
            {"name": "Pedidos", "durationSeconds": 10}, {"name": "Pedidos", "durationSeconds": 20}]}]}
        result = self.project(snapshot=duplicate)
        self.assertEqual(result["coverage"]["ambiguousJobNames"], 1)
        self.assertEqual(result["coverage"]["jobsWithTotalDuration"], 0)

    def test_real_inventory_and_monitor_shapes_link_by_same_job_id(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            pipeline = root / "tenants" / "TEST" / "pipelines"
            pipeline.mkdir(parents=True)
            (pipeline / "jobs.py").write_text("JOBS=[Job(name='Pedidos',type='API',map_id='orders',table='stg_orders')]", encoding="utf-8")
            (pipeline / "mappings.py").write_text("MAPPINGS={'orders':MappingSpec(src_to_tgt={'a':'order_id'})}", encoding="utf-8")
            inventory = build_inventory(root, "TEST")
            log = root / "TEST.log"
            log.write_text("2026-12-22 08:00:00,000 - DataMat.Main - INFO - Iniciando execução dos jobs de STG...\n"
                           "2026-12-22 08:00:01,000 - DataMat.TEST_DW - INFO - [Pedidos] Iniciando job...\n"
                           "2026-12-22 08:00:03,000 - DataMat.TEST_DW - INFO - [Pedidos] Tempo total do job: 2.0s\n", encoding="utf-8")
            state_path = root / "state.json"
            monitor = PipelineMonitor(log, "TEST", state_path)
            snapshot, _ = monitor.poll()
            state = json.loads(state_path.read_text(encoding="utf-8"))
            result = self.project(inventory=inventory, snapshot=snapshot, state=state)
            portal_id = portal_payload(inventory)["jobs"][0]["id"]
            self.assertEqual(result["slowestObservedJobs"][0]["jobId"], portal_id)

    def test_portal_name_normalization_keeps_catalog_id(self):
        inventory = {"schemaVersion": 1, "tenantId": "TEST", "jobs": [{"available": True, "name": "Expedição São"}], "mappings": []}
        snapshot = {**SNAPSHOT, "runs": [{**SNAPSHOT["runs"][0], "jobs": [
            {"name": "  EXPEDIÇÃO SÃO  ", "durationSeconds": 3, "stages": []}]}]}
        result = self.project(inventory=inventory, snapshot=snapshot)
        self.assertEqual(result["coverage"]["observedCatalogJobs"], 1)
        self.assertEqual(result["slowestObservedJobs"][0]["jobId"], portal_payload(inventory)["jobs"][0]["id"])

    def test_outside_catalog_counts_occurrences_like_portal(self):
        jobs = SNAPSHOT["runs"][0]["jobs"]
        snapshot = {**SNAPSHOT, "runs": [{**SNAPSHOT["runs"][0], "jobs": [*jobs, jobs[1]]}]}
        result = self.project(snapshot=snapshot)
        self.assertEqual(result["coverage"]["observedOutsideCatalog"], 2)


if __name__ == "__main__":
    unittest.main()
