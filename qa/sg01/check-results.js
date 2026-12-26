// Exit-code validation for SG-01 browser regression.
// Logs are written before returning a non-zero exit code.
const fs = require('fs');
const path = require('path');

const EXPECTED_SCENARIOS = [
  'bounded-polling-record',
  'bounded-polling-attachment',
  'request-timeout-10s',
  'network-error-and-recheck',
  'slow-request-3s',
  'close-detail-stops-polling',
  'retry-confirm-and-single-post',
  'edit-concurrency-pause-resume',
  'attachment-failed-no-polling',
  'edit-draft-blocks-retry',
  'fact-edit-disables-retry',
  'abort-on-close-no-error',
  'stalled-then-ready-recheck',
  'stalled-other-op-clears-stale-error',
  'stalled-pending-other-op-no-auto-poll',
  'timeout-then-manual-retry-recovers',
  'upload-and-retry-no-overlap',
  'retry-post-timeout-releases-ui',
  'last-get-timeout-within-60s-budget',
  'retry-timeout-warning-persists-until-ready',
];

function validate(results) {
  const names = results.map((r) => r.name);
  return {
    failed: results.filter((r) => r.pass !== true).map((r) => r.name),
    duplicates: names.filter((n, i) => names.indexOf(n) !== i),
    missing: EXPECTED_SCENARIOS.filter((n) => !names.includes(n)),
    unexpected: names.filter((n) => !EXPECTED_SCENARIOS.includes(n)),
  };
}

function finish(results, browserLogs, out) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  fs.writeFileSync(path.join(out, 'browser-logs.json'), JSON.stringify(browserLogs, null, 2));
  const issues = validate(results);
  const failed = Object.values(issues).some((list) => list.length > 0);
  console.log(
    (failed ? 'FAIL ' : 'PASS ') +
      'verify-exit=' +
      (failed ? 1 : 0) +
      ' ' +
      JSON.stringify(issues),
  );
  if (failed) process.exitCode = 1;
  return issues;
}

module.exports = { EXPECTED_SCENARIOS, validate, finish };
