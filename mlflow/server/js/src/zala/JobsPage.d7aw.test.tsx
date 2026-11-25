/**
 * D7-AW: 409 при отмене не оставляет очередь устаревшей.
 *
 * Одиночная отмена и отмена группы показывают причину и заново читают
 * очередь (`listJobs`), иначе строка врёт о статусе: часть задач группы
 * уже отменена, а UI показывает прежнее состояние.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaJob } from './jobsApi';
import { JobsPage } from './JobsPage';
import { ZalaApiError, cancelGroup, cancelJob, listJobs } from './jobsApi';

jest.mock('./datasetsApi', () => ({
  listDatasets: jest.fn(async () => []),
}));

jest.mock('./jobsApi', () => {
  class MockZalaApiError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
      super(message);
      this.name = 'ZalaApiError';
      this.status = status;
    }
  }
  return {
    ZalaApiError: MockZalaApiError,
    getApiBase: () => '',
    apiHealth: jest.fn(async () => ({ status: 'ok', checks: {} })),
    getLiveRequests: jest.fn(async () => 0),
    listJobs: jest.fn(async () => ({ jobs: [], total: 0 })),
    listTasks: jest.fn(async () => []),
    listModels: jest.fn(async () => []),
    listExperiments: jest.fn(async () => []),
    // Оценка длительности не нужна: промис не разрешается, лишних setState нет.
    estimateJob: jest.fn(() => new Promise(() => undefined)),
    cancelJob: jest.fn(),
    cancelGroup: jest.fn(),
    bulkJobs: jest.fn(),
    clearQueue: jest.fn(),
    createJob: jest.fn(),
    createGroupJobs: jest.fn(),
    createExperiment: jest.fn(),
    deleteJob: jest.fn(),
    retryJob: jest.fn(),
    getJobRun: jest.fn(),
    judgeKindsLabel: jest.fn(() => ''),
  };
});

/** Минимальный набор методов мока, который использует тест. */
type MockFn = {
  mock: { calls: unknown[][] };
  mockResolvedValue: (value: unknown) => void;
  mockRejectedValue: (error: unknown) => void;
};

const listJobsMock = listJobs as unknown as MockFn;
const cancelJobMock = cancelJob as unknown as MockFn;
const cancelGroupMock = cancelGroup as unknown as MockFn;

const job = (overrides: Partial<ZalaJob> = {}): ZalaJob => ({
  jobId: 'job-0001-aaaa',
  taskName: 'hle',
  status: 'pending',
  model: 'GLM',
  dataset: 'hle',
  scheduledAt: null,
  createdAt: '2026-01-01T10:00:00Z',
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
  ...overrides,
});

const renderPage = () =>
  renderWithIntl(
    <DesignSystemProvider>
      <JobsPage />
    </DesignSystemProvider>,
  );

describe('JobsPage: 409 при отмене', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.setItem('zala.apiToken', 'test-token');
    // Опрос раз в 5 с не должен добавлять вызовы listJobs в тестах.
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.sessionStorage.clear();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });

  it('одиночная отмена 409 перечитывает очередь', async () => {
    listJobsMock.mockResolvedValue({ jobs: [job({ status: 'running' })], total: 1 });
    cancelJobMock.mockRejectedValue(new ZalaApiError('строку держит чужая транзакция', 409));
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    renderPage();
    const cancel = await screen.findByRole('button', { name: 'Остановить' });
    const before = listJobsMock.mock.calls.length;

    await userEvent.click(cancel);

    await waitFor(() => expect(listJobsMock.mock.calls.length).toBeGreaterThan(before));
    expect(await screen.findByText('строку держит чужая транзакция')).toBeTruthy();
  });

  it('отмена группы 409 перечитывает очередь', async () => {
    listJobsMock.mockResolvedValue({
      jobs: [
        job({ jobId: 'job-g1', groupId: 'grp-1', status: 'running' }),
        job({ jobId: 'job-g2', groupId: 'grp-1', status: 'pending' }),
      ],
      total: 2,
    });
    cancelGroupMock.mockRejectedValue(new ZalaApiError('группа занята', 409));

    renderPage();
    const groupCancel = await screen.findByRole('button', { name: 'Отменить группу' });
    const before = listJobsMock.mock.calls.length;

    await userEvent.click(groupCancel);

    await waitFor(() => expect(listJobsMock.mock.calls.length).toBeGreaterThan(before));
    expect(await screen.findByText('группа занята')).toBeTruthy();
  });

  it('одиночная отмена 500 не перечитывает очередь', async () => {
    listJobsMock.mockResolvedValue({ jobs: [job({ status: 'running' })], total: 1 });
    cancelJobMock.mockRejectedValue(new ZalaApiError('внутренняя ошибка', 500));
    jest.spyOn(window, 'confirm').mockReturnValue(true);

    renderPage();
    const cancel = await screen.findByRole('button', { name: 'Остановить' });
    const before = listJobsMock.mock.calls.length;

    await userEvent.click(cancel);

    expect(await screen.findByText('внутренняя ошибка')).toBeTruthy();
    expect(listJobsMock.mock.calls.length).toBe(before);
  });

  it('отмена группы 500 не перечитывает очередь', async () => {
    listJobsMock.mockResolvedValue({
      jobs: [
        job({ jobId: 'job-g1', groupId: 'grp-1', status: 'running' }),
        job({ jobId: 'job-g2', groupId: 'grp-1', status: 'pending' }),
      ],
      total: 2,
    });
    cancelGroupMock.mockRejectedValue(new ZalaApiError('группа недоступна', 500));

    renderPage();
    const groupCancel = await screen.findByRole('button', { name: 'Отменить группу' });
    const before = listJobsMock.mock.calls.length;

    await userEvent.click(groupCancel);

    expect(await screen.findByText('группа недоступна')).toBeTruthy();
    expect(listJobsMock.mock.calls.length).toBe(before);
  });
});
