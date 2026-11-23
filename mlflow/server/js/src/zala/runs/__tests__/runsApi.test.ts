/**
 * T3 — чистая логика `runsApi` (§3.2, §3.3).
 *
 * Проверяем швы без React: сборку query `GET /runs`, URL-контракт фильтров
 * (включая сохранение `a`/`b` при смене `limit`) и разбор ответа, включая
 * `NaN` строкой (GOTCHAS п.107) и флаг капа 1000 (E16).
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';

import { ZalaApiError } from '../../jobsApi';
import {
  ANY_VALUE,
  DEFAULT_FILTERS,
  EXPERIMENT_ALL,
  SAMPLES_PAGE_SIZE,
  applyFilters,
  buildRunsQuery,
  fetchRunSamples,
  fetchRuns,
  filtersFromParams,
  filtersToParams,
  hasActiveFilters,
  parseRunsPage,
  parseRunRow,
} from '../runsApi';

const VALID_ROW = {
  run_id: '0123456789abcdef0123456789abcdef',
  run_name: 'hle-GLM-CLUSTER',
  model: 'GLM-CLUSTER',
  dataset: 'hle',
  status: 'FINISHED',
  start_time: 1762000000000,
  stamp: {
    dataset: 'd1',
    scoring: 's1',
    judge: 'j1',
    ground_truth: 'g1',
    prompts: 'p1',
    judge_stamp: 'js1',
  },
  key_metric: 0.625,
  key_metric_name: 'pass_at_k',
  group_id: null,
};

describe('buildRunsQuery: сборка query GET /runs', () => {
  it('пустые параметры — только experiment=__all__', () => {
    // Дефолт API — `zalabench`, поэтому UI обязан передавать `__all__` явно (§3.2).
    expect(buildRunsQuery()).toBe(`experiment=${EXPERIMENT_ALL}`);
  });

  it('выбранный experiment уходит в query', () => {
    expect(new URLSearchParams(buildRunsQuery({ experiment: 'Kimi-k3.1_test' })).get('experiment')).toBe(
      'Kimi-k3.1_test',
    );
  });

  it('пишет только заданные измерения, «любой» не пишет', () => {
    const query = buildRunsQuery({
      dataset: 'math_notools',
      model: ANY_VALUE,
      status: 'FINISHED',
      days: '7',
      limit: 50,
    });
    const params = new URLSearchParams(query);
    expect(params.get('dataset')).toBe('math_notools');
    expect(params.get('model')).toBeNull();
    expect(params.get('status')).toBe('FINISHED');
    expect(params.get('days')).toBe('7');
    expect(params.get('limit')).toBe('50');
    expect(params.get('q')).toBeNull();
  });

  it('E18: q со спецсимволами кодируется и читается обратно без потерь', () => {
    const query = buildRunsQuery({ q: "it's 100% _x_" });
    expect(query).toContain('q=');
    expect(new URLSearchParams(query).get('q')).toBe("it's 100% _x_");
  });

  it('cursor и experiment попадают в query', () => {
    const params = new URLSearchParams(buildRunsQuery({ experiment: '__all__', cursor: 'tok-1' }));
    expect(params.get('experiment')).toBe('__all__');
    expect(params.get('cursor')).toBe('tok-1');
  });
});

describe('URL-контракт фильтров §3.3', () => {
  it('дефолты при пустом query', () => {
    expect(filtersFromParams(new URLSearchParams())).toEqual(DEFAULT_FILTERS);
  });

  it('читает все ключи фильтров', () => {
    const filters = filtersFromParams(
      new URLSearchParams('experiment=Kimi-k3.1_test&dataset=hle&model=GLM&status=FINISHED&days=30&q=abc&limit=200'),
    );
    expect(filters).toEqual({
      experiment: 'Kimi-k3.1_test',
      dataset: 'hle',
      model: 'GLM',
      status: 'FINISHED',
      days: '30',
      q: 'abc',
      limit: 200,
    });
  });

  it('experiment по умолчанию __all__ и в URL не пишется, выбранный — пишется', () => {
    expect(filtersFromParams(new URLSearchParams()).experiment).toBe(EXPERIMENT_ALL);
    expect(filtersToParams(DEFAULT_FILTERS)['experiment']).toBeUndefined();
    expect(filtersToParams({ ...DEFAULT_FILTERS, experiment: 'Kimi-k3.1_test' })['experiment']).toBe('Kimi-k3.1_test');
  });

  it('hasActiveFilters: выбранный эксперимент — активный фильтр', () => {
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, experiment: 'Kimi-k3.1_test' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, experiment: EXPERIMENT_ALL })).toBe(false);
  });

  it('смена эксперимента сохраняет a и b и пишет experiment', () => {
    const current = new URLSearchParams('a=run-a&b=run-b');
    const next = applyFilters(current, { ...DEFAULT_FILTERS, experiment: 'Kimi-k3.1_test' });
    expect(next.get('experiment')).toBe('Kimi-k3.1_test');
    expect(next.get('a')).toBe('run-a');
    expect(next.get('b')).toBe('run-b');
  });

  it('сброс фильтров убирает experiment из URL', () => {
    const current = new URLSearchParams('experiment=Kimi-k3.1_test&dataset=hle');
    const next = applyFilters(current, DEFAULT_FILTERS);
    expect(next.get('experiment')).toBeNull();
    expect(next.get('dataset')).toBeNull();
  });

  it('неизвестные limit и days откатываются к дефолту', () => {
    const filters = filtersFromParams(new URLSearchParams('limit=999&days=365'));
    expect(filters.limit).toBe(DEFAULT_FILTERS.limit);
    expect(filters.days).toBe('all');
  });

  it('limit по умолчанию в URL не пишется, нестандартный — пишется', () => {
    expect(filtersToParams(DEFAULT_FILTERS)['limit']).toBeUndefined();
    expect(filtersToParams({ ...DEFAULT_FILTERS, limit: 200 })['limit']).toBe('200');
  });

  it('hasActiveFilters: пустые фильтры — false, любой заданный — true', () => {
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, q: 'x' })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, days: '7' })).toBe(true);
  });

  it('applyFilters сохраняет a и b при смене фильтра', () => {
    const current = new URLSearchParams('a=run-a&b=run-b&dataset=hle');
    const next = applyFilters(current, { ...DEFAULT_FILTERS, model: 'GLM' });
    expect(next.get('a')).toBe('run-a');
    expect(next.get('b')).toBe('run-b');
    expect(next.get('model')).toBe('GLM');
    expect(next.get('dataset')).toBeNull();
  });

  it('смена limit меняет только размер страницы и не сбрасывает a/b', () => {
    const current = new URLSearchParams('a=run-a&b=run-b&limit=50');
    const next = applyFilters(current, { ...filtersFromParams(current), limit: 200 });
    expect(next.get('limit')).toBe('200');
    expect(next.get('a')).toBe('run-a');
    expect(next.get('b')).toBe('run-b');
  });

  it('сброс фильтров сохраняет a/b', () => {
    const current = new URLSearchParams('a=run-a&b=run-b&dataset=hle&q=x');
    const next = applyFilters(current, DEFAULT_FILTERS);
    expect(next.get('a')).toBe('run-a');
    expect(next.get('b')).toBe('run-b');
    expect(next.get('dataset')).toBeNull();
    expect(next.get('q')).toBeNull();
  });
});

describe('parseRunsPage: разбор ответа', () => {
  it('валидный ответ разбирается в типизированные поля', () => {
    const page = parseRunsPage({
      items: [VALID_ROW],
      total: 13,
      total_is_lower_bound: false,
      facets: {
        datasets: [{ name: 'hle', count: 13, comparable_count: 4 }],
        models: [{ name: 'GLM-CLUSTER', count: 13, comparable_count: 4 }],
        statuses: [{ name: 'FINISHED', count: 13, comparable_count: 4 }],
      },
      next_cursor: 'tok-2',
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].key_metric).toBe(0.625);
    expect(page.items[0].stamp.judge_stamp).toBe('js1');
    expect(page.total).toBe(13);
    expect(page.facets.datasets[0].comparable_count).toBe(4);
    expect(page.next_cursor).toBe('tok-2');
  });

  it('пустой ответ — пустые списки и нулевой total', () => {
    const page = parseRunsPage({ items: [], total: 0, facets: {}, next_cursor: null });
    expect(page.items).toEqual([]);
    expect(page.facets.datasets).toEqual([]);
    expect(page.facets.models).toEqual([]);
    expect(page.facets.statuses).toEqual([]);
    expect(page.next_cursor).toBeNull();
  });

  it('E16: total_is_lower_bound и total=1000 сохраняются', () => {
    const page = parseRunsPage({ items: [], total: 1000, total_is_lower_bound: true, facets: {} });
    expect(page.total).toBe(1000);
    expect(page.total_is_lower_bound).toBe(true);
  });

  it('key_metric строкой "NaN" превращается в null, а не в строку (GOTCHAS п.107)', () => {
    const page = parseRunsPage({ items: [{ ...VALID_ROW, key_metric: 'NaN' }], total: 1, facets: {} });
    expect(page.items[0].key_metric).toBeNull();
  });

  it('строка без run_id пропускается, остальные остаются', () => {
    const page = parseRunsPage({ items: [{ run_name: 'broken' }, VALID_ROW], total: 2, facets: {} });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].run_id).toBe(VALID_ROW.run_id);
  });

  it('отсутствующий stamp разбирается в null-поля, а не падает', () => {
    const row = parseRunRow({ run_id: 'r1' });
    expect(row.stamp.dataset).toBeNull();
    expect(row.key_metric).toBeNull();
    expect(row.model).toBe('—');
  });
});

describe('fetchRuns: ошибки сервиса', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('E3: 503 отдаётся как ZalaApiError со статусом и причиной', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ detail: 'MLflow недоступен: timeout' }),
      text: async () => '',
    })) as unknown as typeof fetch;

    await expect(fetchRuns({})).rejects.toMatchObject({
      name: 'ZalaApiError',
      status: 503,
      message: 'MLflow недоступен: timeout',
    });
  });

  it('успешный ответ: URL содержит query, ответ разобран', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ items: [VALID_ROW], total: 1, facets: {}, next_cursor: null }),
      text: async () => '',
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const page = await fetchRuns({ dataset: 'hle', limit: 50 });
    expect(page.items[0].run_id).toBe(VALID_ROW.run_id);
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('/runs?');
    expect(url).toContain('dataset=hle');
    expect(url).toContain('limit=50');
  });

  it('сетевая ошибка — ZalaApiError со статусом 0', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('Failed to fetch');
    }) as unknown as typeof fetch;

    await expect(fetchRuns({})).rejects.toBeInstanceOf(ZalaApiError);
    await expect(fetchRuns({})).rejects.toMatchObject({ status: 0 });
  });
});

describe('fetchRunSamples: страница сэмплов (D7-36, D7-F)', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  /** Подменяет fetch ответом сервиса и отдаёт мок для проверки URL. */
  const mockSamples = (payload: unknown) => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
      text: async () => '',
    }));
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  };

  it('D7-F: limit/offset уходят в query, total и has_more разбираются', async () => {
    const fetchMock = mockSamples({
      run_id: 'run-1',
      samples: [{ sample_id: 's1', input: 'вопрос', output: 'ответ' }],
      total: 295,
      has_more: true,
    });

    const page = await fetchRunSamples('run-1', { limit: SAMPLES_PAGE_SIZE, offset: 50 });

    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('/runs/run-1/samples?');
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=50');
    expect(page.samples).toHaveLength(1);
    expect(page.total).toBe(295);
    expect(page.hasMore).toBe(true);
  });

  it('D7-F: первая страница — offset=0 в query не пишется', async () => {
    const fetchMock = mockSamples({ samples: [], total: 0, has_more: false });

    await fetchRunSamples('run-1', { limit: SAMPLES_PAGE_SIZE, offset: 0 });

    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('limit=50');
    expect(url).not.toContain('offset=');
  });

  it('D7-F: сервис без total/has_more — страница и есть весь лог', async () => {
    mockSamples({ samples: [{ sample_id: 's1' }, { sample_id: 's2' }] });

    const page = await fetchRunSamples('run-1');

    expect(page.total).toBe(2);
    expect(page.hasMore).toBe(false);
  });

  it('D7-F: total отдаётся как есть — границу навязывает компонент', async () => {
    mockSamples({ samples: [{ sample_id: 's1' }, { sample_id: 's2' }], total: 1 });

    const page = await fetchRunSamples('run-1', { limit: 50, offset: 0 });

    expect(page.total).toBe(1);
    expect(page.samples).toHaveLength(2);
  });
});
