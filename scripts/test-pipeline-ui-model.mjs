import assert from "node:assert/strict";
import test from "node:test";
import { ambiguousRunNotice } from "../src/components/pipelines/model.ts";

test("aviso conta horários de início ambíguos, não execuções", () => {
  assert.equal(ambiguousRunNotice(0), null);
  assert.match(ambiguousRunNotice(1), /^1 início ambíguo;/);
  assert.match(ambiguousRunNotice(2), /^2 inícios ambíguos;/);
});
