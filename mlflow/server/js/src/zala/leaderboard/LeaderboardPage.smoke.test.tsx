/**
 * Смоук страницы лидерборда: легенда, пустое состояние и матрица (B-170,
 * B-172, B-174, B-175).
 *
 * Страница тянет данные из двух источников — MLflow (`./api`) и наш API
 * (`./jobsApi`, `leaderboardApi`). Первый подменяется модулем, второй —
 * `fetch`-заглушкой, чтобы тест не ходил в сеть.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

const VALID_TAGS = {
  'zala.rating': 'true',
  'zala.judge.stamp': 'a'.repeat(64),
  'zala.rating.dataset': 'math_tooluse',
  'zala.matrix.models': 'A,B',
  'zala.matrix.judges': 'J',
  'zala.matrix.samples': '40',
  'zala.matrix.run.A': 'ra',
  'zala.matrix.run.B': 'rb',
} satisfies Record<string, string>;

const ratingRun = (runId: string, startTime: number) => ({
  runId,
  startTime,
  status: 'FINISHED',
  tags: VALID_TAGS,
  metrics: {
    'zala.rating.A': 0.6,
    'zala.rating.A.ci_low': 0.5,
    'zala.rating.A.ci_high': 0.7,
    'zala.rating.B': 0.4,
    'zala.rating.B.ci_low': 0.3,
    'zala.rating.B.ci_high': 0.5,
  },
});

const mockState: { runs: unknown[]; delayMs: number } = { runs: [], delayMs: 0 };

jest.mock('../api', () => ({
  normalizeModelName: (name: string) => name,
  searchZalaRuns: jest.fn(async () => {
    if (mockState.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, mockState.delayMs));
    }
    return { runs: mockState.runs, nextPageToken: undefined };
  }),
  readStamp: jest.fn(() => 'stamp'),
  compareStamps: jest.fn(() => true),
  fetchRunSamples: jest.fn(async () => []),
}));

jest.mock('../jobsApi', () => ({
  getApiBase: () => '',
  listExperiments: jest.fn(async () => [{ experimentId: '7', name: 'zala-rating' }]),
  listDatasets: jest.fn(async () => []),
  listModels: jest.fn(async () => ['J']),
  ZalaApiError: class ZalaApiError extends Error {},
}));

const CANDIDATES = {
  candidates: [
    { id: 'A', display_name: 'A', config: {} },
    { id: 'B', display_name: 'B', config: {} },
    { id: 'C', display_name: 'C', config: {} },
  ],
};

const mockFetch = () => {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    let body: unknown = {};
    if (url.includes('/candidates?hidden=true')) {
      body = { candidates: [] };
    } else if (url.includes('/candidates')) {
      body = CANDIDATES;
    } else if (url.includes('/ranking/manual')) {
      body = { revision: 0, items: [] };
    } else if (url.includes('/ranking/history')) {
      body = { items: [] };
    } else if (url.includes('/datasets')) {
      body = { datasets: [] };
    }
    return { ok: true, status: 200, json: async () => body } as Response;
  }) as unknown as typeof fetch;
};

const renderPage = async () => {
  const { default: LeaderboardPage } = await import('../LeaderboardPage');
  return renderWithIntl(
    <DesignSystemProvider>
      <LeaderboardPage />
    </DesignSystemProvider>,
  );
};

describe('LeaderboardPage', () => {
  beforeEach(() => {
    mockState.runs = [];
    mockState.delayMs = 0;
    window.localStorage.clear();
    mockFetch();
  });

  it('пустое состояние показывает легенду и матрицу ниже (B-170, B-174)', async () => {
    await renderPage();
    await screen.findByText('Рейтинг не рассчитан');
    expect(screen.getByText(/Брэдли–Терри/)).toBeTruthy();
    expect(screen.getByText('развернуть')).toBeTruthy();
  });

  it('легенда остаётся и при непустом рейтинге (B-175)', async () => {
    mockState.runs = [ratingRun('r1', 1000)];
    await renderPage();
    await screen.findByText('Прогонов');
    expect(screen.getByText(/Брэдли–Терри/)).toBeTruthy();
  });

  it('форма пересчёта получает только оценённых кандидатов (B-172)', async () => {
    mockState.runs = [ratingRun('r1', 1000)];
    mockState.delayMs = 300;
    await renderPage();
    // Форму открываем до прихода строк: выбор обязан досинхронизироваться (B-172).
    await userEvent.click(screen.getAllByText('Пересчитать рейтинг')[0]);

    await waitFor(() => expect(screen.getByText(/Кандидаты \(2 из 2\)/)).toBeTruthy());
    expect(screen.getAllByText('A').length).toBeGreaterThan(0);
    expect(screen.queryByText('C')).toBeNull();
  });
});

/** Узел по `data-component-id` (GOTCHAS п.201: у div только он, не `componentId`). */
const byComponentId = (componentId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
  expect(node).not.toBeNull();
  return node as HTMLElement;
};

/**
 * P6: без кандидатов пересчитывать нечего — кнопка заблокирована и объясняет
 * почему, вместо формы, в которой нечего запускать.
 */
describe('LeaderboardPage: пересчёт без кандидатов (P6)', () => {
  beforeEach(() => {
    mockState.runs = [];
    mockState.delayMs = 0;
    window.localStorage.clear();
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      let body: unknown = {};
      if (url.includes('/candidates')) {
        body = { candidates: [] };
      } else if (url.includes('/ranking/manual')) {
        body = { revision: 0, items: [] };
      } else if (url.includes('/ranking/history')) {
        body = { items: [] };
      } else if (url.includes('/datasets')) {
        body = { datasets: [] };
      }
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as unknown as typeof fetch;
  });

  it('кнопка disabled и видна подсказка «сначала прогоните судью»', async () => {
    await renderPage();
    await waitFor(() => expect((byComponentId('zala.leaderboard.recalc') as HTMLButtonElement).disabled).toBe(true));
    expect(byComponentId('zala.leaderboard.recalc_hint').textContent).toMatch(/нет оценённых кандидатов/);
  });

  it('пустое состояние не даёт второго входа в пересчёт без кандидатов', async () => {
    // PREPROD-P6: кнопка в баннере «Рейтинг не рассчитан» — тот же гейт, что
    // у кнопки в шапке, иначе acceptance «пересчёт заблокирован» обходится.
    await renderPage();
    await screen.findByText('Рейтинг не рассчитан');
    const empty = byComponentId('zala.leaderboard.empty.recalc') as HTMLButtonElement;
    expect(empty.disabled).toBe(true);
  });

  it('с кандидатами кнопка активна, подсказки нет', async () => {
    mockFetch();
    await renderPage();
    await waitFor(() => expect((byComponentId('zala.leaderboard.recalc') as HTMLButtonElement).disabled).toBe(false));
    expect(document.querySelector('[data-component-id="zala.leaderboard.recalc_hint"]')).toBeNull();
  });
});
