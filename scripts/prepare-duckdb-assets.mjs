import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-browser.cjs'));
const output = join(process.cwd(), 'public', 'duckdb');
mkdirSync(output, { recursive: true });
for (const name of ['duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']) {
  copyFileSync(join(dist, name), join(output, name));
}
