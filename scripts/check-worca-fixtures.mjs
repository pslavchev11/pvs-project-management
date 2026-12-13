#!/usr/bin/env node
// scripts/check-worca-fixtures.mjs: checks the recorded worca fixtures (test/fixtures/worca) against the
// acceptance criteria of opusPlans/PLAN-worca-contract-spike.md, without worca installed.
//
//   node scripts/check-worca-fixtures.mjs        exit 0 = every check passed

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'worca');
const EXPECTED = [
  '01-health.json', '02-run-clarify-done.ndjson', '03-run-pause-resume.ndjson', '04-run-stop.ndjson',
  '05-restart-hello.ndjson', '06-errors.json', '07-history.json', '08-cli-runs.json',
  '09-same-branch.ndjson', '10-push.json',
];

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) failures += 1;
};

const read = (name) => fs.readFileSync(path.join(FIX, name), 'utf8');
const json = (name) => JSON.parse(read(name));
function ndjson(name) {
  return read(name).split('\n').filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l); } catch (e) { throw new Error(`${name}:${i + 1} does not parse: ${e.message}`); }
  });
}

// 1. all 10 fixture files exist, every .ndjson line parses
for (const name of EXPECTED) check(fs.existsSync(path.join(FIX, name)), `${name} exists`);
const streams = {};
for (const name of EXPECTED.filter((n) => n.endsWith('.ndjson'))) {
  try {
    streams[name] = ndjson(name);
    check(streams[name].length > 0 && streams[name].every((f) => typeof f.t === 'number' && typeof f.type === 'string'),
      `${name}: ${streams[name].length} lines parse, each with t and type`);
  } catch (e) {
    check(false, e.message);
  }
}
for (const name of EXPECTED.filter((n) => n.endsWith('.json'))) {
  try { json(name); check(true, `${name} parses`); } catch (e) { check(false, `${name} parses (${e.message})`); }
}

// 2. health
const health = json('01-health.json');
check(health.response?.body?.name === '@worca/app', '01: /api/health answers name @worca/app');

// 3. run A asked a clarify question and finished done
const a = streams['02-run-clarify-done.ndjson'] || [];
check(a.some((f) => f.type === 'question' && f.kind === 'clarify' && Array.isArray(f.questions)), '02: a clarify question frame with questions[]');
check(a.some((f) => f.type === 'done' && f.status === 'done'), '02: run A ends with done/status done');

// 4. pause/resume: frames after resume carry a different runId and the same pipeline id
const b = streams['03-run-pause-resume.ndjson'] || [];
const paused = b.find((f) => f.type === 'done' && f.status === 'paused');
check(!!paused, '03: a done frame with status paused');
if (paused) {
  const pid = b.find((f) => f.type === 'state' && f.runId === paused.runId && typeof f.id === 'string')?.id;
  const after = b.filter((f) => f.t > paused.t && f.type === 'state' && f.id === pid);
  const resumedRunIds = new Set(after.map((f) => f.runId));
  check(!!pid && after.length > 0, `03: state frames for pipeline ${pid} after the pause`);
  check(resumedRunIds.size === 1 && !resumedRunIds.has(paused.runId), '03: frames after resume carry a different runId, same pipeline id');
  check(b.some((f) => f.t > paused.t && f.type === 'done' && f.status === 'done' && resumedRunIds.has(f.runId)), '03: the resumed run ends done');
}

// 5. stop
check((streams['04-run-stop.ndjson'] || []).some((f) => f.type === 'done' && f.status === 'stopped'), '04: run C ends with status stopped');

// 6. restart: a new bootId in the hello
const r = streams['05-restart-hello.ndjson'] || [];
const hellos = r.filter((f) => f.type === 'hello');
check(hellos.length >= 1 && typeof hellos[0].bootId === 'string', '05: a hello frame after the restart');
check(r.some((f) => f.type === 'done' && f.status === 'paused' && f.reason === 'drain'), '05: the live run was drained (paused, reason drain) by worca ui stop');

// 7. refusals: 403 for the foreign Origin
const errors = json('06-errors.json');
check(errors.foreignOrigin?.status === 403, '06: foreign Origin → 403');
check(errors.loopbackOriginOtherPort?.status === 403, '06: loopback Origin on another port → 403');
check(errors.badPrOpen?.status === 400, '06: pr.open maybe → 400');

// 8. CLI
const cli = json('08-cli-runs.json');
check(cli.one?.status === 0 && cli.one?.json?.id, '08: worca runs <id> --json answers with the run');
check(cli.byTag?.status === 0 && Array.isArray(cli.byTag?.json), '08: worca runs --tag … --json answers with an array');

// 9. push
const push = json('10-push.json');
check(push.E?.push?.status === 200 && push.E?.originMoved === true, '10: /api/push after a same-branch run moves origin');
check(push.pushNonSameAsSource?.status === 409, '10: /api/push for a feature-branch run → 409');

// 10. no machine paths or tokens leaked into the fixtures
const all = fs.readdirSync(FIX).map((n) => read(n)).join('\n');
check(!/x-worca-ui-token"\s*:\s*"[0-9a-f]{64}"/.test(all) && !/"token"\s*:\s*"[0-9a-f]{64}"/.test(all), 'no ui token in fixtures');
check(!/[A-Za-z]:\\\\Users\\\\/.test(all) && !/[A-Za-z]:\/Users\//.test(all), 'no user home paths in fixtures');

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
