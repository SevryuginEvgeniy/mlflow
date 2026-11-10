/**
 * Живая активность прогона в строке очереди (спека 2026-11-10-job-activity.md).
 *
 * E10: UI показывает все семь состояний, не ломает плотную таблицу и
 * раскрывает историю вызовов. Тексты и тон берутся из спеки §UI; цвета
 * сверяются через `data-tone`, потому что `css`-проп в jest не компилируется
 * (GOTCHAS п.223).
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import { listJobs } from './jobsApi';
import type { ZalaJob, ZalaJobActivity, ZalaJobActivityCall } from './jobsApi';
import { JobActivityRow, JobsTable } from './JobsTable';
import type { JobsTableProps } from './JobsTable';

const rawJob = {
  job_id: 'job-0001-aaaa',
  task_name: 'hle',
  status: 'running',
  model: 'GLM',
  dataset: 'hle',
  scheduled_at: null,
  created_at: '2026-11-10T00:00:00Z',
  started_at: '2026-11-10T00:00:05Z',
  finished_at: null,
  attempts: 0,
  progress_done: 1,
  progress_total: 10,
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

/** Перехватывает GET и отдаёт заранее заданный ответ. */
const captureFetch = (payload: unknown) => {
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => payload })) as unknown as typeof fetch;
};

describe('activity в контракте job', () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('E10: activity маппится из snake_case', async () => {
    captureFetch({
      jobs: [
        {
          ...rawJob,
          activity: {
            state: 'waiting_model',
            idle_s: 134,
            sample_id: 'sample-1',
            sample_started_at: '2026-11-10T00:01:00Z',
            model_call_started_at: '2026-11-10T00:01:10Z',
            last_activity_at: '2026-11-10T00:01:10Z',
            last_activity_kind: 'model_start',
            worker_heartbeat_at: '2026-11-10T00:03:20Z',
            calls_total: 7,
            input_tokens: 900,
            output_tokens: 1200,
            reasoning_tokens: 300,
            last_call_duration_s: 12.5,
            last_call_output_tokens: 478,
            last_call_tokens_per_sec: 38.2,
            tokens_per_sec_avg: 41.7,
            retries_total: 2,
            last_error: 'rate limit',
            watchdog_remaining_s: 120,
            recent_calls: [
              {
                index: 1,
                started_at: '2026-11-10T00:01:00Z',
                duration_s: 12.5,
                input_tokens: 900,
                output_tokens: 478,
                reasoning_tokens: 30,
                tokens_per_sec: 38.2,
                outcome: 'ok',
              },
              {
                index: 2,
                started_at: '2026-11-10T00:01:20Z',
                duration_s: 3.0,
                input_tokens: 120,
                output_tokens: 60,
                reasoning_tokens: null,
                tokens_per_sec: 20.0,
                outcome: 'попытка 1: RateLimitError 429',
              },
            ],
          },
        },
      ],
      total: 1,
    });

    const { jobs } = await listJobs();

    expect(jobs[0].activity).toEqual({
      state: 'waiting_model',
      idleS: 134,
      sampleId: 'sample-1',
      sampleStartedAt: '2026-11-10T00:01:00Z',
      modelCallStartedAt: '2026-11-10T00:01:10Z',
      lastActivityAt: '2026-11-10T00:01:10Z',
      lastActivityKind: 'model_start',
      workerHeartbeatAt: '2026-11-10T00:03:20Z',
      callsTotal: 7,
      inputTokens: 900,
      outputTokens: 1200,
      reasoningTokens: 300,
      lastCallDurationS: 12.5,
      lastCallOutputTokens: 478,
      lastCallTokensPerSec: 38.2,
      tokensPerSecAvg: 41.7,
      retriesTotal: 2,
      lastError: 'rate limit',
      watchdogRemainingS: 120,
      recentCalls: [
        {
          index: 1,
          startedAt: '2026-11-10T00:01:00Z',
          sampleId: null,
          stopReason: null,
          truncated: false,
          maxTokens: null,
          durationS: 12.5,
          inputTokens: 900,
          outputTokens: 478,
          reasoningTokens: 30,
          reasoningTokensEstimated: null,
          reasoningChars: null,
          tokensPerSec: 38.2,
          outcome: 'ok',
        },
        {
          index: 2,
          startedAt: '2026-11-10T00:01:20Z',
          sampleId: null,
          stopReason: null,
          truncated: false,
          maxTokens: null,
          durationS: 3,
          inputTokens: 120,
          outputTokens: 60,
          reasoningTokens: null,
          reasoningTokensEstimated: null,
          reasoningChars: null,
          tokensPerSec: 20,
          outcome: 'попытка 1: RateLimitError 429',
        },
      ],
    });
  });

  it('E10: без activity в ответе — null, а не пустой объект', async () => {
    captureFetch({ jobs: [rawJob], total: 1 });

    const { jobs } = await listJobs();

    expect(jobs[0].activity).toBeNull();
  });

  it('E11: поля обрезки и reasoning вызова маппятся из snake_case', async () => {
    captureFetch({
      jobs: [
        {
          ...rawJob,
          activity: {
            state: 'working',
            idle_s: 1,
            recent_calls: [
              {
                index: 1,
                started_at: '2026-11-10T00:01:00Z',
                sample_id: 'sample-7',
                stop_reason: 'max_tokens',
                truncated: true,
                max_tokens: 4096,
                reasoning_tokens: null,
                reasoning_tokens_estimated: 42,
                reasoning_chars: 168,
                outcome: 'ok',
              },
            ],
          },
        },
      ],
      total: 1,
    });

    const { jobs } = await listJobs();

    expect(jobs[0].activity?.recentCalls?.[0]).toEqual({
      index: 1,
      startedAt: '2026-11-10T00:01:00Z',
      sampleId: 'sample-7',
      stopReason: 'max_tokens',
      truncated: true,
      maxTokens: 4096,
      durationS: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      reasoningTokensEstimated: 42,
      reasoningChars: 168,
      tokensPerSec: null,
      outcome: 'ok',
    });
  });

  it('E11: старая запись вызова без новых полей остаётся валидной', async () => {
    captureFetch({
      jobs: [
        {
          ...rawJob,
          activity: { state: 'working', idle_s: 1, recent_calls: [{ index: 1, outcome: 'ok' }] },
        },
      ],
      total: 1,
    });

    const { jobs } = await listJobs();

    expect(jobs[0].activity?.recentCalls?.[0]).toEqual({
      index: 1,
      startedAt: null,
      sampleId: null,
      stopReason: null,
      truncated: false,
      maxTokens: null,
      durationS: null,
      inputTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      reasoningTokensEstimated: null,
      reasoningChars: null,
      tokensPerSec: null,
      outcome: 'ok',
    });
  });
});

const activity = (overrides: Partial<ZalaJobActivity> = {}): ZalaJobActivity => ({
  state: 'working',
  idleS: 4,
  callsTotal: 7,
  lastCallTokensPerSec: 38.2,
  ...overrides,
});

const renderLive = (overrides: Partial<ZalaJobActivity> = {}, expanded = false) => {
  const onToggle = jest.fn();
  renderWithIntl(
    <DesignSystemProvider>
      <JobActivityRow activity={activity(overrides)} expanded={expanded} onToggle={onToggle} />
    </DesignSystemProvider>,
  );
  return onToggle;
};

const liveLine = (): HTMLElement => document.querySelector('[data-component-id="zala.jobs.row.live"]') as HTMLElement;

describe('JobActivityRow: семь состояний (E10)', () => {
  it('starting — запуск, обычный тон', () => {
    renderLive({ state: 'starting', idleS: 2, callsTotal: 0, lastCallTokensPerSec: null });
    expect(screen.getByText('Запуск · сэмпл ещё не начался')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('normal');
  });

  it('waiting_model — ожидание модели, обычный тон', () => {
    renderLive({ state: 'waiting_model', idleS: 134 });
    expect(screen.getByText('Ожидаем модель · 02:14 · вызовов 7 · последний 38,2 tok/s')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('normal');
  });

  it('waiting_model без завершённых вызовов — первый вызов', () => {
    renderLive({ state: 'waiting_model', idleS: 134, callsTotal: 0, lastCallTokensPerSec: null });
    expect(screen.getByText('Первый вызов · ждём 02:14 · воркер жив')).toBeTruthy();
  });

  it('working — событие недавно, обычный тон', () => {
    renderLive({ state: 'working', idleS: 4 });
    expect(screen.getByText('Работает · событие 4 с назад · вызовов 7 · последний 38,2 tok/s')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('normal');
  });

  it('retrying — повтор с причиной, жёлтый тон', () => {
    renderLive({ state: 'retrying', idleS: 4, retriesTotal: 2, lastError: 'rate limit' });
    expect(screen.getByText('Повтор 2 · rate limit · событие 4 с назад')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('warn');
  });

  it('quiet — тишина при живом воркере, жёлтый тон', () => {
    renderLive({ state: 'quiet', idleS: 72, lastCallTokensPerSec: 51 });
    expect(screen.getByText('Тихо 1:12 · воркер жив · последний вызов 51,0 tok/s')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('warn');
  });

  it('stalled — нет событий, красный тон', () => {
    renderLive({ state: 'stalled', idleS: 320 });
    expect(screen.getByText('Нет событий 5:20 · возможно завис')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('danger');
  });

  it('finished — приглушённый тон', () => {
    renderLive({ state: 'finished', idleS: 30, callsTotal: 12 });
    expect(screen.getByText('Завершено · вызовов 12')).toBeTruthy();
    expect(liveLine().getAttribute('data-tone')).toBe('muted');
  });

  it('E8: без usage строка не выдумывает скорость', () => {
    renderLive({ state: 'waiting_model', idleS: 134, lastCallTokensPerSec: null, tokensPerSecAvg: null });
    expect(screen.getByText('Ожидаем модель · 02:14 · вызовов 7')).toBeTruthy();
  });

  it('раскрытие: кнопка сообщает состояние и зовёт колбэк', async () => {
    const onToggle = renderLive({ state: 'working' });
    const toggle = screen.getByRole('button', { name: 'Раскрыть историю вызовов' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);
    expect(onToggle).toHaveBeenCalled();
  });
});

const job = (overrides: Partial<ZalaJob> = {}): ZalaJob => ({
  jobId: 'job-0001-aaaa',
  taskName: 'hle',
  status: 'pending',
  model: 'GLM',
  dataset: 'hle',
  scheduledAt: null,
  createdAt: '2026-11-10T00:00:00Z',
  startedAt: null,
  finishedAt: null,
  attempts: 0,
  progressDone: 0,
  progressTotal: null,
  error: null,
  rolledOver: false,
  experiment: 'zalabench',
  groupId: null,
  priority: 0,
  timeLimitS: null,
  modelRoles: {},
  queueAhead: 0,
  judgeKinds: [],
  activity: null,
  ...overrides,
});

const buildProps = (overrides: Partial<JobsTableProps> = {}): JobsTableProps => ({
  jobs: [],
  total: 0,
  page: 1,
  pageSize: 50,
  selection: [],
  expandedGroups: [],
  collapsedGroups: [],
  loading: false,
  loadError: null,
  offline: false,
  hasToken: true,
  onToggle: jest.fn(),
  onToggleGroup: jest.fn(),
  onSelectAll: jest.fn(),
  onPage: jest.fn(),
  onSize: jest.fn(),
  onCancel: jest.fn(),
  onRetry: jest.fn(),
  onDelete: jest.fn(),
  onBulk: jest.fn(),
  onCancelGroup: jest.fn(),
  onRefresh: jest.fn(),
  onOpenRun: jest.fn(),
  ...overrides,
});

const renderTable = (overrides: Partial<JobsTableProps> = {}) => {
  const props = buildProps(overrides);
  renderWithIntl(
    <DesignSystemProvider>
      <JobsTable {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

describe('JobsTable: активность в плотной строке', () => {
  it('E10: линия есть только у running с activity, у терминальной — нет', () => {
    renderTable({
      jobs: [
        job({ jobId: 'job-run', status: 'running', activity: activity({ state: 'stalled', idleS: 320 }) }),
        job({ jobId: 'job-done', status: 'done', activity: null }),
      ],
      total: 2,
    });
    expect(document.querySelectorAll('[data-component-id="zala.jobs.row.live"]').length).toBe(1);
    expect(screen.getByText('Нет событий 5:20 · возможно завис')).toBeTruthy();
  });

  it('E10: линия не добавляет колонок и живёт внутри строки', () => {
    renderTable({
      jobs: [job({ status: 'running', activity: activity({ state: 'working' }) })],
      total: 1,
    });
    expect(document.querySelectorAll('[role="columnheader"]').length).toBe(9);
    const row = document.querySelector('[data-component-id="zala.jobs.table.row"]') as HTMLElement;
    expect(row.querySelector('[data-component-id="zala.jobs.row.live"]')).toBeTruthy();
  });

  it('E10: раскрытие строки показывает вызов и итоги, повторное — сворачивает', async () => {
    renderTable({
      jobs: [
        job({
          status: 'running',
          activity: activity({
            state: 'working',
            callsTotal: 7,
            outputTokens: 1200,
            tokensPerSecAvg: 41.7,
            retriesTotal: 2,
            watchdogRemainingS: 120,
            recentCalls: [
              {
                index: 7,
                startedAt: '2026-11-10T00:01:10Z',
                durationS: 12.5,
                inputTokens: 900,
                outputTokens: 478,
                reasoningTokens: 30,
                tokensPerSec: 38.2,
                outcome: 'ok',
              },
            ],
          }),
        }),
      ],
      total: 1,
    });
    expect(document.querySelector('[data-component-id="zala.jobs.row.live_calls"]')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Раскрыть историю вызовов' }));

    expect(document.querySelector('[data-component-id="zala.jobs.row.live_calls"]')).toBeTruthy();
    expect(screen.getByText('12,5 с')).toBeTruthy();
    expect(screen.getByText('478')).toBeTruthy();
    expect(screen.getByText('38,2 tok/s')).toBeTruthy();
    expect(screen.getByText(/всего вызовов 7/)).toBeTruthy();
    expect(screen.getByText(/до watchdog 02:00/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Свернуть историю вызовов' }));
    expect(document.querySelector('[data-component-id="zala.jobs.row.live_calls"]')).toBeNull();
  });

  it('E8: без завершённых вызовов раскрытие честно говорит об этом', async () => {
    renderTable({
      jobs: [
        job({
          status: 'running',
          activity: activity({
            state: 'waiting_model',
            callsTotal: 0,
            lastCallDurationS: null,
            lastCallOutputTokens: null,
            lastCallTokensPerSec: null,
            tokensPerSecAvg: null,
          }),
        }),
      ],
      total: 1,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Раскрыть историю вызовов' }));

    expect(screen.getByText('Вызовов ещё нет')).toBeTruthy();
    expect(screen.getByText(/средняя —/)).toBeTruthy();
    expect(screen.getByText(/до watchdog без лимита/)).toBeTruthy();
  });

  it('E10: история вызовов рендерит несколько строк со всеми полями', async () => {
    renderTable({
      jobs: [
        job({
          status: 'running',
          activity: activity({
            state: 'working',
            callsTotal: 2,
            recentCalls: [
              {
                index: 1,
                startedAt: '2026-11-10T00:01:10Z',
                durationS: 12.5,
                inputTokens: 900,
                outputTokens: 478,
                reasoningTokens: 30,
                tokensPerSec: 38.2,
                outcome: 'ok',
              },
              {
                index: 2,
                startedAt: '2026-11-10T00:01:30Z',
                durationS: 3,
                inputTokens: 120,
                outputTokens: 60,
                reasoningTokens: null,
                tokensPerSec: 20,
                outcome: 'попытка 1: RateLimitError 429',
              },
            ],
          }),
        }),
      ],
      total: 1,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Раскрыть историю вызовов' }));

    const calls = document.querySelector('[data-component-id="zala.jobs.row.live_calls"]') as HTMLElement;
    const rows = calls.querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    // Колонки макета: #, начало, sample, длительность, in, out, reasoning, tok/s, обрезка, итог.
    expect(calls.querySelectorAll('thead th').length).toBe(10);
    expect(rows[0].textContent).toContain('900');
    expect(rows[0].textContent).toContain('478');
    expect(rows[0].textContent).toContain('30');
    expect(rows[0].textContent).toContain('38,2 tok/s');
    expect(rows[0].textContent).toContain('ok');
    expect(rows[1].textContent).toContain('попытка 1: RateLimitError 429');
    expect(rows[1].textContent).toContain('20,0 tok/s');
    expect(screen.queryByText('Вызовов ещё нет')).toBeNull();
  });
});

/** Раскрывает историю вызовов и отдаёт строки таблицы. */
const expandCalls = async (calls: ZalaJobActivityCall[], overrides: Partial<ZalaJobActivity> = {}) => {
  renderTable({
    jobs: [
      job({
        status: 'running',
        activity: activity({ state: 'working', callsTotal: calls.length, recentCalls: calls, ...overrides }),
      }),
    ],
    total: 1,
  });
  await userEvent.click(screen.getByRole('button', { name: 'Раскрыть историю вызовов' }));
  const table = document.querySelector('[data-component-id="zala.jobs.row.live_calls"]') as HTMLElement;
  return Array.from(table.querySelectorAll('tbody tr')) as HTMLElement[];
};

describe('раскрытие вызова: своё время, sample_id, обрезка, reasoning (§4.2)', () => {
  it('E11: время берётся из собственного started_at вызова', async () => {
    const [row] = await expandCalls([
      { index: 1, startedAt: '2026-11-10T00:01:10Z', outcome: 'ok' },
      { index: 2, startedAt: '2026-11-10T00:02:40Z', outcome: 'ok' },
    ]);
    const expected = (iso: string) =>
      new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    expect(row.textContent).toContain(expected('2026-11-10T00:01:10Z'));
    expect(row.textContent).not.toContain(expected('2026-11-10T00:02:40Z'));
  });

  it('E11: прочерк только при неизвестном старте, а не подстановка времени снимка', async () => {
    const [row] = await expandCalls([{ index: 1, startedAt: null, outcome: 'ok' }], {
      modelCallStartedAt: '2026-11-10T00:05:00Z',
      sampleStartedAt: '2026-11-10T00:04:00Z',
    });
    expect(row.textContent).toContain('—');
    expect(row.textContent).not.toContain(
      new Date('2026-11-10T00:05:00Z').toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    );
  });

  it('E11: битый started_at даёт прочерк, а не Invalid Date', async () => {
    const [row] = await expandCalls([{ index: 1, startedAt: 'не дата', outcome: 'ok' }]);
    expect(row.textContent).toContain('—');
    expect(row.textContent).not.toContain('Invalid');
  });

  it('E11: sample_id вызова показан рядом', async () => {
    const [row] = await expandCalls([
      { index: 1, startedAt: '2026-11-10T00:01:10Z', sampleId: 'sample-42', outcome: 'ok' },
    ]);
    expect(row.textContent).toContain('sample-42');
  });

  it('E11: badge truncated стоит у обрезанного вызова и молчит у целого', async () => {
    const rows = await expandCalls([
      {
        index: 1,
        startedAt: '2026-11-10T00:01:10Z',
        truncated: true,
        stopReason: 'max_tokens',
        maxTokens: 4096,
        outcome: 'ok',
      },
      { index: 2, startedAt: '2026-11-10T00:01:20Z', truncated: false, stopReason: 'stop', outcome: 'ok' },
    ]);
    const badges = document.querySelectorAll('[data-component-id="zala.jobs.row.live_calls.truncated"]');
    expect(badges.length).toBe(1);
    expect(badges[0].textContent).toBe('обрезано');
    expect(badges[0].getAttribute('title')).toContain('max_tokens');
    expect(badges[0].getAttribute('title')).toContain('4096');
    expect(rows[1].querySelector('[data-component-id="zala.jobs.row.live_calls.truncated"]')).toBeNull();
  });

  it('E11: точный reasoning без ≈, оценка — с ≈ и подсказкой', async () => {
    const rows = await expandCalls([
      { index: 1, startedAt: '2026-11-10T00:01:10Z', reasoningTokens: 30, outcome: 'ok' },
      {
        index: 2,
        startedAt: '2026-11-10T00:01:20Z',
        reasoningTokens: null,
        reasoningTokensEstimated: 42,
        reasoningChars: 168,
        outcome: 'ok',
      },
    ]);
    const exact = rows[0].querySelector('[data-component-id="zala.jobs.row.live_calls.reasoning"]') as HTMLElement;
    const estimate = rows[1].querySelector('[data-component-id="zala.jobs.row.live_calls.reasoning"]') as HTMLElement;
    expect(exact.textContent).toBe('30');
    expect(estimate.textContent).toBe('≈42');
    expect(estimate.getAttribute('title')).toContain('оценка');
    expect(exact.getAttribute('title')).toBeNull();
  });

  it('E11: точное значение приоритетнее оценки и не смешивается с output', async () => {
    const [row] = await expandCalls([
      {
        index: 1,
        startedAt: '2026-11-10T00:01:10Z',
        outputTokens: 4096,
        reasoningTokens: 5,
        reasoningTokensEstimated: 7,
        outcome: 'ok',
      },
    ]);
    const reasoning = row.querySelector('[data-component-id="zala.jobs.row.live_calls.reasoning"]') as HTMLElement;
    expect(reasoning.textContent).toBe('5');
    expect(row.textContent).toContain('4096');
    expect(row.textContent).not.toContain('≈');
  });

  it('E11: без reasoning-данных — прочерк, а не ноль', async () => {
    const [row] = await expandCalls([{ index: 1, startedAt: '2026-11-10T00:01:10Z', outcome: 'ok' }]);
    const reasoning = row.querySelector('[data-component-id="zala.jobs.row.live_calls.reasoning"]') as HTMLElement;
    expect(reasoning.textContent).toBe('—');
  });
});
