/**
 * T6 — сборка страницы прогонов: лист сравнения открыт тогда и только
 * тогда, когда в URL есть `a` и `b` и оба прогона найдены (§3.3, E15).
 *
 * Инспектор здесь заменён заглушкой: его собственное поведение покрыто
 * `RunInspector.test.tsx`, а этому тесту важно, что страница передаёт ему
 * выбранный прогон и токен. Лист сравнения — настоящий: проверяется, что
 * метрики догружены через `runs/get` и разобраны `toCompareRun`.
 */

import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import { ZalaApiError, listExperiments } from '../../jobsApi';
import type { RunRowData, RunsPageData } from '../runsApi';
import { fetchRun, fetchRuns } from '../runsApi';
import RunsPage from '../RunsPage';

const mockSearchParams = new URLSearchParams();
const mockSetSearchParams = jest.fn();

jest.mock('../../../common/utils/RoutingUtils', () => ({
  ...jest.requireActual<typeof import('../../../common/utils/RoutingUtils')>('../../../common/utils/RoutingUtils'),
  useSearchParams: () => [mockSearchParams, mockSetSearchParams],
}));

jest.mock('../../jobsApi', () => ({
  ...jest.requireActual<typeof import('../../jobsApi')>('../../jobsApi'),
  listExperiments: jest.fn(),
}));

jest.mock('../states', () => ({
  ...jest.requireActual<typeof import('../states')>('../states'),
  useNarrowLayout: () => false,
}));

jest.mock('../runsApi', () => ({
  ...jest.requireActual<typeof import('../runsApi')>('../runsApi'),
  fetchRuns: jest.fn(),
  fetchRun: jest.fn(),
}));

jest.mock('../RunInspector', () => ({
  ...jest.requireActual<typeof import('../RunInspector')>('../RunInspector'),
  RunInspector: ({ run, apiToken }: { run: RunRowData; apiToken?: string }) => (
    <div data-component-id="test.inspector">{`${run.run_name}|${apiToken ?? ''}`}</div>
  ),
}));

const row = (runId: string, runName: string): RunRowData => ({
  run_id: runId,
  run_name: runName,
  model: 'GLM',
  dataset: 'hle',
  status: 'FINISHED',
  start_time: 1,
  stamp: {
    dataset: 'nx-dataset',
    scoring: 'nx-scoring',
    judge: 'nx-judge',
    ground_truth: 'nx-gt',
    prompts: 'nx-prompts',
    judge_stamp: 'judge-stamp',
  },
  key_metric: 0.5,
  key_metric_name: 'pass_at_k',
  group_id: null,
});

const page = (items: RunRowData[]): RunsPageData => ({
  items,
  total: items.length,
  total_is_lower_bound: false,
  facets: { datasets: [], models: [], statuses: [] },
  next_cursor: null,
});

const mlflowRun = (runId: string, runName: string) => ({
  run: {
    info: { run_id: runId, run_name: runName, status: 'FINISHED' },
    data: {
      metrics: [
        { key: 'zala.metric.pass_at_k', value: 0.5 },
        { key: 'zala.metric.pass_at_k.ci_lower', value: 0.4 },
        { key: 'zala.metric.pass_at_k.ci_upper', value: 0.6 },
      ],
      tags: [{ key: 'zala.metric.pass_at_k.status', value: 'ok' }],
    },
  },
});

const mockRunsGet = () => {
  global.fetch = jest.fn(async (url: unknown) => {
    const text = String(url);
    const runId = new URLSearchParams(text.split('?')[1] ?? '').get('run_id') ?? '';
    return {
      ok: true,
      status: 200,
      json: async () => mlflowRun(runId, `name-${runId}`),
    };
  }) as unknown as typeof fetch;
};

const renderPage = () =>
  renderWithIntl(
    <DesignSystemProvider>
      <RunsPage />
    </DesignSystemProvider>,
  );

/** Список экспериментов для селекта — публичный `GET /experiments`. */
const EXPERIMENTS = [
  { name: 'zalabench', experimentId: '1' },
  { name: 'Kimi-k3.1_test', experimentId: '164' },
];

const mockExperiments = () => jest.mocked(listExperiments).mockResolvedValue(EXPERIMENTS);

const resetUrl = () => {
  mockSearchParams.delete('a');
  mockSearchParams.delete('b');
  mockSearchParams.delete('experiment');
};

describe('E15: прогон из URL не найден', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    resetUrl();
    mockSearchParams.set('a', 'missing-a');
    mockSearchParams.set('b', 'run-b');
    mockRunsGet();
    mockExperiments();
    jest.mocked(fetchRuns).mockResolvedValue(page([row('run-b', 'DS run')]));
    jest.mocked(fetchRun).mockRejectedValue(new ZalaApiError('Прогон не найден', 404));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('держит лист закрытым и показывает предупреждение', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByText('Прогон не найден')).toBeTruthy());
    expect(screen.queryByText('Сравнение прогонов')).toBeNull();
    // Инспектор остаётся на месте — сравнение не отнимает детали (§3.4).
    expect(screen.getByText('DS run|')).toBeTruthy();
  });
});

describe('лист сравнения по URL', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    resetUrl();
    mockRunsGet();
    mockExperiments();
    // Первый рендер идёт с пустым списком: `a`/`b` догружаются точечно (E14).
    jest
      .mocked(fetchRun)
      .mockImplementation(async (runId: string) => row(runId, runId === 'run-a' ? 'GLM run' : 'DS run'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('открывается, когда оба прогона найдены, и показывает вердикт', async () => {
    mockSearchParams.set('a', 'run-a');
    mockSearchParams.set('b', 'run-b');
    jest.mocked(fetchRuns).mockResolvedValue(page([row('run-a', 'GLM run'), row('run-b', 'DS run')]));

    renderPage();

    await waitFor(() => expect(screen.getByText('Сравнение прогонов')).toBeTruthy());
    // Метрики догружены через runs/get и разобраны toCompareRun: при равных
    // значениях лист говорит «различий нет», а не «сравнение пустое».
    await waitFor(() => expect(screen.getByText('Различий нет: значения совпадают')).toBeTruthy());
  });

  it('без a/b листа нет — виден инспектор', async () => {
    jest.mocked(fetchRuns).mockResolvedValue(page([row('run-a', 'GLM run')]));

    renderPage();

    await waitFor(() => expect(screen.getByText('GLM run|')).toBeTruthy());
    expect(screen.queryByText('Сравнение прогонов')).toBeNull();
  });
});

describe('тулбар: селект эксперимента (§3.2, §3.3)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    resetUrl();
    mockRunsGet();
    mockExperiments();
    jest.mocked(fetchRuns).mockResolvedValue(page([row('run-a', 'GLM run')]));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('по умолчанию запрос идёт с experiment=__all__, а не с дефолтом API', async () => {
    renderPage();

    await waitFor(() => expect(fetchRuns).toHaveBeenCalled());
    expect(jest.mocked(fetchRuns).mock.calls[0][0]).toMatchObject({ experiment: '__all__' });
  });

  it('смена эксперимента уходит в URL и в следующий запрос', async () => {
    renderPage();

    const trigger = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-component-id="zala.runs.toolbar.experiment"]');
      expect(node).not.toBeNull();
      return node as HTMLElement;
    });
    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole('option', { name: 'Kimi-k3.1_test' }));

    await waitFor(() => expect(mockSetSearchParams).toHaveBeenCalled());
    const written = mockSetSearchParams.mock.calls.map((call) => call[0] as URLSearchParams);
    expect(written.some((params) => params.get('experiment') === 'Kimi-k3.1_test')).toBe(true);
  });
});

describe('плоский список (§3.9)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    resetUrl();
    mockRunsGet();
    mockExperiments();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('строки идут в порядке items, без заголовков «Штамп» и «Без метрик»', async () => {
    jest.mocked(fetchRuns).mockResolvedValue(page([row('run-b', 'DS run'), row('run-a', 'GLM run')]));

    renderPage();

    await waitFor(() => expect(screen.getByText('DS run')).toBeTruthy());
    expect(screen.getByText('GLM run')).toBeTruthy();
    // Ни секций по датасетам, ни кластеров по штампу, ни блока «Без метрик».
    expect(screen.queryByText(/Штамп/)).toBeNull();
    expect(screen.queryByText(/Без метрик/)).toBeNull();
    const order = Array.from(document.querySelectorAll<HTMLElement>('[data-component-id="zala.runs.row"]')).map(
      (node) => node.getAttribute('data-run-id'),
    );
    expect(order).toEqual(['run-b', 'run-a']);
  });
});
