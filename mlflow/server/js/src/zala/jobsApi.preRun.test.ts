/**
 * Регрессии спеки `docs/specs/2026-11-10-pre-run-fixes.md` §2–§3 в слое API.
 *
 * §2: `allowSelfJudge` доезжает до тела POST /jobs как `allow_self_judge` —
 * и в одиночной постановке, и в составном прогоне; выключенный флаг поля не
 * добавляет (прежний запрет остаётся на сервисе).
 * §3: `knobs.shuffle` уходит как есть, рядом с `knobs.limit`.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

import { createGroupJobs, createJob } from './jobsApi';

const rawJob = {
  job_id: 'job-1',
  task_name: 'hle',
  status: 'pending',
  model: 'GLM',
  dataset: 'hle',
  scheduled_at: null,
  created_at: '2026-11-10T00:00:00Z',
  started_at: null,
  finished_at: null,
  attempts: 0,
  progress_done: 0,
  progress_total: null,
  error: null,
  rolled_over: false,
  experiment: 'zalabench',
  group_id: null,
  priority: 0,
  time_limit_s: null,
  model_roles: {},
  queue_ahead: 0,
  judge_kinds: [],
};

/** Перехватывает тело POST и отдаёт заранее заданный ответ. */
const captureFetch = (payload: unknown) => {
  const bodies: Array<Record<string, unknown>> = [];
  global.fetch = jest.fn(async (_url: unknown, init: unknown) => {
    const request = init as { body?: string };
    bodies.push(JSON.parse(request.body ?? '{}') as Record<string, unknown>);
    return { ok: true, status: 201, json: async () => payload };
  }) as unknown as typeof fetch;
  return bodies;
};

describe('createJob: §2 allowSelfJudge', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('включённый флаг уходит как allow_self_judge', async () => {
    const bodies = captureFetch(rawJob);
    await createJob({ task: 'hle', dataset: 'hle', model: 'GLM', allowSelfJudge: true }, 't');
    expect(bodies[0]['allow_self_judge']).toBe(true);
  });

  it('выключенный флаг поля не добавляет', async () => {
    const bodies = captureFetch(rawJob);
    await createJob({ task: 'hle', dataset: 'hle', model: 'GLM' }, 't');
    expect('allow_self_judge' in bodies[0]).toBe(false);
  });
});

describe('createGroupJobs: §2 allowSelfJudge', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('флаг уходит и в составной прогон', async () => {
    const bodies = captureFetch({ group_id: 'g-1', jobs: [rawJob] });
    await createGroupJobs({ datasets: ['hle', 'math_tooluse::math_calc'], model: 'GLM', allowSelfJudge: true }, 't');
    expect(bodies[0]['allow_self_judge']).toBe(true);
  });

  it('локальная пара уходит в datasets как dataset::task', async () => {
    const bodies = captureFetch({ group_id: 'g-1', jobs: [rawJob] });
    await createGroupJobs({ datasets: ['hle', 'math_tooluse::math_calc'], model: 'GLM' }, 't');
    expect(bodies[0]['datasets']).toEqual(['hle', 'math_tooluse::math_calc']);
  });
});

describe('createJob: §3 shuffle', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shuffle идёт в knobs вместе с limit', async () => {
    const bodies = captureFetch(rawJob);
    await createJob({ task: 'hle', dataset: 'hle', model: 'GLM', knobs: { limit: 5, shuffle: true } }, 't');
    expect(bodies[0]['knobs']).toEqual({ limit: 5, shuffle: true });
  });
});
