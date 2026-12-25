/**
 * The parts of worca's answers and frames PPM reads (docs/worca-contract.md, checked against test/fixtures/worca).
 * Fields PPM does not know are ignored; a required one that is missing is a ContractError, never a guess.
 */
import { z } from 'zod';

/** worca answered with something PPM does not understand: a version PPM was not built for, most likely. */
export class ContractError extends Error {
  readonly what: string;
  constructor(what: string, issues: z.core.$ZodIssue[]) {
    const first = issues[0];
    super(
      `worca's ${what} is not what PPM expects: ${first ? `${first.path.join('.') || '(root)'} ${first.message}` : ''}`,
    );
    this.name = 'ContractError';
    this.what = what;
  }
}

export function parseContract<T extends z.ZodType>(what: string, schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new ContractError(what, r.error.issues);
  return r.data;
}

const str = z.string();
const text = z.string().nullish().default(null);
const num = z.number().nullish().default(null);

export const UiJsonSchema = z.object({
  host: str,
  port: z.number().int(),
  token: str,
  version: text,
  pid: num,
});

export const HealthSchema = z.object({ name: str, version: str, pid: num });
export const WORCA_NAME = '@worca/app';

export const RunStartedSchema = z.object({ runId: str });
export const ResumedSchema = z.object({ runId: str, pipelineId: str });
export const PushedSchema = z.object({ ok: z.literal(true), remote: text, branch: text });

export const PrAutoSchema = z.object({
  /** Null when worca has no PR record for the run. */
  prAuto: z
    .object({
      open: text,
      outcome: z
        .object({ status: str, final: z.boolean().nullish().default(null), reason: text, urls: z.array(str).nullish() })
        .nullish(),
    })
    .nullable(),
});
export type PrAuto = z.infer<typeof PrAutoSchema>;

/** `GET /api/history/:key/:id`: only whether a same-branch run landed on its source branch, or why not. */
export const HistoryDetailSchema = z.object({
  state: z.object({
    branch: z
      .object({
        source: text,
        feature: text,
        /** Missing until worca has tried. `kind` and `reason` say why it did not land. */
        mergeBack: z.object({ merged: z.boolean().nullish(), kind: text, reason: text }).nullish(),
      })
      .nullish(),
  }),
});

// --- questions ----------------------------------------------------------------------------------------------------

export const QuestionSchema = z.object({
  id: str,
  kind: str,
  agent: text,
  /** Only for the kinds PPM can answer; the others have shapes of their own. */
  questions: z
    .array(
      z.object({
        id: str,
        question: str,
        options: z.array(str).nullish(),
        allowFreeText: z.boolean().nullish(),
        recommended: text,
      }),
    )
    .nullish()
    .catch(null),
});
export type WorcaQuestion = z.infer<typeof QuestionSchema>;

// --- frames (flat: { type, ...payload, runId, seq }) ------------------------------------------------------------------

export const LiveRunSchema = z.object({
  runId: str,
  pipelineId: text,
  status: text,
  tags: z.array(str).nullish(),
  pendingQuestion: QuestionSchema.nullish().catch(null),
});
export type LiveRun = z.infer<typeof LiveRunSchema>;

export const FRAMES = {
  hello: z.object({ type: z.literal('hello'), bootId: str, runs: z.array(LiveRunSchema) }),
  'run-created': z.object({ type: z.literal('run-created'), runId: str, tags: z.array(str).nullish() }),
  state: z.object({
    type: z.literal('state'),
    runId: str,
    /** The pipeline id; null in the first frames of a run. */
    id: text,
    status: str,
    totalCostUsd: num,
    totalActiveMs: num,
    branch: z.object({ feature: text }).nullish(),
  }),
  exec: z.object({ type: z.literal('exec'), runId: str, nodeId: str, status: str, agentKey: text }),
  question: QuestionSchema.extend({ type: z.literal('question'), runId: str }),
  'question-resolved': z.object({ type: z.literal('question-resolved'), runId: str, id: str, reason: text }),
  title: z.object({ type: z.literal('title'), runId: str }),
  error: z.object({ type: z.literal('error'), runId: str, message: text }),
  done: z.object({
    type: z.literal('done'),
    runId: str,
    status: str,
    reason: text,
    detail: text,
    limitResetAt: z.union([z.string(), z.number()]).nullish(),
  }),
} as const;
export type FrameType = keyof typeof FRAMES;
export type Frame = { [K in FrameType]: z.infer<(typeof FRAMES)[K]> }[FrameType];
export type FrameOf<K extends FrameType> = Extract<Frame, { type: K }>;

const isFrameType = (t: unknown): t is FrameType => typeof t === 'string' && Object.hasOwn(FRAMES, t);

/**
 * A frame PPM uses, or null for everything else (worca streams tokens, logs and its own page's events on the same
 * socket). Frames of agent generations and benches carry no runId; those are not ours either.
 */
export function parseFrame(value: unknown): Frame | null {
  if (typeof value !== 'object' || value === null) return null;
  const type = (value as { type?: unknown }).type;
  if (!isFrameType(type)) return null;
  if (type !== 'hello' && typeof (value as { runId?: unknown }).runId !== 'string') return null;
  return parseContract(`"${type}" frame`, FRAMES[type], value) as Frame;
}

// --- the CLI's run list (worca runs --tag … --json) --------------------------------------------------------------------

export const ListedRunSchema = z.object({
  id: str,
  status: str,
  startedAt: text,
  branch: text,
  pauseReason: text,
  pauseDetail: text,
  limitResetAt: z.union([z.string(), z.number()]).nullish(),
  totalCostUsd: num,
  totalActiveMs: num,
  projectKey: text,
  tags: z.array(str).nullish(),
});
export type ListedRun = z.infer<typeof ListedRunSchema>;

export const RunDetailSchema = z.object({ id: str, uiUrl: text });

/** worca gives a reset time as ISO text or epoch milliseconds. */
export const toIso = (v: string | number | null | undefined): string | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
