import assert from "node:assert/strict";
import test from "node:test";
import { ambiguousRunNotice, formatDuration, runSourceLabel } from "../src/components/pipelines/model.ts";

test("aviso conta horários de início ambíguos, não execuções", () => {
  assert.equal(ambiguousRunNotice(0), null);
  assert.match(ambiguousRunNotice(1), /^1 início ambíguo;/);
  assert.match(ambiguousRunNotice(2), /^2 inícios ambíguos;/);
});

test("origem exibida distingue carga manual, agendada e observação sem inferir o modo", () => {
  assert.equal(runSourceLabel("manual"), "Carga manual");
  assert.equal(runSourceLabel("scheduled"), "Carga agendada");
  assert.equal(runSourceLabel("observed"), "Observada no log");
  assert.equal(runSourceLabel("desconhecida"), "Origem não identificada");
});

test("duração arredondada não exibe 60 segundos dentro do minuto", () => {
  assert.equal(formatDuration(119.7), "2 min 0 s");
  assert.equal(formatDuration(59.95), "1 min 0 s");
  assert.equal(formatDuration(3661.8), "1 h 1 min 2 s");
  assert.equal(formatDuration(-1), "Não disponível");
});
