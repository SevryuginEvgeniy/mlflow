/**
 * Инспектор прогона (§3.6): раскладка секций, `insufficient_data`, E4/E9/E10.
 *
 * Сетевые загрузчики инжектируются пропсами — тесты не ходят ни в MLflow,
 * ни в сервис (GOTCHAS п.105: jest из дерева форка).
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import type { ComponentProps } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaGroup, ZalaRunSample } from '../jobsApi';
import type { RunMetric, RunRow } from './RunInspector';
import {
  MIN_N,
  RunInspector,
  groupMetricsBySection,
  isMetricVisible,
  mergeMetrics,
  metricValueText,
  metricsFromReport,
  sectionOfMetric,
  verdictMetrics,
} from './RunInspector';

const metric = (overrides: Partial<RunMetric> = {}): RunMetric => ({
  name: 'exact_match',
  value: 0.62,
  ciLower: 0.55,
  ciUpper: 0.69,
  n: 40,
  status: 'ok',
  ...overrides,
});

const run = (overrides: Partial<RunRow> = {}): RunRow => ({
  run_id: 'run-0001-aaaa',
  run_name: 'math_notools-GLM-abc123',
  model: 'GLM-CLUSTER',
  dataset: 'math_notools',
  status: 'FINISHED',
  start_time: 1_760_000_000_000,
  stamp: {
    dataset: 'math_notools',
    scoring: 'exact_match',
    judge: null,
    ground_truth: null,
    prompts: 'abc',
    judge_stamp: null,
  },
  key_metric: 0.62,
  key_metric_name: 'exact_match',
  group_id: null,
  ...overrides,
});

const sample = (index: number): ZalaRunSample => ({
  sampleId: `sample-${String(index).padStart(4, '0')}`,
  input: `вопрос ${index}`,
  output: `ответ ${index}`,
  target: null,
  score: 0.5,
  scorerName: 'exact_match',
  verdict: null,
  explanation: null,
  judgeModel: null,
  judgeScore: null,
  judgeRationale: null,
  judgeKind: null,
  judgeInputTokens: null,
  judgeOutputTokens: null,
});

const group = (): ZalaGroup => ({
  groupId: 'group-0001-aaaa',
  score: 0.71,
  ciLower: 0.66,
  ciUpper: 0.76,
  samples: 120,
  comparable: true,
  incomparableFields: [],
  nxDiffFields: [],
  runs: [],
});

const renderInspector = (overrides: Partial<ComponentProps<typeof RunInspector>> = {}) => {
  const props: ComponentProps<typeof RunInspector> = {
    run: run(),
    loadMetrics: async () => [],
    loadSamples: async () => [],
    loadGroup: async () => group(),
    ...overrides,
  };
  renderWithIntl(
    <DesignSystemProvider>
      <RunInspector {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

const sectionTitles = (): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-component-id="zala.run.inspector.section"]')).map(
    (node) => node.querySelector('h5')?.textContent ?? '',
  );

describe('RunInspector — раскладка секций', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('E8: секция без метрик не рисуется, незнакомая метрика уходит в «Прочее»', () => {
    const grouped = groupMetricsBySection([
      metric({ name: 'exact_match' }),
      metric({ name: 'brand_new_metric', value: 0.1 }),
    ]);
    expect(grouped.map((entry) => entry.section)).toEqual(['Качество ответа', 'Прочее']);
    expect(grouped[1]?.metrics.map((entry) => entry.name)).toEqual(['brand_new_metric']);
  });

  it('E8: «Прочее» всегда последняя, пустые секции отсутствуют', () => {
    const grouped = groupMetricsBySection([
      metric({ name: 'package_hallucination', value: 0.02 }),
      metric({ name: 'pass_at_k', value: 0.4 }),
    ]);
    expect(grouped.map((entry) => entry.section)).toEqual(['Качество ответа', 'Прочее']);
    expect(grouped.some((entry) => entry.section === 'Судья')).toBe(false);
  });

  it('E8: внутри секции порядок реестра, а не алфавит', () => {
    const grouped = groupMetricsBySection([
      metric({ name: 'pass_k', value: 0.3 }),
      metric({ name: 'exact_match', value: 0.6 }),
      metric({ name: 'compile_rate', value: 0.9 }),
    ]);
    expect(grouped[0]?.metrics.map((entry) => entry.name)).toEqual(['exact_match', 'compile_rate', 'pass_k']);
  });

  it('E8: префикс zala.metric. снимается, дубликаты схлопываются', () => {
    const grouped = groupMetricsBySection([
      metric({ name: 'zala.metric.exact_match' }),
      metric({ name: 'exact_match', value: 0.9 }),
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.metrics).toHaveLength(1);
    expect(grouped[0]?.metrics[0]?.name).toBe('exact_match');
    expect(sectionOfMetric('zala.metric.judge_score')).toBe('Судья');
  });

  it('E8: судейские метрики из блока judge попадают в секцию «Судья»', () => {
    const parsed = metricsFromReport({
      metrics: [{ name: 'exact_match', value: 0.6, ci: [0.5, 0.7], n: 40, status: 'ok' }],
      judge: { metrics: [{ name: 'judge_score', value: 7.5, ci: [7.0, 8.0], n: 12, status: 'ok' }] },
    });
    const grouped = groupMetricsBySection(parsed);
    expect(grouped.map((entry) => entry.section)).toEqual(['Качество ответа', 'Судья']);
  });

  it('E25: inspect.* — секция «Inspect», per-sample шум скрыт', () => {
    const parsed = metricsFromReport({
      metrics: [
        { name: 'inspect.accuracy', value: 0.72, status: 'ok' },
        { name: 'inspect.tokens.total_tokens', value: 1234, status: 'ok' },
        { name: 'inspect.sample.3f2a9c1e-0000-4000-8000-000000000000.score', value: 1, status: 'ok' },
      ],
    });
    expect(parsed.map((entry) => entry.name)).toEqual(['inspect.accuracy', 'inspect.tokens.total_tokens']);
    expect(groupMetricsBySection(parsed).map((entry) => entry.section)).toEqual(['Inspect']);
  });

  it('E25: сырой ран определяет наличие, artifact обогащает value/CI/n/status', () => {
    const raw = [
      metric({ name: 'inspect.accuracy', value: 0.7, ciLower: null, ciUpper: null, n: null, status: 'ok' }),
      metric({ name: 'exact_match', value: 0.5, ciLower: null, ciUpper: null, n: null, status: 'ok' }),
    ];
    const artifact = [
      metric({ name: 'exact_match', value: 0.6, ciLower: 0.5, ciUpper: 0.7, n: 40, status: 'ok' }),
      metric({ name: 'judge_score', value: 7.5, ciLower: 7, ciUpper: 8, n: 12, status: 'ok' }),
    ];
    const merged = mergeMetrics(raw, artifact);
    expect(merged.map((entry) => entry.name)).toEqual(['inspect.accuracy', 'exact_match', 'judge_score']);
    expect(merged[1]).toEqual({
      name: 'exact_match',
      value: 0.6,
      ciLower: 0.5,
      ciUpper: 0.7,
      n: 40,
      status: 'ok',
    });
    expect(merged[0].value).toBe(0.7);
  });

  it('E26: разрезы — отдельные строки сразу за базовой метрикой', () => {
    const parsed = metricsFromReport({
      metrics: [
        { name: 'zala.metric.exact_match', value: 0.6, status: 'ok' },
        { name: 'zala.metric.exact_match.task_type.factuality', value: 0.4, status: 'ok' },
        { name: 'zala.perf.latency_p50', value: 1.2, status: 'ok' },
        { name: 'zala.perf.latency_p50_bucket_0_50k', value: 1.4, status: 'ok' },
      ],
    });
    const grouped = groupMetricsBySection(parsed);
    expect(grouped.map((entry) => entry.section)).toEqual(['Качество ответа', 'Производительность']);
    expect(grouped[0]?.metrics.map((entry) => entry.name)).toEqual(['exact_match', 'exact_match.task_type.factuality']);
    expect(grouped[1]?.metrics.map((entry) => entry.name)).toEqual(['latency_p50', 'latency_p50_bucket_0_50k']);
  });
});

describe('RunInspector — insufficient_data', () => {
  it('E7: вместо числа — «мало данных: n из порога»', () => {
    expect(
      metricValueText(metric({ value: null, ciLower: null, ciUpper: null, n: 3, status: 'insufficient_data' })),
    ).toBe(`мало данных: 3 из ${MIN_N}`);
  });

  it('E7: без n — «мало данных» без выдуманного числа', () => {
    expect(metricValueText(metric({ value: null, n: null, status: 'insufficient_data' }))).toBe('мало данных');
  });

  it('E7: метрика с insufficient_data остаётся на экране, not_applicable — нет', () => {
    const metrics = [
      metric({ name: 'pass_at_k', value: null, ciLower: null, ciUpper: null, n: 2, status: 'insufficient_data' }),
      metric({ name: 'compile_rate', value: null, ciLower: null, ciUpper: null, status: 'not_applicable' }),
    ];
    expect(metrics.filter(isMetricVisible).map((entry) => entry.name)).toEqual(['pass_at_k']);
    const grouped = groupMetricsBySection(metrics.filter(isMetricVisible));
    expect(grouped[0]?.metrics.map((entry) => entry.name)).toEqual(['pass_at_k']);
  });

  it('E7: вердикт-полоса берёт три первые доступные метрики и не берёт мёртвые', () => {
    const verdict = verdictMetrics([
      metric({ name: 'exact_match', value: 0.6 }),
      metric({ name: 'compile_rate', value: null, status: 'not_applicable' }),
      metric({ name: 'pass_at_k', value: 0.4 }),
      metric({ name: 'judge_score', value: 7.5 }),
      metric({ name: 'chain_cost', value: 0.01 }),
    ]);
    expect(verdict.map((entry) => entry.name)).toEqual(['exact_match', 'pass_at_k', 'judge_score']);
  });

  it('E7: "NaN" строкой не роняет разбор (GOTCHAS п.107)', () => {
    const parsed = metricsFromReport({
      metrics: [{ name: 'exact_match', value: 'NaN', ci: ['NaN', 'NaN'], n: 4, status: 'insufficient_data' }],
    });
    expect(parsed[0]?.value).toBeNull();
    expect(parsed[0]?.ciLower).toBeNull();
    expect(metricValueText(parsed[0] as RunMetric)).toBe(`мало данных: 4 из ${MIN_N}`);
  });

  it('E7: у «мало данных» есть действие «Дозапустить сэмплы»', async () => {
    const onRestartSamples = jest.fn();
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'pass_at_k', value: null, ciLower: null, ciUpper: null, n: 2, status: 'insufficient_data' }),
      ],
      onRestartSamples,
    });
    await userEvent.click(await screen.findByText('Дозапустить сэмплы'));
    expect(onRestartSamples).toHaveBeenCalledWith('run-0001-aaaa');
  });
});

describe('RunInspector — состояния экрана', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('E4: прогон без метрик — секции не рисуются, есть «Открыть сэмплы»', async () => {
    renderInspector();
    expect(await screen.findByText('Метрик пока нет')).toBeTruthy();
    expect(sectionTitles()).toEqual([]);
    expect(screen.getByText('Открыть сэмплы')).toBeTruthy();
  });

  it('E8: секция судьи не рисуется, если судейских метрик нет', async () => {
    renderInspector({ loadMetrics: async () => [metric({ name: 'exact_match' })] });
    expect(await screen.findByText('Качество ответа')).toBeTruthy();
    expect(sectionTitles()).toEqual(['Качество ответа']);
  });

  it('E25: секция «Inspect» видна в инспекторе', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'inspect.accuracy', value: 0.72, ciLower: null, ciUpper: null, n: null }),
        metric({ name: 'inspect.tokens.total_tokens', value: 1234, ciLower: null, ciUpper: null, n: null }),
      ],
    });
    expect(await screen.findByText('Inspect')).toBeTruthy();
    expect(sectionTitles()).toEqual(['Inspect']);
  });

  it('E26: разрезы видны отдельными строками в своих секциях', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'exact_match' }),
        metric({ name: 'exact_match.task_type.factuality', value: 0.4 }),
        metric({ name: 'latency_p50_bucket_0_50k', value: 1.4 }),
      ],
    });
    // Разрез виден и в вердикт-полосе, и строкой секции — обе поверхности.
    expect((await screen.findAllByText('exact_match.task_type.factuality')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('latency_p50_bucket_0_50k').length).toBeGreaterThan(0);
    expect(sectionTitles()).toEqual(['Качество ответа', 'Производительность']);
  });

  it('E9: идущий прогон — метрики предварительные и действие «Открыть прогресс»', async () => {
    renderInspector({
      run: run({ status: 'RUNNING' }),
      loadMetrics: async () => [metric({ name: 'exact_match' })],
    });
    expect(await screen.findByText('Прогон идёт')).toBeTruthy();
    expect(screen.getAllByText('предварительно').length).toBeGreaterThan(0);
    expect(screen.getByText('Открыть прогресс')).toBeTruthy();
  });

  it('E10: zala.group_id — тег «группа» и блок группы над секциями', async () => {
    renderInspector({
      run: run({ group_id: 'group-0001-aaaa' }),
      loadMetrics: async () => [metric({ name: 'exact_match' })],
    });
    expect(await screen.findByText('Составной прогон')).toBeTruthy();
    expect(screen.getByText('группа')).toBeTruthy();
    expect(screen.getByText(/Общий скор 0.71/)).toBeTruthy();
  });

  it('E10: без group_id блока группы нет', async () => {
    renderInspector({ loadMetrics: async () => [metric({ name: 'exact_match' })] });
    await screen.findByText('Качество ответа');
    expect(screen.queryByText('Составной прогон')).toBeNull();
  });

  it('сэмплы: показываются 20 последних и «Открыть все»', async () => {
    const samples = Array.from({ length: 25 }, (_, index) => sample(index));
    renderInspector({ loadSamples: async () => samples });
    expect(await screen.findByText('20 из 25')).toBeTruthy();
    expect(screen.queryByText('вопрос 0')).toBeNull();
    expect(screen.getByText('вопрос 24')).toBeTruthy();
    expect(screen.getByText('Открыть все')).toBeTruthy();
  });
});
