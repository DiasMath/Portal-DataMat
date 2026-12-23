import unittest

from command_plan import plan_command


class CommandPlanTests(unittest.TestCase):
    def plan(self, mode, **options):
        return plan_command(mode, "LOJAJUNTOS", allowed_tenants=["LOJAJUNTOS"], allowed_jobs=["Pedidos", "Clientes"], **options)

    def test_valid_modes_are_fixed_argument_arrays(self):
        cases = [
            ("validate", {}, ("core/main.py", "LOJAJUNTOS", "--validate")),
            ("preview", {"job": "Pedidos", "rows": 100}, ("core/main.py", "LOJAJUNTOS", "-j", "Pedidos", "-p", "-l", "100")),
            ("export_excel", {"job": "Pedidos", "rows": 200}, ("core/main.py", "LOJAJUNTOS", "-j", "Pedidos", "-e", "-l", "200")),
            ("job_stg", {"job": "Pedidos"}, ("core/main.py", "LOJAJUNTOS", "-j", "Pedidos")),
            ("procedures_only", {}, ("core/main.py", "LOJAJUNTOS", "-po")),
            ("flow_full", {}, ("core/main.py", "LOJAJUNTOS")),
        ]
        for mode, arguments, expected in cases:
            with self.subTest(mode=mode):
                self.assertEqual(self.plan(mode, **arguments).argv, expected)

    def test_only_full_flow_refreshes_power_bi_automatically(self):
        self.assertTrue(self.plan("flow_full").refreshes_power_bi)
        self.assertFalse(self.plan("job_stg", job="Pedidos").refreshes_power_bi)
        self.assertFalse(self.plan("procedures_only").refreshes_power_bi)
        self.assertFalse(self.plan("preview", job="Pedidos", rows=10).writes_database)
        self.assertTrue(self.plan("preview", job="Pedidos", rows=10).may_write_operational_log)
        self.assertTrue(self.plan("export_excel", job="Pedidos", rows=10).may_write_operational_log)
        self.assertFalse(self.plan("validate").may_write_operational_log)

    def test_rejects_untrusted_tenant_job_and_extra_modes(self):
        with self.assertRaises(ValueError):
            plan_command("flow_full", "OTHER", allowed_tenants=["LOJAJUNTOS"], allowed_jobs=[])
        for job in ("Other", "../Pedidos", "Pedidos\n--validate", "-p"):
            with self.assertRaises(ValueError):
                self.plan("job_stg", job=job)
        with self.assertRaises(ValueError):
            self.plan("shell", job="Pedidos")

    def test_rejects_invalid_combinations_and_limits(self):
        for options in ({"job": "Pedidos", "rows": 0}, {"job": "Pedidos", "rows": 100001}, {"job": "Pedidos", "rows": True}, {"job": "Pedidos"}):
            with self.assertRaises(ValueError):
                self.plan("preview", **options)
        with self.assertRaises(ValueError):
            self.plan("flow_full", job="Pedidos")
        with self.assertRaises(ValueError):
            self.plan("job_stg", job="Pedidos", rows=50)


if __name__ == "__main__":
    unittest.main()
