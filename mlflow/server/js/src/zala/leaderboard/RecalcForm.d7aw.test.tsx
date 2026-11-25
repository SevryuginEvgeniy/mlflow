/**
 * D7-AW: отмена расчёта по 409.
 *
 * 409 при отмене — не сбой запуска: форма показывает нейтральный текст и
 * перечитывает состояние (`refreshActive` → `listJobs`). Существующий
 * 409 постановки расчёта остаётся прежним: текст сервера и «Запуск не удался».
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaJob } from '../jobsApi';
import type { Candidate } from './leaderboardApi';
import { RecalcForm } from './RecalcForm';
import { ZalaApiError, listJobs } from '../jobsApi';

jest.mock('../datasetsApi', () => ({
  listDatasets: jest.fn(async () => [
    {
      name: 'math_tooluse',
      path: 'data/math_tooluse',
      snapshotHash: 'hash',
      samples: 10,
      channels: {},
      updatedAt: '2026-01-01T00:00:00Z',
      warnings: [],
      kind: 'local',
      revision: null,
      roles: {},
      tasks: [],
      description: '',
    },
  ]),
}));

jest.mock('../jobsApi', () => {
  // Настоящий formatValidationDetail нужен форме для 422-детали.
  const actual = jest.requireActual<typeof import('../jobsApi')>('../jobsApi');
  class MockZalaApiError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
      super(message);
      this.name = 'ZalaApiError';
      this.status = status;
    }
  }
  return {
    ...actual,
    ZalaApiError: MockZalaApiError,
    getApiBase: () => '',
    listJobs: jest.fn(async () => ({ jobs: [], total: 0 })),
    listModels: jest.fn(async () => ['J']),
    // leaderboardApi импортирует его из jobsApi; в этом тесте не вызывается.
    listExperiments: jest.fn(async () => []),
  };
});

type MockFn = {
  mock: { calls: unknown[][] };
  mockResolvedValue: (value: unknown) => void;
  mockResolvedValueOnce: (value: unknown) => MockFn;
};

const listJobsMock = listJobs as unknown as MockFn;

const matrixJob = (overrides: Partial<ZalaJob> = {}): ZalaJob => ({
  jobId: 'job-matrix-1',
  taskName: 'matrix',
  status: 'running',
  model: 'GLM',
  dataset: 'math_tooluse',
  scheduledAt: null,
  createdAt: '2026-01-01T10:00:00Z',
  startedAt: '2026-01-01T10:01:00Z',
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
  ...overrides,
});

const CANDIDATES: Candidate[] = [
  { id: 'A', displayName: 'A', config: {}, signatureHash: 'a', isService: false },
  { id: 'B', displayName: 'B', config: {}, signatureHash: 'b', isService: false },
];

const okResponse = (body: unknown): Response => ({ ok: true, status: 200, json: async () => body }) as Response;

const errorResponse = (status: number, body: unknown): Response =>
  ({ ok: false, status, json: async () => body, text: async () => JSON.stringify(body) }) as Response;

const mockFetch = (handler: (url: string, init?: RequestInit) => Response) => {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  ) as unknown as typeof fetch;
};

const renderForm = () =>
  renderWithIntl(
    <DesignSystemProvider>
      <RecalcForm token="test-token" candidates={CANDIDATES} defaultDataset="math_tooluse" />
    </DesignSystemProvider>,
  );

describe('RecalcForm: 409', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('отмена 409: нейтральный текст и перечитывание очереди', async () => {
    listJobsMock.mockResolvedValue({ jobs: [matrixJob()], total: 1 });
    mockFetch((url) => {
      if (url.endsWith('/cancel')) {
        return errorResponse(409, { detail: 'расчёт уже завершён' });
      }
      if (url.includes('/rating/recalc/')) {
        return okResponse({ status: 'running', stage: 'этап 1', done: 0, total: null });
      }
      return okResponse({ minutes: 1, source: 'history' });
    });

    renderForm();
    const cancel = await screen.findByRole('button', { name: 'Отменить расчёт' });
    const before = listJobsMock.mock.calls.length;

    await userEvent.click(cancel);

    await waitFor(() => expect(listJobsMock.mock.calls.length).toBeGreaterThanOrEqual(before + 2));
    expect(await screen.findByText(/Расчёт уже завершён или его состояние изменилось/)).toBeTruthy();
    expect(screen.queryByText('Запуск не удался')).toBeNull();
  });

  it('отмена 409 завершённого расчёта: форма не залипает на устаревшем job', async () => {
    // Очередь сначала видит расчёт, после 409 — уже нет: прогресс читаем
    // напрямую, иначе кнопка «Запустить» осталась бы заблокированной.
    listJobsMock
      .mockResolvedValueOnce({ jobs: [matrixJob()], total: 1 })
      .mockResolvedValueOnce({ jobs: [], total: 0 })
      .mockResolvedValue({ jobs: [], total: 0 });
    let progressCalls = 0;
    mockFetch((url) => {
      if (url.endsWith('/cancel')) {
        return errorResponse(409, { detail: 'расчёт уже завершён' });
      }
      if (url.includes('/rating/recalc/')) {
        progressCalls += 1;
        return okResponse({
          status: progressCalls > 1 ? 'cancelled' : 'running',
          stage: 'этап 1',
          done: 0,
          total: null,
        });
      }
      return okResponse({ minutes: 1, source: 'history' });
    });

    renderForm();
    const cancel = await screen.findByRole('button', { name: 'Отменить расчёт' });
    await userEvent.click(cancel);

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Отменить расчёт' })).toBeNull());
    expect(await screen.findByText(/Расчёт уже завершён или его состояние изменилось/)).toBeTruthy();
  });

  it('422 постановки: detail-массив читается loc+msg', async () => {
    listJobsMock.mockResolvedValue({ jobs: [], total: 0 });
    mockFetch((url, init) => {
      if (url.endsWith('/rating/recalc') && init?.method === 'POST') {
        return errorResponse(422, {
          detail: [
            { loc: ['body', 'candidate_ids'], msg: 'at least 2 candidates required' },
            { loc: ['body', 'samples'], msg: 'ensure this value is greater than 4' },
          ],
        });
      }
      if (url.includes('/estimate')) {
        return okResponse({ minutes: 1, source: 'history' });
      }
      return okResponse({});
    });

    renderForm();
    const start = await screen.findByRole('button', { name: 'Запустить' });
    await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));

    await userEvent.click(start);

    expect(
      await screen.findByText(
        'body.candidate_ids: at least 2 candidates required; body.samples: ensure this value is greater than 4',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Запуск не удался')).toBeTruthy();
  });

  it('отмена 409 + прогресс 404: jobId/progress сбрасываются, форма разблокирована', async () => {
    listJobsMock
      .mockResolvedValueOnce({ jobs: [matrixJob()], total: 1 })
      .mockResolvedValueOnce({ jobs: [], total: 0 })
      .mockResolvedValue({ jobs: [], total: 0 });
    let progressCalls = 0;
    mockFetch((url) => {
      if (url.endsWith('/cancel')) {
        return errorResponse(409, { detail: 'расчёт уже завершён' });
      }
      if (url.includes('/rating/recalc/')) {
        progressCalls += 1;
        if (progressCalls === 1) {
          return okResponse({ status: 'running', stage: 'этап 1', done: 0, total: null });
        }
        return errorResponse(404, { detail: 'расчёт не найден' });
      }
      return okResponse({ minutes: 1, source: 'history' });
    });

    renderForm();
    const cancel = await screen.findByRole('button', { name: 'Отменить расчёт' });
    await userEvent.click(cancel);

    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Запустить' }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect(screen.queryByRole('button', { name: 'Отменить расчёт' })).toBeNull();
    expect(await screen.findByText(/Расчёт уже завершён или его состояние изменилось/)).toBeTruthy();
  });

  it('постановка 409 не сломана: текст сервера и «Запуск не удался»', async () => {
    listJobsMock.mockResolvedValue({ jobs: [], total: 0 });
    mockFetch((url, init) => {
      if (url.endsWith('/rating/recalc') && init?.method === 'POST') {
        return errorResponse(409, { detail: 'расчёт уже идёт: job-9' });
      }
      if (url.includes('/estimate')) {
        return okResponse({ minutes: 1, source: 'history' });
      }
      return okResponse({});
    });

    renderForm();
    const start = await screen.findByRole('button', { name: 'Запустить' });
    await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
    const before = listJobsMock.mock.calls.length;

    await userEvent.click(start);

    expect(await screen.findByText('расчёт уже идёт: job-9')).toBeTruthy();
    expect(screen.getByText('Запуск не удался')).toBeTruthy();
    await waitFor(() => expect(listJobsMock.mock.calls.length).toBeGreaterThan(before));
  });
});
