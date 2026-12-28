import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const root = dirname(scriptsDir);
const tests = readdirSync(scriptsDir)
  .filter((name) => /^test-pipeline-.*\.mjs$/.test(name) && !/(?:http|emulator)/.test(name))
  .sort();

let failed = 0;
for (const name of tests) {
  const result = spawnSync(process.execPath, [
    "--no-warnings",
    "--experimental-loader", "./scripts/resolve-ts-loader.mjs",
    "--experimental-strip-types", `./scripts/${name}`,
  ], { cwd: root, encoding: "utf8" });
  if (result.status === 0) continue;
  failed += 1;
  process.stderr.write(`FAIL ${name}\n${result.stdout ?? ""}${result.stderr ?? ""}\n`);
}

process.stdout.write(`Pipelines unitários: ${tests.length - failed}/${tests.length} passaram.\n`);
if (failed) process.exitCode = 1;
