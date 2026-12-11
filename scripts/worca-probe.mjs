#!/usr/bin/env node
// scripts/worca-probe.mjs: the worca contract spike (opusPlans/PLAN-worca-contract-spike.md).
//
// Starts a throwaway worca UI server in an ISOLATED worca home, in mock mode (no tokens), drives
// runs through it the way PPM's main process will (plain Node, loopback Host, no Origin, the
// per-boot token), and records what it sees as fixtures under test/fixtures/worca/.
//
//   node scripts/worca-probe.mjs [--keep] [--try-real-engine] [--port 4399]
//
//   --keep             leave tmp/ in place afterwards (it is also kept when a step fails)
//   --try-real-engine  also POST one run WITHOUT mock, to see whether 409 engine-refused comes back
//                      when Claude Code is not signed in. If it is signed in, the run is started and
//                      stopped at once, so it can spend a few tokens. Off by default.
//
// Env:
//   WORCA_BIN   path to worca's CLI entry (…/@worca/app/src/cli/worca-cc.mjs). Default: the global
//               install (`npm root -g`), else `worca` on PATH.
//
// It never touches the real ~/.worca-cc: every worca process gets WORCA_HOME=<tmp>/probe-home, and
// the script checks at the end that ~/.worca-cc is exactly as it found it.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

const PORT = Number(opt('--port', '4399'));
const HOST = '127.0.0.1';
const KEEP = flag('--keep');
const TRY_REAL_ENGINE = flag('--try-real-engine');

const TMP = path.join(ROOT, 'tmp');
const HOME = path.join(TMP, 'probe-home');            // WORCA_HOME; worca's data lives in HOME/.worca-cc
const WORCA_DATA = path.join(HOME, '.worca-cc');
const REPO = path.join(TMP, 'probe-repo');
const ORIGIN = path.join(TMP, 'probe-origin.git');
const LOGS = path.join(TMP, 'logs');
const FIX = path.join(ROOT, 'test', 'fixtures', 'worca');
const REAL_WORCA_DATA = path.join(os.homedir(), '.worca-cc');

const WAIT_MS = 90_000;           // one run step (mock runs take seconds)
const HEALTH_TIMEOUT_MS = 60_000;
const T0 = Date.now();

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const log = (...a) => console.log(`[probe +${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const field = (f, k) => (f && f[k] !== undefined ? f[k] : f?.payload?.[k]);   // frames are flat; tolerate a payload wrapper

/** Replace machine-specific absolute paths so fixtures replay anywhere. */
const SCRUB = [
  [TMP, '<TMP>'],
  [ROOT, '<ROOT>'],
  [os.homedir(), '<HOME>'],
].flatMap(([p, tag]) => {
  const fwd = p.replace(/\\/g, '/');
  const json = JSON.stringify(p).slice(1, -1);        // backslashes escaped as in JSON text
  const variants = new Set([p, fwd, json, json.toLowerCase(), fwd.toLowerCase(), p.toLowerCase()]);
  // msys-style /c/… form that git for Windows prints
  if (/^[A-Za-z]:/.test(fwd)) variants.add(`/${fwd[0].toLowerCase()}${fwd.slice(2)}`);
  return [...variants].map((v) => [v, tag]);
}).sort((a, b) => b[0].length - a[0].length);
function scrub(text) {
  let s = String(text);
  for (const [from, to] of SCRUB) s = s.split(from).join(to);
  return s;
}
let currentToken = null;
const redact = (text) => (currentToken ? String(text).split(currentToken).join('<UI_TOKEN>') : String(text));

function writeFixture(name, data) {
  fs.mkdirSync(FIX, { recursive: true });
  const file = path.join(FIX, name);
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync(file, redact(scrub(text)));
  log(`wrote ${path.relative(ROOT, file)}`);
}

function statOrNull(p) {
  try {
    const s = fs.statSync(p);
    return { exists: true, mtimeMs: s.mtimeMs, isDir: s.isDirectory() };
  } catch {
    return { exists: false };
  }
}

function git(cwd, ...gitArgs) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', ...gitArgs], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${gitArgs.join(' ')} failed in ${cwd}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
}
const gitTry = (cwd, ...a) => { try { return git(cwd, ...a); } catch { return null; } };
const originSha = (branch) => gitTry(ORIGIN, 'rev-parse', `refs/heads/${branch}`);

// ---------------------------------------------------------------------------
// worca binary
// ---------------------------------------------------------------------------

function resolveWorca() {
  const fromEnv = process.env.WORCA_BIN;
  if (fromEnv) {
    if (/\.(m?js)$/.test(fromEnv)) return { cmd: process.execPath, pre: [fromEnv], shell: false, where: fromEnv };
    return { cmd: fromEnv, pre: [], shell: process.platform === 'win32', where: fromEnv };
  }
  // One command string: Node 24 deprecates passing args together with shell: true (DEP0190), which Windows needs for npm.cmd.
  const npmRoot = spawnSync('npm root -g', { encoding: 'utf8', shell: true }).stdout?.trim();
  if (npmRoot) {
    const entry = path.join(npmRoot, '@worca', 'app', 'src', 'cli', 'worca-cc.mjs');
    if (fs.existsSync(entry)) return { cmd: process.execPath, pre: [entry], shell: false, where: entry };
  }
  return { cmd: 'worca', pre: [], shell: process.platform === 'win32', where: 'worca (PATH)' };
}
const WORCA = resolveWorca();

/**
 * Env for every worca process: isolated home, offline mock, no self-update.
 * WORCA_HOME alone is NOT enough: worca keeps settings.json at a fixed bootstrap path under
 * HOME || USERPROFILE || os.homedir() (src/core/settings.mjs settingsFile()), whatever WORCA_HOME
 * says. So HOME and USERPROFILE point at the probe home too.
 */
const worcaEnv = () => ({
  ...process.env,
  WORCA_HOME: HOME,
  HOME,
  USERPROFILE: HOME,
  WORCA_MOCK: '1',
  WORCA_UPDATE_DRY_RUN: '1',
  PORT: String(PORT),
  NO_COLOR: '1',
  FORCE_COLOR: '0',
});

function worcaSync(cliArgs, { timeout = 60_000 } = {}) {
  const r = spawnSync(WORCA.cmd, [...WORCA.pre, ...cliArgs], { env: worcaEnv(), encoding: 'utf8', shell: WORCA.shell, timeout, cwd: TMP });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message) : null };
}

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------

let server = null;          // { child, exited: Promise<code> }
let serverStarts = 0;

async function startServer() {
  serverStarts += 1;
  fs.mkdirSync(LOGS, { recursive: true });
  const out = fs.openSync(path.join(LOGS, `server-${serverStarts}.log`), 'w');
  const child = spawn(WORCA.cmd, [...WORCA.pre, 'ui', 'start', '--port', String(PORT)], {
    env: worcaEnv(), stdio: ['ignore', out, out], shell: WORCA.shell, cwd: TMP, windowsHide: true,
  });
  const exited = new Promise((res) => child.on('exit', (code) => res(code)));
  server = { child, exited };
  log(`started worca ui (pid ${child.pid}) on port ${PORT}`);

  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  let health = null;
  while (Date.now() < deadline) {
    const r = await request('GET', '/api/health', undefined, { token: false }).catch(() => null);
    if (r && r.status === 200 && r.body?.name === '@worca/app') { health = r; break; }
    if (child.exitCode !== null) throw new Error(`worca ui exited early (code ${child.exitCode}); see ${LOGS}`);
    await sleep(300);
  }
  if (!health) throw new Error(`GET /api/health never answered @worca/app within ${HEALTH_TIMEOUT_MS / 1000}s`);

  // ui.json is written once the server listens; give it a moment.
  let inst = null;
  for (let i = 0; i < 40 && !inst; i++) {
    try { inst = JSON.parse(fs.readFileSync(path.join(WORCA_DATA, 'ui.json'), 'utf8')); } catch { await sleep(150); }
  }
  if (!inst) throw new Error(`no ui.json in ${WORCA_DATA}`);
  currentToken = inst.token;
  return { health, inst };
}

async function stopServer() {
  if (!server) return null;
  // Async, so WS frames sent during the drain keep arriving while `worca ui stop` runs.
  const r = await new Promise((resolve) => {
    const c = spawn(WORCA.cmd, [...WORCA.pre, 'ui', 'stop', '--port', String(PORT)], { env: worcaEnv(), shell: WORCA.shell, cwd: TMP, windowsHide: true });
    let stdout = '', stderr = '';
    c.stdout.on('data', (d) => { stdout += d; });
    c.stderr.on('data', (d) => { stderr += d; });
    const t = setTimeout(() => c.kill(), 60_000);
    c.on('exit', (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
  });
  const code = await Promise.race([server.exited, sleep(30_000).then(() => 'timeout')]);
  if (code === 'timeout') { try { server.child.kill(); } catch { /* gone */ } }
  server = null;
  return { cli: { status: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim() }, exitCode: code };
}

// ---------------------------------------------------------------------------
// HTTP: from Node, loopback Host, no Origin, the per-boot token (as PPM's main process will)
// ---------------------------------------------------------------------------

function request(method, urlPath, body, { token = true, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = { Host: `${HOST}:${PORT}`, Accept: 'application/json', ...headers };
    if (token && currentToken) h['x-worca-ui-token'] = currentToken;
    if (data) { h['Content-Type'] = 'application/json'; h['Content-Length'] = data.length; }
    const req = http.request({ host: HOST, port: PORT, method, path: urlPath, headers: h, timeout: 30_000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = text;
        try { parsed = text ? JSON.parse(text) : null; } catch { /* keep text */ }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`timeout: ${method} ${urlPath}`)));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const api = (method, urlPath, body, o) => request(method, urlPath, body, o);

// ---------------------------------------------------------------------------
// WebSocket recorder
// ---------------------------------------------------------------------------

const frames = [];               // every frame of the current connection: { t, at, frame }
let ws = null;
let segment = null;             // { name, t0, from }
const listeners = new Set();

function connectWs() {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(`ws://${HOST}:${PORT}/ws`, { headers: { 'x-worca-ui-token': currentToken } });
    let hello = null;
    sock.on('message', (data) => {
      let frame;
      try { frame = JSON.parse(String(data)); } catch { frame = { type: '<unparsed>', raw: String(data) }; }
      const rec = { at: Date.now(), frame };
      frames.push(rec);
      for (const fn of listeners) fn(rec, frames.length - 1);
      if (!hello && frame.type === 'hello') { hello = frame; resolve({ sock, hello }); }
    });
    sock.on('unexpected-response', (_req, res) => reject(new Error(`WS upgrade refused: HTTP ${res.statusCode}`)));
    sock.on('error', (err) => { if (!hello) reject(err); });
    setTimeout(() => { if (!hello) reject(new Error('no hello frame within 15s')); }, 15_000);
  }).then(({ sock, hello }) => { ws = sock; return hello; });
}
function closeWs() { try { ws?.close(); } catch { /* gone */ } ws = null; }

function beginSegment(name) { segment = { name, t0: Date.now(), from: frames.length }; }
function endSegment() {
  const seg = segment;
  segment = null;
  const lines = frames.slice(seg.from).map((r) => JSON.stringify({ t: r.at - seg.t0, ...r.frame }));
  writeFixture(seg.name, lines.join('\n') + (lines.length ? '\n' : ''));
  return seg;
}

/** Resolve with the first frame (at index >= from) that matches. */
function waitFrame(pred, { from = 0, timeout = WAIT_MS, what = 'frame' } = {}) {
  for (let i = from; i < frames.length; i++) if (pred(frames[i].frame)) return Promise.resolve({ frame: frames[i].frame, index: i });
  return new Promise((resolve, reject) => {
    const fn = (rec, index) => {
      if (index >= from && pred(rec.frame)) { listeners.delete(fn); clearTimeout(timer); resolve({ frame: rec.frame, index }); }
    };
    const timer = setTimeout(() => { listeners.delete(fn); reject(new Error(`timed out waiting for ${what}`)); }, timeout);
    listeners.add(fn);
  });
}

// ---------------------------------------------------------------------------
// Run helpers
// ---------------------------------------------------------------------------

const facts = {};               // observed values → 00-summary.json, read by docs/worca-contract.md
const problems = [];            // steps that failed outright (exit 1)
const questionsSeen = [];       // every question frame, to document shapes

function runBody(extra = {}) {
  return {
    projectDir: REPO,
    prompt: 'demo task',
    workflowId: 'wf_default',
    humanInLoop: true,
    mock: true,
    tags: ['ppm-ticket:TST-1'],
    pr: { open: 'none' },
    ...extra,
  };
}

async function startRun(body) {
  const from = frames.length;
  const r = await api('POST', '/api/run', body);
  if (r.status !== 200 || !r.body?.runId) throw new Error(`POST /api/run → ${r.status} ${JSON.stringify(r.body)}`);
  return { runId: r.body.runId, response: r, from };
}

async function pipelineIdOf(runId, from) {
  const { frame } = await waitFrame((f) => f.runId === runId && f.type === 'state' && typeof field(f, 'id') === 'string' && field(f, 'id'),
    { from, what: `state frame with pipeline id for ${runId}` });
  return field(frame, 'id');
}

/** Mirrors worca's autoAnswerPayload (src/core/run-harness.mjs): the answer `--yes` would give. */
function autoChoice(q) {
  const opts = (Array.isArray(q?.options) ? q.options : []).map((o) => (typeof o === 'string' ? o : o?.id ?? o?.value ?? o?.label)).filter((o) => typeof o === 'string' && o.trim());
  if (typeof q?.recommended === 'string' && opts.includes(q.recommended)) return q.recommended;
  return opts[0] || 'auto';
}
function answerFor(q) {
  switch (field(q, 'kind')) {
    case 'clarify': case 'questions': return { answers: (field(q, 'questions') || []).map((x) => ({ id: x.id, choice: autoChoice(x) })) };
    case 'workflow': return { decision: 'accept', name: field(q, 'workflow')?.name, nodes: {} };
    case 'form': return { form: field(q, 'form'), version: field(q, 'version'), values: field(q, 'autoValues') || {} };
    case 'recovery': return { decision: 'pause' };
    default: return { decision: 'continue' };
  }
}

async function answerQuestion(runId, q) {
  const id = field(q, 'id');
  const kind = field(q, 'kind');
  let call;
  if (kind === 'plan') {
    call = { path: `/api/runs/${runId}/answer`, body: { id, decision: 'approve' } };
  } else {
    call = { path: '/api/answer', body: { runId, id, payload: answerFor(q) } };
  }
  const r = await api('POST', call.path, call.body);
  questionsSeen.push({ runId, kind, question: q, answer: call, response: r });
  log(`answered ${kind} question ${id} → ${r.status}`);
  return r;
}

/**
 * Follow a run until its `done` (or `error`) frame. Questions are answered unless `answer` is false,
 * in which case the first question is returned instead.
 */
async function follow(runId, from, { answer = true, timeout = WAIT_MS } = {}) {
  let cursor = from;
  const answered = new Set();
  for (;;) {
    const { frame, index } = await waitFrame((f) => f.runId === runId && (f.type === 'done' || f.type === 'error' || f.type === 'question'),
      { from: cursor, timeout, what: `done/question for ${runId}` });
    cursor = index + 1;
    if (frame.type === 'question') {
      const qid = field(frame, 'id');
      if (!answer) return { question: frame, index };
      if (answered.has(qid)) continue;
      answered.add(qid);
      await answerQuestion(runId, frame);
      continue;
    }
    return { done: frame, status: field(frame, 'status') ?? (frame.type === 'error' ? 'error' : null), index };
  }
}

async function step(name, fn) {
  log(`── ${name}`);
  try {
    return await fn();
  } catch (err) {
    log(`!! ${name} failed: ${err.message}`);
    problems.push({ step: name, error: err.message });
    if (segment) endSegment();
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

function prepareWorkspace() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true });
  fs.mkdirSync(LOGS, { recursive: true });
  git(TMP, 'init', '--bare', '--initial-branch=main', ORIGIN);
  fs.mkdirSync(REPO, { recursive: true });
  git(REPO, 'init', '--initial-branch=main');
  git(REPO, 'config', 'user.name', 'PPM Probe');
  git(REPO, 'config', 'user.email', 'probe@example.invalid');
  git(REPO, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(REPO, 'README.md'), '# probe-repo\n\nThrowaway repo for the worca contract probe.\n');
  git(REPO, 'add', '.');
  git(REPO, 'commit', '-m', 'initial commit');
  git(REPO, 'remote', 'add', 'origin', ORIGIN);
  git(REPO, 'push', '-u', 'origin', 'main');
  log(`throwaway repo at ${REPO}, origin ${ORIGIN}`);
}

async function main() {
  log(`worca: ${WORCA.where}`);
  const realBefore = statOrNull(REAL_WORCA_DATA);
  facts.realWorcaHomeBefore = realBefore;

  // 1–2. isolated home + throwaway repo
  prepareWorkspace();
  const ver = worcaSync(['--version']);
  facts.cliVersion = (ver.stdout || ver.stderr || ver.error || '').trim();
  log(`worca --version: ${facts.cliVersion}`);

  // 3. server + health + ui.json
  const boot1 = await startServer();
  facts.health = boot1.health.body;
  facts.uiJson = { keys: Object.keys(boot1.inst).sort(), port: boot1.inst.port, host: boot1.inst.host, version: boot1.inst.version,
    portMatches: boot1.inst.port === PORT, path: path.join(WORCA_DATA, 'ui.json'),
    modeOctal: (fs.statSync(path.join(WORCA_DATA, 'ui.json')).mode & 0o777).toString(8) };
  writeFixture('01-health.json', {
    request: { method: 'GET', path: '/api/health', token: false },
    response: boot1.health,
    uiJson: { ...boot1.inst, token: '<UI_TOKEN>' },
    uiJsonMode: facts.uiJson.modeOctal,
    healthWithoutToken: true,
  });

  // 4. WS
  const hello1 = await connectWs();
  facts.hello1 = { bootId: hello1.bootId, keys: Object.keys(hello1).sort(), runs: hello1.runs?.length ?? null, serverMock: hello1.serverMock };

  // 5. register the project
  await step('register project', async () => {
    const r = await api('POST', '/api/projects', { name: 'probe-repo', path: REPO });
    facts.projectRegister = { status: r.status, project: r.body?.project ?? null };
    if (r.status !== 200) throw new Error(`POST /api/projects → ${r.status} ${JSON.stringify(r.body)}`);
  });

  // 6. Run A: clarify → done
  const A = await step('run A (clarify → done)', async () => {
    beginSegment('02-run-clarify-done.ndjson');
    const { runId, response, from } = await startRun(runBody({ title: '[TST-1] demo' }));
    facts.runResponse = response.body;
    const pipelineId = await pipelineIdOf(runId, from);
    const end = await follow(runId, from);
    endSegment();
    facts.runA = { runId, pipelineId, status: end.status, questions: questionsSeen.filter((q) => q.runId === runId).map((q) => q.kind) };
    log(`run A ${pipelineId} ended ${end.status}`);
    return { runId, pipelineId };
  });

  // 7. Run B: pause → resume
  await step('run B (pause → resume)', async () => {
    beginSegment('03-run-pause-resume.ndjson');
    let { runId, from } = await startRun(runBody({ title: '[TST-2] pause me', tags: ['ppm-ticket:TST-2'] }));
    const pipelineId = await pipelineIdOf(runId, from);
    await waitFrame((f) => f.runId === runId && f.type === 'exec', { from, what: 'first exec frame' });
    let pause = await api('POST', '/api/pause', { runId });
    const attempts = [{ when: 'after first exec', response: pause }];
    let pausedAt = 'exec';
    if (pause.status !== 200) {
      // Lost the race (mock runs are quick): pause a fresh run while it waits on its clarify question.
      log(`pause after exec → ${pause.status} ${JSON.stringify(pause.body)}; retrying at a clarify question`);
      await follow(runId, from).catch(() => null);
      ({ runId, from } = await startRun(runBody({ title: '[TST-2] pause me at question', tags: ['ppm-ticket:TST-2'] })));
      const pid2 = await pipelineIdOf(runId, from);
      const q = await follow(runId, from, { answer: false });
      if (!q.question) throw new Error('run B retry finished without a question to pause at');
      pause = await api('POST', '/api/pause', { runId });
      attempts.push({ when: 'waiting on question', response: pause });
      pausedAt = 'question';
      facts.runBRetryPipelineId = pid2;
    }
    const pid = facts.runBRetryPipelineId || pipelineId;
    const paused = await follow(runId, from, { answer: pausedAt !== 'question' });
    const resume = await api('POST', '/api/resume', { pipelineId: pid });
    const newRunId = resume.body?.runId ?? resume.body?.id ?? null;
    if (!newRunId) throw new Error(`POST /api/resume → ${resume.status} ${JSON.stringify(resume.body)}`);
    const afterFrom = frames.findIndex((r, i) => i >= from && r.frame.runId === newRunId);
    const end = await follow(newRunId, afterFrom >= 0 ? afterFrom : from);
    endSegment();
    const resumedStates = frames.filter((r) => r.frame.runId === newRunId && r.frame.type === 'state' && field(r.frame, 'id'));
    facts.runB = {
      pipelineId: pid, firstRunId: runId, resumedRunId: newRunId, pausedAt, pauseAttempts: attempts,
      pausedStatus: paused.status, pausedReason: field(paused.done, 'reason') ?? null, resumeResponse: resume,
      runIdChanged: newRunId !== runId, samePipelineAfterResume: resumedStates.every((r) => field(r.frame, 'id') === pid),
      finalStatus: end.status,
    };
    log(`run B paused (${paused.status}) at ${pausedAt}, resumed as ${newRunId}, ended ${end.status}`);
  });

  // 8. Run C: stop
  await step('run C (stop)', async () => {
    beginSegment('04-run-stop.ndjson');
    const { runId, from } = await startRun(runBody({ title: '[TST-3] stop me', tags: ['ppm-ticket:TST-3'] }));
    const pipelineId = await pipelineIdOf(runId, from);
    const stop = await api('POST', '/api/stop', { runId });
    const end = await follow(runId, from, { answer: false }).then((r) => (r.question ? follow(runId, r.index + 1, { answer: false }) : r));
    endSegment();
    facts.runC = { runId, pipelineId, stopResponse: stop, finalStatus: end.status ?? null };
    log(`run C stop → ${stop.status}, ended ${end.status}`);
  });

  // 9. Restart. Three runs cross it:
  //    D  — paused by a person: must stay paused and be resumed by hand (new runId, same pipeline);
  //    D2 — live, waiting on its clarify question: `worca ui stop` drains it (pauseReason 'drain') and
  //         the next boot resumes it by itself (WORCA_AUTO_RESUME defaults to 'drain');
  //    D3 — paused by a person: stopped for good by pipelineId while it is not live.
  await step('restart (D paused, D2 waiting on a question, D3 paused then stopped)', async () => {
    const pauseEarly = async (title, tag) => {
      const r = await startRun(runBody({ title, tags: [tag] }));
      const pid = await pipelineIdOf(r.runId, r.from);
      await waitFrame((f) => f.runId === r.runId && (f.type === 'exec' || f.type === 'question'), { from: r.from, what: `${title} exec/question` });
      const pause = await api('POST', '/api/pause', { runId: r.runId });
      const end = await follow(r.runId, r.from, { answer: false }).then((x) => (x.question ? follow(r.runId, x.index + 1, { answer: false }) : x));
      return { runId: r.runId, pipelineId: pid, pause, statusBeforeRestart: end.status, reason: field(end.done, 'reason') ?? null };
    };
    const D = await pauseEarly('[TST-4] paused across restart', 'ppm-ticket:TST-4');
    const D3 = await pauseEarly('[TST-6] paused, then stopped by pipeline id', 'ppm-ticket:TST-6');

    const d2 = await startRun(runBody({ title: '[TST-5] waiting on question across restart', tags: ['ppm-ticket:TST-5'] }));
    const d2Pid = await pipelineIdOf(d2.runId, d2.from);
    const d2q = await follow(d2.runId, d2.from, { answer: false });
    const D2 = { runIdBefore: d2.runId, pipelineId: d2Pid,
      waitingQuestion: d2q.question ? { id: field(d2q.question, 'id'), kind: field(d2q.question, 'kind') } : null };

    // Stop the server. Watch what the drain does to the live run D2 before the socket goes.
    beginSegment('05-restart-hello.ndjson');
    const stopFrom = frames.length;
    const stopPromise = stopServer();
    const d2Drained = await waitFrame((f) => f.runId === d2.runId && f.type === 'done', { from: stopFrom, timeout: 30_000, what: 'D2 drain' })
      .then(({ frame }) => ({ status: field(frame, 'status'), reason: field(frame, 'reason') ?? null })).catch(() => null);
    const stop = await stopPromise;
    closeWs();
    const uiJsonGoneAfterStop = !fs.existsSync(path.join(WORCA_DATA, 'ui.json'));

    // While the server is down: the CLI reads the DB directly ("no server needed").
    const cliRow = (pid) => {
      const r = worcaSync(['runs', pid, '--json']);
      let j = null;
      try { j = JSON.parse(r.stdout); } catch { /* not json */ }
      const row = j && (j.run || j.pipeline || j);
      return { exit: r.status, parses: !!j, status: row?.status ?? null, pauseReason: row?.pauseReason ?? row?.pause_reason ?? row?.resumePoint?.pauseReason ?? null };
    };
    const whileDown = { D: cliRow(D.pipelineId), D2: cliRow(d2Pid), D3: cliRow(D3.pipelineId) };

    const boot2 = await startServer();
    const hello2 = await connectWs();
    const helloFrom = frames.length - 1;
    const inHello = (pid) => {
      const r = hello2.runs?.find((x) => x.pipelineId === pid);
      return r ? { runId: r.runId, status: r.status, pauseReason: r.pauseReason, pendingQuestion: r.pendingQuestion ? { id: r.pendingQuestion.id, kind: r.pendingQuestion.kind } : null } : null;
    };

    // D2: the boot resumes it. Its new runId shows up on a state frame carrying its pipeline id.
    const d2Auto = await waitFrame((f) => f.type === 'state' && field(f, 'id') === d2Pid && f.runId && f.runId !== d2.runId,
      { from: helloFrom, timeout: 45_000, what: 'D2 auto-resume' }).then(({ frame, index }) => ({ runId: frame.runId, index })).catch(() => null);
    D2.autoResumed = !!d2Auto;
    D2.runIdAfterBoot = d2Auto?.runId ?? null;
    if (d2Auto) {
      const q = await follow(d2Auto.runId, d2Auto.index, { answer: false });
      D2.questionAskedAgain = q.question ? { id: field(q.question, 'id'), kind: field(q.question, 'kind') } : null;
      if (q.question) {
        D2.staleRunIdAnswer = await api('POST', '/api/answer', { runId: d2.runId, id: field(q.question, 'id'), payload: answerFor(q.question) });
        D2.newRunIdAnswer = await answerQuestion(d2Auto.runId, q.question);
        D2.finalStatus = (await follow(d2Auto.runId, q.index + 1)).status;
      } else {
        D2.finalStatus = q.status;
      }
    }

    // D: still paused, by hand.
    D.staleRunIdPause = await api('POST', '/api/pause', { runId: D.runId });
    D.resumeResponse = await api('POST', '/api/resume', { pipelineId: D.pipelineId });
    D.runIdAfterResume = D.resumeResponse.body?.runId ?? null;
    if (D.runIdAfterResume) D.finalStatus = (await follow(D.runIdAfterResume, helloFrom)).status;

    // D3: stop a paused, not-live run by pipeline id.
    D3.stopByPipelineId = await api('POST', '/api/stop', { pipelineId: D3.pipelineId });
    await sleep(500);
    D3.statusAfterStop = cliRow(D3.pipelineId).status;
    endSegment();

    facts.restart = {
      bootId1: facts.hello1.bootId, bootId2: hello2.bootId, bootIdChanged: hello2.bootId !== facts.hello1.bootId,
      serverStop: stop, uiJsonGoneAfterStop, newTokenAfterRestart: boot2.inst.token !== boot1.inst.token,
      helloRuns: hello2.runs?.length ?? null,
      inHello: { D: inHello(D.pipelineId), D2: inHello(d2Pid), D3: inHello(D3.pipelineId) },
      whileServerDown: whileDown, d2Drained, D, D2, D3,
    };
    log(`restart: bootId changed=${facts.restart.bootIdChanged}; hello runs=${facts.restart.helloRuns}; D2 drained=${JSON.stringify(d2Drained)} auto-resumed=${D2.autoResumed}`);
  });

  // 10. Refusals
  await step('refusals', async () => {
    const out = {};
    const base = runBody({ title: '[TST-9] should be refused', tags: ['ppm-ticket:TST-9'] });
    out.bothProjectDirAndNoProject = await api('POST', '/api/run', { ...base, noProject: true });
    out.badPrOpen = await api('POST', '/api/run', { ...base, pr: { open: 'maybe' } });
    out.foreignOrigin = await api('POST', '/api/run', base, { headers: { Origin: 'http://evil.example' } });
    out.loopbackOriginOtherPort = await api('POST', '/api/run', base, { headers: { Origin: 'http://localhost:5173' } });
    out.sameOrigin = await api('GET', '/api/health', undefined, { headers: { Origin: `http://${HOST}:${PORT}` } });
    out.foreignHost = await api('GET', '/api/history', undefined, { headers: { Host: 'evil.example' } });
    out.noTokenRead = await api('GET', '/api/history', undefined, { token: false });
    out.wsForeignOrigin = await new Promise((resolve) => {
      const s = new WebSocket(`ws://${HOST}:${PORT}/ws`, { headers: { 'x-worca-ui-token': currentToken }, origin: 'http://evil.example' });
      s.on('unexpected-response', (_q, res) => { resolve({ status: res.statusCode }); s.terminate(); });
      s.on('open', () => { resolve({ status: 101, note: 'upgraded' }); s.close(); });
      s.on('error', (e) => resolve({ error: e.message }));
    });
    out.badTag = await api('POST', '/api/run', { ...base, tags: ['Bad Key!:x'] });
    out.unknownRunIdAnswer = await api('POST', '/api/answer', { runId: '00000000-0000-0000-0000-000000000000', id: 'q1', payload: {} });
    out.unknownRunIdPause = await api('POST', '/api/pause', { runId: '00000000-0000-0000-0000-000000000000' });

    // A missing projectDir: inside this repo (tmp/ is in the ppm checkout) and outside any repo.
    const nested = path.join(TMP, 'probe-missing-nested');
    out.missingProjectDirNested = await api('POST', '/api/run', { ...base, projectDir: nested });
    out.missingProjectDirNested.folderCreated = fs.existsSync(nested);
    const outside = path.join(os.tmpdir(), `ppm-probe-missing-${process.pid}`);
    fs.rmSync(outside, { recursive: true, force: true });
    const before = frames.length;
    out.missingProjectDirOutsideRepo = await api('POST', '/api/run', { ...base, projectDir: outside });
    out.missingProjectDirOutsideRepo.folderCreated = fs.existsSync(outside);
    const strayRun = out.missingProjectDirOutsideRepo.body?.runId;
    if (strayRun) {
      await api('POST', '/api/stop', { runId: strayRun });
      await follow(strayRun, before, { answer: false, timeout: 30_000 }).catch(() => null);
    }
    await sleep(500);
    fs.rmSync(outside, { recursive: true, force: true });

    if (TRY_REAL_ENGINE) {
      const { mock: _m, ...real } = base;
      const r = await api('POST', '/api/run', { ...real, title: '[TST-9] real engine check' });
      out.realEngine = r;
      if (r.status === 200 && r.body?.runId) out.realEngine.stop = await api('POST', '/api/stop', { runId: r.body.runId });
    } else {
      out.realEngine = { skipped: 'pass --try-real-engine to check engine-refused (may spend tokens when Claude Code is signed in)' };
    }
    writeFixture('06-errors.json', out);
    facts.refusals = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v && v.status !== undefined ? { status: v.status, code: v.body?.code ?? null } : v]));
  });

  // 11. History reads
  let projectKey = null;
  await step('history reads', async () => {
    if (!A) throw new Error('run A did not finish, nothing to read');
    const list = await api('GET', '/api/history');
    const row = (list.body?.pipelines || []).find((p) => p.id === A.pipelineId) || null;
    projectKey = row?.key ?? row?.projectKey ?? facts.projectRegister?.project?.key ?? null;
    const detail = projectKey ? await api('GET', `/api/history/${projectKey}/${A.pipelineId}`) : { status: null, body: 'no project key found' };
    const prAuto = await api('GET', `/api/pipelines/${A.pipelineId}/pr-auto`);
    writeFixture('07-history.json', { list, rowForRunA: row, projectKey, detail, prAuto });
    const state = detail.body?.state || {};
    facts.history = {
      projectKey, rowKeys: row ? Object.keys(row).sort() : null, detailKeys: detail.body && typeof detail.body === 'object' ? Object.keys(detail.body).sort() : null,
      stateKeys: Object.keys(state).sort(), branch: state.branch ?? null, featureBranch: state.branch?.feature ?? row?.featureBranch ?? row?.branch ?? null,
      prFields: Object.fromEntries(Object.entries(row || {}).filter(([k]) => /pr/i.test(k))),
      costFields: Object.fromEntries(Object.entries(row || {}).filter(([k]) => /cost|usd|token/i.test(k))),
      prAuto: prAuto.body,
    };
  });

  // 13. Runs E/F/G: continue on run A's branch (sameAsSource), i.e. "request changes" on a PR
  await step('runs E/F/G (same branch + push)', async () => {
    const feature = facts.history?.featureBranch;
    if (!feature || typeof feature !== 'string') throw new Error(`no feature branch for run A (history: ${JSON.stringify(facts.history?.branch)})`);
    const local = gitTry(REPO, 'rev-parse', '--verify', `refs/heads/${feature}`);
    if (!local) throw new Error(`run A's feature branch ${feature} is not in ${REPO}`);
    git(REPO, 'push', 'origin', `${feature}:${feature}`);
    const out = { featureBranch: feature, E: {}, F: {} };

    beginSegment('09-same-branch.ndjson');
    const base = runBody({ prompt: 'apply review feedback', sourceBranch: feature, sameAsSource: true, syncBeforeStart: true });

    /** Wait until the run's teardown has merged its work back (it lands ~2 s AFTER the done frame). */
    const settled = async (pipelineId) => {
      for (let i = 0; i < 60; i++) {
        const det = await api('GET', `/api/history/${projectKey}/${pipelineId}`);
        const br = det.body?.state?.branch;
        if (br && (br.mergeBack || br.worktreeRemoved || br.branchKept)) return br;
        await sleep(500);
      }
      return null;
    };
    /** One same-branch run, start to merge-back, then /api/push. `extra` is merged into the body. */
    const sameBranchRun = async (label, extra = {}) => {
      const r = { originBefore: originSha(feature), localBefore: gitTry(REPO, 'rev-parse', feature) };
      const from = frames.length;
      r.start = await api('POST', '/api/run', { ...base, title: `[TST-1] ${label}`, ...extra });
      const runId = r.start.body?.runId;
      if (!runId) return r;
      r.runId = runId;
      r.pipelineId = await pipelineIdOf(runId, from);
      const end = await follow(runId, from);
      r.status = end.status;
      r.doneAtT = end.done ? frames[end.index].at - segment.t0 : null;
      const br = await settled(r.pipelineId);
      const mergeLog = frames.slice(from).find((x) => x.frame.runId === runId && x.frame.type === 'log' && /merged back/i.test(x.frame.text || ''));
      r.mergeBackLogAtT = mergeLog ? mergeLog.at - segment.t0 : null;
      r.sync = br?.sync ? { result: br.sync.result, reason: br.sync.reason ?? null, ahead: br.sync.ahead, behind: br.sync.behind, policy: br.sync.policy, policySource: br.sync.policySource } : null;
      r.branch = br ? { source: br.source, feature: br.feature, sameAsSource: br.sameAsSource, mergeBack: br.mergeBack ?? null, worktreeRemoved: br.worktreeRemoved ?? null, branchKept: br.branchKept ?? null } : null;
      r.localAfter = gitTry(REPO, 'rev-parse', feature);
      r.push = await api('POST', '/api/push', { projectDir: REPO, id: r.pipelineId });
      r.originAfter = originSha(feature);
      r.originMoved = r.originAfter !== r.originBefore;
      return r;
    };
    const other = path.join(TMP, 'probe-other-clone');
    git(TMP, 'clone', '--branch', feature, ORIGIN, other);
    git(other, 'config', 'user.name', 'Someone Else');
    git(other, 'config', 'user.email', 'other@example.invalid');
    const otherCommit = (name) => {
      git(other, 'pull', '--ff-only', 'origin', feature);
      fs.writeFileSync(path.join(other, `${name}.md`), `${name}: pushed to the PR branch by someone else.\n`);
      git(other, 'add', '.');
      git(other, 'commit', '-m', `${name} from another clone`);
      git(other, 'push', 'origin', feature);
      return git(other, 'rev-parse', 'HEAD');
    };

    // E: request changes on the PR branch → merge back → push.
    out.E = await sameBranchRun('apply review feedback');

    // F: someone pushed to the PR branch first. syncBeforeStart should fast-forward the local branch.
    out.F = { otherCommit: otherCommit('F-review') };
    Object.assign(out.F, await sameBranchRun('apply review feedback after a remote push'));
    out.F.localHasOtherCommit = gitTry(REPO, 'merge-base', '--is-ancestor', out.F.otherCommit, feature) !== null;
    out.F.originHasOtherCommit = gitTry(ORIGIN, 'merge-base', '--is-ancestor', out.F.otherCommit, feature) !== null;

    // G: the branch really diverged (an unpushed local commit + a remote push).
    const wt = path.join(TMP, 'probe-local-wt');
    git(REPO, 'worktree', 'add', wt, feature);
    fs.writeFileSync(path.join(wt, 'LOCAL.md'), 'An unpushed local commit.\n');
    git(wt, 'add', '.');
    git(wt, 'commit', '-m', 'unpushed local commit');
    git(REPO, 'worktree', 'remove', wt);
    out.G = { otherCommit: otherCommit('G-review') };
    const g1 = await api('POST', '/api/run', { ...base, title: '[TST-1] diverged branch' });
    out.G.firstAttempt = g1;
    if (g1.body?.runId) {   // not refused after all: follow it so it does not linger
      await follow(g1.body.runId, 0).catch(() => null);
    } else {
      // The card's "origin" choice: start from origin's tip; the local branch is left untouched.
      out.G.retryWith = { syncPolicy: 'origin' };
      Object.assign(out.G, await sameBranchRun('diverged branch, start from origin', { syncPolicy: 'origin' }));
    }

    // A push for a run that is NOT on its source branch (run A): expect 409.
    out.pushNonSameAsSource = await api('POST', '/api/push', { projectDir: REPO, id: A.pipelineId });
    endSegment();
    writeFixture('10-push.json', out);
    facts.sameBranch = out;
  });

  // Stop the server, then 12. CLI reads (no server running: they read the DB directly)
  closeWs();
  const finalStop = await stopServer();
  facts.finalStop = finalStop;
  await step('CLI reads (server stopped)', async () => {
    if (!A) throw new Error('run A did not finish');
    const one = worcaSync(['runs', A.pipelineId, '--json']);
    const byTag = worcaSync(['runs', '--tag', 'ppm-ticket:TST-1', '--json']);
    const parse = (s) => { try { return JSON.parse(s); } catch { return { unparsed: s }; } };
    const data = {
      serverRunning: false,
      one: { argv: ['runs', '<pipelineId A>', '--json'], status: one.status, json: parse(one.stdout), stderr: one.stderr.trim() },
      byTag: { argv: ['runs', '--tag', 'ppm-ticket:TST-1', '--json'], status: byTag.status, json: parse(byTag.stdout), stderr: byTag.stderr.trim() },
    };
    writeFixture('08-cli-runs.json', data);
    facts.cli = { oneStatus: one.status, tagStatus: byTag.status, tagCount: Array.isArray(data.byTag.json) ? data.byTag.json.length : (data.byTag.json?.runs?.length ?? null) };
  });

  // Questions seen (for the contract doc) + summary
  facts.questionShapes = questionsSeen.map((q) => ({
    kind: q.kind,
    frameKeys: Object.keys(q.question).sort(),
    questions: (field(q.question, 'questions') || []).map((x) => ({ id: x.id, keys: Object.keys(x).sort(), options: x.options, recommended: x.recommended })),
    answerCall: q.answer,
    answerResponse: q.response,
  }));
  facts.frameTypes = [...new Set(frames.map((r) => r.frame.type))].sort();
  facts.realWorcaHomeAfter = statOrNull(REAL_WORCA_DATA);
  facts.realWorcaHomeUntouched = JSON.stringify(facts.realWorcaHomeBefore) === JSON.stringify(facts.realWorcaHomeAfter);
  facts.elapsedSeconds = Math.round((Date.now() - T0) / 1000);
  facts.problems = problems;
  writeFixture('00-summary.json', facts);
}

// ---------------------------------------------------------------------------
// Run, check, tear down
// ---------------------------------------------------------------------------

let crashed = null;
try {
  await main();
} catch (err) {
  crashed = err;
  log(`!! probe crashed: ${err.stack || err.message}`);
}

closeWs();
if (server) await stopServer().catch(() => null);

const realAfter = statOrNull(REAL_WORCA_DATA);
const untouched = JSON.stringify(facts.realWorcaHomeBefore ?? realAfter) === JSON.stringify(realAfter);
if (!untouched) log(`!! ~/.worca-cc changed during the probe (before ${JSON.stringify(facts.realWorcaHomeBefore)}, after ${JSON.stringify(realAfter)})`);

const failed = crashed || problems.length || !untouched;
if (failed || KEEP) {
  log(`kept ${TMP} (${failed ? 'a step failed' : '--keep'}); server logs in ${LOGS}`);
} else {
  fs.rmSync(TMP, { recursive: true, force: true });
  log('removed tmp/');
}
if (problems.length) log(`failed steps: ${problems.map((p) => p.step).join(', ')}`);
log(failed ? 'FAILED' : `OK in ${Math.round((Date.now() - T0) / 1000)}s`);
process.exit(failed ? 1 : 0);
