/** The bridge's PR half: opening, requested changes on the same PR, merging, closing. See also service.test.ts. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeWorca, type FakeWorca } from '../fake-worca/server';
import { me } from './bench';
import { type Bridge, type BridgeOptions, createBridge, createFakePulls, type FakePulls, opensPr } from './harness';

let fake: FakeWorca;
let gh: FakePulls;
let b: Bridge;
let cleanup: (() => void)[] = [];
const until = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 10 });
/** Long enough for anything wrongly started to show up. */
const settle = () => new Promise((r) => setTimeout(r, 120));
const open = (options: BridgeOptions = {}): Bridge => {
  const bridge = createBridge(fake, gh, options);
  cleanup.push(() => bridge.close());
  return bridge;
};
const starts = () => fake.count('POST', '/api/run');

beforeEach(async () => {
  fake = createFakeWorca();
  gh = createFakePulls();
  await fake.start();
});
afterEach(async () => {
  for (const c of cleanup.reverse()) c();
  cleanup = [];
  await fake.stop({ crash: true });
});

// Octokit spaces out writes (a merge, a GraphQL mutation) by seconds, as GitHub asks.
describe('pull requests', { timeout: 20_000 }, () => {
  /** A ticket in In review with the PR worca opened. */
  const inReview = async (draft = false) => {
    opensPr(fake, gh, draft);
    fake.autoplay = 'done';
    const t = b.readyTicket('x');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('in_review'));
    // The full readiness, which arrives a moment after the ticket has moved.
    await until(() => expect(b.tickets.get(t.id, me).pr?.reasons).toEqual(draft ? ['DRAFT'] : []));
    return t;
  };
  const merge = (t: { id: string }, sha: string, markReady = false) => {
    const { version } = b.tickets.get(t.id, me).ticket;
    return b.agents.merge({ id: t.id, expectedVersion: version, method: 'squash', sha, markReady }, me);
  };

  it('no PR: Needs human with the reason; Retry finds the PR opened by hand, without a second run', async () => {
    b = open();
    fake.autoplay = 'done';
    fake.prOutcome = () => ({ status: 'failed', final: true, reason: 'gh is not signed in' });
    const t = b.readyTicket('x');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('needs_human'));
    expect(b.run(t)).toMatchObject({ state: 'done', problem: 'PR_NOT_OPENED', errorText: 'gh is not signed in' });
    gh.open(fake.lastRun().feature);
    b.act(t, 'retry');
    await until(() => expect(b.status(t)).toBe('in_review'));
    expect(starts()).toBe(1);
  });

  it('GitHub not readable: the PR worca named is enough to go to review', async () => {
    b = open();
    b.github.connected = false;
    opensPr(fake, gh);
    fake.autoplay = 'done';
    const t = b.readyTicket('x');
    await b.request(t);
    await until(() => expect(b.status(t)).toBe('in_review'));
    expect(b.tickets.get(t.id, me).pr).toMatchObject({ number: 7, canMerge: false, reasons: ['NOT_MERGEABLE_YET'] });
  });

  it('request changes: the same PR gets a new head, and both attempts are in the history', async () => {
    b = open();
    const t = await inReview();
    const branch = gh.pulls[0]?.head;
    b.act(t, 'request_changes', { feedback: 'Handle leap years' });
    await until(() => expect(b.status(t)).toBe('in_review'));
    expect(fake.lastRun().body).toMatchObject({ sourceBranch: branch, sameAsSource: true, pr: { open: 'none' } });
    expect(fake.lastRun().body.syncPolicy).toBeUndefined();
    expect(fake.lastRun().body.promptMarkdown).toContain('## Requested changes\n\nHandle leap years');
    expect(gh.pulls).toHaveLength(1);
    expect(b.agents.runs(t.id).map((r) => [r.attempt, r.kind, r.state])).toEqual([
      [2, 'changes', 'done'],
      [1, 'new', 'done'],
    ]);
    expect(b.lastEvent(t)).toMatchObject({ action: 'pr_opened', payload: { updatedPr: true, attempt: 2 } });
    await until(() =>
      expect(b.tickets.get(t.id, me).pr).toMatchObject({ headSha: 'sha2', updatedBy: { attempt: 2, kind: 'changes' } }),
    );
  });

  it('work that cannot reach the PR asks for a person and is never forced', async () => {
    b = open();
    const t = await inReview();
    fake.mergeBackMs = null;
    b.act(t, 'request_changes', { feedback: 'a' });
    await until(() => expect(b.run(t)?.problem).toBe('PR_BRANCH_MOVED'));
    expect(b.status(t)).toBe('needs_human');

    // Retry works on the branch as it is now. This time the push itself is refused.
    fake.mergeBackMs = 1;
    fake.refusePush = { status: 500, body: { error: 'git push failed: protected branch' } };
    b.act(t, 'retry');
    await until(() => expect(b.run(t)).toMatchObject({ attempt: 3, problem: 'PUSH_FAILED' }));
    await until(() => expect(b.status(t)).toBe('needs_human'));
    const runs = starts();
    fake.refusePush = null;
    b.act(t, 'retry');
    await until(() => expect(b.status(t)).toBe('in_review'));
    expect(starts()).toBe(runs);
    for (const c of fake.calls.filter((x) => x.path === '/api/push'))
      expect(Object.keys(c.body)).toEqual(['projectDir', 'id']);
  });

  it('a diverged PR branch is for a person: no retry with another policy', async () => {
    b = open();
    const t = await inReview();
    fake.refuseRun = { status: 409, body: { error: 'the branch has diverged', code: 'sync-diverged' } };
    b.act(t, 'request_changes', { feedback: 'a' });
    await until(() => expect(b.run(t)).toMatchObject({ state: 'error', problem: 'PR_BRANCH_MOVED' }));
    await settle();
    expect(b.status(t)).toBe('ready');
    expect(starts()).toBe(2);
  });

  it('Merge sends the reviewed head: newer commits make GitHub refuse', async () => {
    b = open();
    const t = await inReview();
    gh.push(gh.pulls[0] as never);
    await expect(merge(t, 'sha1')).rejects.toMatchObject({ code: 'REFUSED', details: { code: 'HEAD_CHANGED' } });
    expect(b.status(t)).toBe('in_review');
    // The panel now shows the new head, made by nobody PPM knows.
    expect(b.tickets.get(t.id, me).pr).toMatchObject({ headSha: 'sha2', updatedBy: null });
    expect((await merge(t, 'sha2')).status).toBe('done');
    expect(b.lastEvent(t)?.action).toBe('merge_pr');
    await b.agents.watchPrs();
    expect(b.actions(t).filter((a) => a === 'merge_pr' || a === 'pr_merged')).toEqual(['merge_pr']);
  });

  it('a draft is only merged when asked to mark it ready', async () => {
    b = open();
    const t = await inReview(true);
    expect(b.tickets.get(t.id, me).pr).toMatchObject({ draft: true, reasons: ['DRAFT'], canMerge: false });
    await expect(merge(t, 'sha1')).rejects.toMatchObject({ details: { code: 'NOT_MERGEABLE' } });
    expect((await merge(t, 'sha1', true)).status).toBe('done');
  });

  it('merged on GitHub at the same moment: the refusal turns into Done', async () => {
    b = open();
    const t = await inReview();
    gh.merge(gh.pulls[0] as never);
    expect((await merge(t, 'sha1')).status).toBe('done');
    expect(b.lastEvent(t)?.action).toBe('pr_merged');
  });

  it('a PR closed on GitHub moves nothing; it can be reopened, or the ticket marked done', async () => {
    b = open();
    const t = await inReview();
    Object.assign(gh.pulls[0] as object, { state: 'closed' });
    await b.agents.watchPrs();
    expect(b.status(t)).toBe('in_review');
    expect(b.tickets.get(t.id, me).pr?.state).toBe('closed');
    expect(await b.agents.reopenPr(t.id)).toMatchObject({ state: 'open', canMerge: true });
    Object.assign(gh.pulls[0] as object, { state: 'closed' });
    await b.agents.watchPrs();
    expect(b.act(t, 'mark_done').status).toBe('done');
  });

  it('changes requested on a PR that was closed meanwhile do not start a run', async () => {
    b = open();
    const t = await inReview();
    Object.assign(gh.pulls[0] as object, { state: 'closed' });
    b.act(t, 'request_changes', { feedback: 'a' });
    await until(() => expect(b.run(t)).toMatchObject({ state: 'error', problem: 'PR_NOT_OPEN' }));
    expect(starts()).toBe(1);
  });
});
