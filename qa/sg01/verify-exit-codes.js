// Controlled failure checks for the SG-01 regression exit-code mechanism.
// Each case invokes the same finish() used by verify.js and asserts exit code 1
// after both log files are written. No browser or backend is required.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { EXPECTED_SCENARIOS } = require('./check-results');

const OUT = process.env.SG01_EXIT_OUT || '/tmp/sg01-exit-checks';
fs.mkdirSync(OUT, { recursive: true });
const good = EXPECTED_SCENARIOS.map((name) => ({ name, pass: true, detail: {} }));

const cases = [
  { name: 'failed-scenario', results: good.map((r, i) => (i === 0 ? { ...r, pass: false } : r)) },
  { name: 'missing-scenario', results: good.slice(0, -1) },
  { name: 'duplicate-scenario', results: [...good, { ...good[0] }] },
];

let ok = true;
for (const c of cases) {
  const dir = path.join(OUT, c.name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'input-results.json'), JSON.stringify(c.results, null, 2));
  const code = `
    const { finish } = require(${JSON.stringify(path.join(__dirname, 'check-results.js'))});
    const results = require(${JSON.stringify(path.join(dir, 'input-results.json'))});
    finish(results, [{ controlled: true, case: ${JSON.stringify(c.name)} }], ${JSON.stringify(dir)});
  `;
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' });
  const logsSaved =
    fs.existsSync(path.join(dir, 'results.json')) &&
    fs.existsSync(path.join(dir, 'browser-logs.json'));
  const pass = r.status === 1 && logsSaved;
  ok = ok && pass;
  console.log(
    (pass ? 'PASS ' : 'FAIL ') +
      c.name +
      ' exit=' +
      r.status +
      ' logsSaved=' +
      logsSaved +
      ' ' +
      (r.stderr || '').trim(),
  );
}
process.exitCode = ok ? 0 : 1;
