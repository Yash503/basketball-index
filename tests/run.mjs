// node tests/run.mjs : runs every tests/*.mjs (except itself) in sequence and prints a summary
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const files = fs.readdirSync(dir).filter(f => f.endsWith('.mjs') && f !== 'run.mjs').sort();
const rows = [];
for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(dir, f)], { encoding: 'utf8', cwd: path.join(dir, '..'), timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.status !== 0) console.log(`--- ${f} output ---\n${out.split('\n').filter(l => !/^PASS/.test(l)).join('\n')}`);
  rows.push([f, r.status === 0, out.trim().split('\n').pop()]);
}
console.log('\n== Summary ==');
for (const [f, ok, last] of rows) console.log(`${ok ? 'PASS' : 'FAIL'}  ${f.padEnd(24)} ${last}`);
const bad = rows.filter(r => !r[1]).length;
console.log(bad ? `${bad}/${rows.length} test files FAILED` : `all ${rows.length} test files passed`);
process.exit(bad ? 1 : 0);
