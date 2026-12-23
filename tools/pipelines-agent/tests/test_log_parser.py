import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from log_parser import LogResetError, TenantLogParser, main, read_incremental


PREFIX = "2026-12-22 08:43:21,815 - DataMat.Main - INFO - "
LOG = [
    PREFIX + "Iniciando execução dos jobs de STG...\n",
    "2026-12-22 08:43:21,815 - DataMat.TEST_DW - INFO - ▶️  [Pedidos] Iniciando job...\n",
    "2026-12-22 08:43:21,816 - DataMat.TEST_DW - INFO - [Pedidos] Extraindo dados brutos...\n",
    "2026-12-22 08:43:23,816 - DataMat.TEST_DW - INFO - ✅ [Pedidos] Extração concluída: 15 registros brutos em 2.00s\n",
    "2026-12-22 08:43:23,817 - DataMat.TEST_DW - INFO - [Pedidos] Normalizando dados...\n",
    "2026-12-22 08:43:23,827 - DataMat.TEST_DW - INFO - [Pedidos] Após normalização: 15 registros. Colunas: ['sensitive']\n",
    "2026-12-22 08:43:23,829 - DataMat.TEST_DW - INFO - 🔧 [Pedidos] Preparando e mapeando dataframe...\n",
    "2026-12-22 08:43:23,839 - DataMat.TEST_DW - INFO - [Pedidos] Após mapeamento: 15 registros.\n",
    "2026-12-22 08:43:23,845 - DataMat.TEST_DW - INFO - 🔎 [Pedidos] Validando qualidade dos dados...\n",
    "2026-12-22 08:43:23,865 - DataMat.TEST_DW - INFO - [Pedidos] Validação concluída com sucesso.\n",
    "2026-12-22 08:43:23,866 - DataMat.TEST_DW - INFO - 🚚 [Pedidos] Carregando 15 linhas para 'TEST_STG.tabela'...\n",
    "2026-12-22 08:43:23,885 - DataMat.TEST_DW - INFO - 🎉 [Pedidos] Carga concluída: 15 inseridos, 0 atualizados.\n",
    "2026-12-22 08:43:23,886 - DataMat.TEST_DW - INFO - ⏱️  [Pedidos] Tempo total do job: 2.07s\n",
]


class ParserTests(unittest.TestCase):
    def test_measured_and_derived_intervals_without_raw_message(self):
        parser = TenantLogParser("TEST")
        parser.feed_lines(LOG)
        job = parser.snapshot()["runs"][0]["jobs"][0]
        self.assertEqual(job["durationSeconds"], 2.07)
        self.assertEqual(job["extractionSeconds"], 2.0)
        self.assertEqual(job["inserted"], 15)
        self.assertEqual(job["status"], "succeeded")
        self.assertEqual(job["stages"][0]["basis"], "measured")
        self.assertEqual(job["stages"][1]["basis"], "log_timestamps")
        self.assertNotIn("sensitive", str(job))

    def test_incremental_complete_lines_only_and_no_duplicates(self):
        parser = TenantLogParser("TEST")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tenant.log"
            path.write_bytes("".join(LOG[:3]).encode() + LOG[3].encode()[:25])
            cursor = read_incremental(path, parser)
            self.assertEqual(parser.lines_read, 3)
            with path.open("ab") as handle:
                handle.write(LOG[3].encode()[25:] + "".join(LOG[4:]).encode())
            cursor = read_incremental(path, parser, cursor)
            self.assertEqual(parser.lines_read, len(LOG))
            read_incremental(path, parser, cursor)
            self.assertEqual(parser.lines_read, len(LOG))

    def test_failed_attempt(self):
        parser = TenantLogParser("TEST")
        parser.feed_lines([
            LOG[0], LOG[1],
            "2026-12-22 08:43:28,000 - DataMat.Main - CRITICAL - ❌ [Pedidos] Falhou na 1ª tentativa (6.2s): erro sintético\n",
        ])
        job = parser.snapshot()["runs"][0]["jobs"][0]
        self.assertEqual(job["status"], "failed")
        self.assertEqual(job["attempts"], 1)
        self.assertEqual(job["durationSeconds"], 6.2)
        self.assertEqual(job["durationBasis"], "failure_logged")
        self.assertNotIn("erro sintético", str(job))

    def test_new_run_does_not_confirm_previous(self):
        parser = TenantLogParser("TEST")
        parser.feed_lines([
            LOG[0], LOG[1],
            "2026-12-23 08:43:21,815 - DataMat.Main - INFO - Iniciando execução dos jobs de STG...\n",
        ])
        self.assertEqual(parser.snapshot(last=2)["runs"][0]["status"], "unconfirmed")
        self.assertIsNone(parser.snapshot(last=2)["runs"][0]["finishedAt"])
        self.assertEqual(parser.snapshot(last=2)["runs"][1]["status"], "running")

    def test_truncated_or_replaced_log_requires_reconciliation(self):
        parser = TenantLogParser("TEST")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tenant.log"
            path.write_text("".join(LOG), encoding="utf-8")
            cursor = read_incremental(path, parser)
            consumed = parser.lines_read
            path.write_text("short\n", encoding="utf-8")
            with self.assertRaises(LogResetError):
                read_incremental(path, parser, cursor)
            self.assertEqual(parser.lines_read, consumed)

            middle_change = "".join(LOG).replace("Após mapeamento", "Após mapeamenxo")
            path.write_text(middle_change, encoding="utf-8")
            with self.assertRaises(LogResetError):
                read_incremental(path, parser, cursor)
            self.assertEqual(parser.lines_read, consumed)

            path.write_text("".join(LOG), encoding="utf-8")
            replacement = "2026-12-22 00:00:00,000" + "".join(LOG)[23:]
            path.write_text(replacement, encoding="utf-8")
            with self.assertRaises(LogResetError):
                read_incremental(path, parser, cursor)
            self.assertEqual(parser.lines_read, consumed)

    def test_cli_rejects_output_inside_py_checkout(self):
        with tempfile.TemporaryDirectory() as folder:
            checkout = Path(folder) / "_PY"
            checkout.mkdir()
            log = checkout / "tenant.log"
            log.write_text("".join(LOG), encoding="utf-8")
            output = checkout / "snapshot.json"
            with patch("sys.argv", ["log_parser.py", "--log", str(log), "--tenant", "TEST", "--out", str(output)]):
                with self.assertRaises(ValueError):
                    main()
            self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
