import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { localRefreshEnabled } from "../src/lib/pipelines/local-oauth-refresh.ts";

test("refresh is off by default and never enabled in production", () => {
  assert.equal(localRefreshEnabled({ NODE_ENV: "development" }), false);
  assert.equal(localRefreshEnabled({ NODE_ENV: "production", PIPELINE_LOCAL_OAUTH_REFRESH_ENABLED: "yes" }), false);
});

test("detached refresh survives the requester process exiting", { skip: process.platform !== "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "datamat-oauth-test-"));
  const marker = join(root, "marker.txt");
  const worker = join(root, "fake-agent.py");
  writeFileSync(worker, `
import argparse, json, os, pathlib, time
p = argparse.ArgumentParser()
for name in ("root", "tenant", "job", "state-dir"):
    p.add_argument("--" + name, required=True)
a = p.parse_args()
pathlib.Path(os.environ["FAKE_MARKER"]).write_text(a.state_dir, encoding="utf-8")
time.sleep(1.2)
pathlib.Path(a.state_dir, "result.json").write_text(json.dumps({"code": "AUTH_REFRESH_READY"}), encoding="utf-8")
`, "utf8");
  try {
    const moduleUrl = pathToFileURL(resolve("src/lib/pipelines/local-oauth-refresh.ts")).href;
    const script = `import { requestLocalOAuthRefresh } from ${JSON.stringify(moduleUrl)};
      void requestLocalOAuthRefresh({ python: "python", root: "C:/fake",
        tenantId: "LOJAJUNTOS", jobName: "fake", worker: ${JSON.stringify(worker)},
        env: { ...process.env, FAKE_MARKER: ${JSON.stringify(marker)} } });
      process.exit(0);`;
    const launcher = spawnSync(process.execPath,
      ["--experimental-strip-types", "--input-type=module", "-e", script],
      { cwd: process.cwd(), timeout: 10_000, encoding: "utf8" });
    assert.equal(launcher.status, 0, launcher.stderr);
    let stateDir = "";
    for (let i = 0; i < 40; i++) {
      if (existsSync(marker)) stateDir = readFileSync(marker, "utf8");
      if (stateDir && existsSync(join(stateDir, "result.json"))) break;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.ok(stateDir, "the independent agent should start");
    assert.deepEqual(JSON.parse(readFileSync(join(stateDir, "result.json"), "utf8")),
      { code: "AUTH_REFRESH_READY" });
    const target = resolve(stateDir);
    const temp = resolve(tmpdir()) + sep;
    if (target.startsWith(temp) && target.slice(temp.length).match(/^datamat-pipeline-oauth-[A-Za-z0-9_-]+$/)) {
      rmSync(target, { recursive: true, force: true });
    }
  } finally {
    const target = resolve(root);
    const temp = resolve(tmpdir()) + sep;
    if (target.startsWith(temp) && target.slice(temp.length).match(/^datamat-oauth-test-[A-Za-z0-9_-]+$/)) {
      rmSync(target, { recursive: true, force: true });
    }
  }
});
