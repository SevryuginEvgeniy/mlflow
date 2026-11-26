/**
 * Инспектор прогона (§3.6): раскладка секций, `insufficient_data`, E4/E9/E10.
 *
 * Сетевые загрузчики инжектируются пропсами — тесты не ходят ни в MLflow,
 * ни в сервис (GOTCHAS п.105: jest из дерева форка).
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import type { ComponentProps } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaGroup } from '../jobsApi';
import type { RunSampleData, RunSamplesData, RunSamplesPage } from './runsApi';
import type { RunMetric, RunRow } from './RunInspector';
import {
  METRIC_SECTIONS,
  MIN_N,
  REGISTRY_ORDER,
  RunInspector,
  SAMPLES_PENDING_TEXT,
  formatMetricValue,
  groupMetricsBySection,
  isMetricVisible,
  mergeMetrics,
  metricBar,
  metricCiText,
  metricValueText,
  metricsFromReport,
  reasonText,
  sectionOfMetric,
  verdictMetrics,
} from './RunInspector';
import { METRIC_ORDER, SECTION_ORDER, toCompareRun } from './compare';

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

const sample = (index: number): RunSampleData => ({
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
  startedAt: null,
  stopReason: null,
  truncated: false,
  reasoningTokens: null,
  reasoningTokensEstimated: null,
  reasoningChars: null,
});

/** Ответ сервиса сэмплов: по умолчанию пусто, без `pending`, страница = весь лог. */
const samplesData = (overrides: Partial<RunSamplesData> = {}): RunSamplesData => {
  const samples = overrides.samples ?? [];
  return {
    samples,
    pending: false,
    runStatus: null,
    total: samples.length,
    hasMore: false,
    ...overrides,
  };
};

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
    loadSamples: async () => samplesData(),
    loadGroup: async () => group(),
    ...overrides,
  };
  const view = renderWithIntl(
    <DesignSystemProvider>
      <RunInspector {...props} />
    </DesignSystemProvider>,
  );
  /** Смена пропсов без перемонтирования — как в RunsPage (у инспектора нет key). */
  const rerender = (next: Partial<ComponentProps<typeof RunInspector>>) =>
    view.rerender(
      <DesignSystemProvider>
        <RunInspector {...props} {...next} />
      </DesignSystemProvider>,
    );
  return { props, rerender };
};

const sectionTitles = (): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-component-id="zala.run.inspector.section"]')).map(
    (node) => node.querySelector('h5')?.textContent ?? '',
  );

/** Текст строк метрик (не вердикт-карточек) — для проверок скрытия. */
const metricRowTexts = (): string[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-component-id="zala.run.inspector.metric"]')).map(
    (node) => node.textContent ?? '',
  );

describe('RunInspector — guard зеркала compare.ts', () => {
  it('имена и порядок секций совпадают с SECTION_ORDER', () => {
    expect(METRIC_SECTIONS.map((section) => section.name)).toEqual([...SECTION_ORDER]);
  });

  it('REGISTRY_ORDER совпадает с METRIC_ORDER', () => {
    expect(REGISTRY_ORDER).toEqual(METRIC_ORDER);
  });
});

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

  it('E8: пустые секции отсутствуют, package_hallucination — в «Детекторах»', () => {
    const grouped = groupMetricsBySection([
      metric({ name: 'package_hallucination', value: 0.02 }),
      metric({ name: 'pass_at_k', value: 0.4 }),
    ]);
    expect(grouped.map((entry) => entry.section)).toEqual(['Качество ответа', 'Детекторы']);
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
      reason: null,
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

describe('RunInspector — R-14: детекторы и Язык', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('package_hallucination — в «Детекторах»', () => {
    const grouped = groupMetricsBySection([metric({ name: 'package_hallucination', value: 0.02 })]);
    expect(grouped.map((entry) => entry.section)).toEqual(['Детекторы']);
  });

  it('brand_new_metric — в «Прочем» последней', () => {
    const grouped = groupMetricsBySection([
      metric({ name: 'brand_new_metric', value: 0.1 }),
      metric({ name: 'package_hallucination', value: 0.02 }),
    ]);
    expect(grouped.map((entry) => entry.section)).toEqual(['Детекторы', 'Прочее']);
    expect(grouped[grouped.length - 1]?.metrics.map((entry) => entry.name)).toEqual(['brand_new_metric']);
  });

  it('delta_ru_en — в «Языке»', () => {
    const grouped = groupMetricsBySection([metric({ name: 'delta_ru_en', value: 0.1 })]);
    expect(grouped.map((entry) => entry.section)).toEqual(['Язык']);
  });

  it('детекторы — порядок реестра, а не порядок появления', () => {
    const shuffled = [
      'tool_call_format_error',
      'seq_rep_3',
      'package_hallucination',
      'json_format_error',
      'distinct_3',
      'seq_rep_2',
      'distinct_2',
    ];
    const grouped = groupMetricsBySection(shuffled.map((name) => metric({ name, value: 0.1 })));
    expect(grouped.map((entry) => entry.section)).toEqual(['Детекторы']);
    expect(grouped[0]?.metrics.map((entry) => entry.name)).toEqual([
      'package_hallucination',
      'distinct_2',
      'distinct_3',
      'seq_rep_2',
      'seq_rep_3',
      'json_format_error',
      'tool_call_format_error',
    ]);
  });

  it('zala.judge.* остаётся в «Судье»', () => {
    expect(sectionOfMetric('zala.judge.judge_score')).toBe('Судья');
    expect(sectionOfMetric('zala.judge.judge_trajectory')).toBe('Судья');
  });

  it('«Язык» и «Детекторы» не свёрнуты по умолчанию', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'delta_ru_en', value: 0.1 }),
        metric({ name: 'package_hallucination', value: 0.02 }),
      ],
    });
    await userEvent.click(await screen.findByText('Метрики'));
    await waitFor(() => expect(sectionTitles()).toEqual(['Язык', 'Детекторы']));
    expect(metricRowTexts().some((text) => text.includes('delta_ru_en'))).toBe(true);
    expect(metricRowTexts().some((text) => text.includes('package_hallucination'))).toBe(true);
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
    await userEvent.click(await screen.findByText('Метрики'));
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
    await userEvent.click(await screen.findByText('Метрики'));
    await userEvent.click(await screen.findByText('Разрезы'));
    await waitFor(() => expect(sectionTitles()).toEqual(['Качество ответа', 'Производительность']));
    expect(metricRowTexts().some((text) => text.includes('exact_match.task_type.factuality'))).toBe(true);
    expect(metricRowTexts().some((text) => text.includes('latency_p50_bucket_0_50k'))).toBe(true);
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

  it('сэмплы: на «Обзоре» 10 последних и «Открыть все»', async () => {
    const samples = Array.from({ length: 25 }, (_, index) => sample(index));
    renderInspector({ loadSamples: async () => samplesData({ samples }) });
    expect(await screen.findByText('10 из 25')).toBeTruthy();
    expect(screen.queryByText('вопрос 14')).toBeNull();
    expect(screen.getByText('вопрос 24')).toBeTruthy();
    expect(screen.getByText('Открыть все')).toBeTruthy();
  });

  it('Ф11 §4.1: идущий прогон не запрашивает сэмплы и показывает сообщение', async () => {
    const loadSamples = jest.fn(async () => samplesData({ samples: [sample(0)] }));
    renderInspector({ run: run({ status: 'RUNNING' }), loadSamples });
    expect(await screen.findByText(SAMPLES_PENDING_TEXT)).toBeTruthy();
    expect(loadSamples).not.toHaveBeenCalled();
    expect(screen.queryByText('Сэмплы недоступны')).toBeNull();
  });

  it('Ф11 §4.1: pending=true — то же сообщение, без ошибки', async () => {
    renderInspector({ loadSamples: async () => samplesData({ pending: true, runStatus: 'RUNNING' }) });
    expect(await screen.findByText(SAMPLES_PENDING_TEXT)).toBeTruthy();
    expect(screen.queryByText('Сэмплы недоступны')).toBeNull();
    expect(screen.queryByText('Сэмплов пока нет')).toBeNull();
  });
});

describe('RunInspector — причина статуса (E29)', () => {
  it('E29: no_solved_samples → «нет решённых задач», а не шаблон с n', () => {
    const text = metricValueText(
      metric({
        value: null,
        ciLower: null,
        ciUpper: null,
        n: 50,
        status: 'insufficient_data',
        reason: 'no_solved_samples',
      }),
    );
    expect(text).toBe('нет решённых задач');
  });

  it('E29: no_tool_calls и n=3 < min_n=5', () => {
    expect(reasonText('no_tool_calls')).toBe('нет вызовов инструментов');
    expect(reasonText('n=3 < min_n=5')).toBe(`мало данных: 3 из ${MIN_N}`);
    expect(reasonText('unknown_reason')).toBe('unknown_reason');
    expect(reasonText(null)).toBeNull();
  });

  it('E29: без причины — прежний шаблон с n', () => {
    expect(
      metricValueText(metric({ value: null, ciLower: null, ciUpper: null, n: 3, status: 'insufficient_data' })),
    ).toBe(`мало данных: 3 из ${MIN_N}`);
  });

  it('E29: reason читается из artifact metrics.json', () => {
    const parsed = metricsFromReport({
      metrics: [{ name: 'pass_at_k', value: null, n: 50, status: 'insufficient_data', reason: 'no_solved_samples' }],
    });
    expect(parsed[0]?.reason).toBe('no_solved_samples');
    expect(metricValueText(parsed[0] as RunMetric)).toBe('нет решённых задач');
  });

  it('E29: reason читается из тега zala.metric.<name>.reason', () => {
    const parsed = toCompareRun({
      runId: 'run-0001-aaaa',
      metrics: { 'zala.metric.pass_at_k': 0 },
      tags: {
        'zala.metric.pass_at_k.status': 'insufficient_data',
        'zala.metric.pass_at_k.n': '50',
        'zala.metric.pass_at_k.reason': 'no_solved_samples',
      },
    });
    expect(parsed.metrics[0]?.reason).toBe('no_solved_samples');
  });

  it('E29: строка метрики печатает причину вместо шаблона', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({
          name: 'pass_at_k',
          value: null,
          ciLower: null,
          ciUpper: null,
          n: 50,
          status: 'insufficient_data',
          reason: 'no_solved_samples',
        }),
      ],
    });
    expect((await screen.findAllByText('нет решённых задач')).length).toBeGreaterThan(0);
    expect(screen.queryByText(`мало данных: 50 из ${MIN_N}`)).toBeNull();
  });
});

describe('RunInspector — числа и CI (D2)', () => {
  it('D2: 2 знака при |v| < 1, иначе 1 знак', () => {
    expect(formatMetricValue(0.13333333333333333)).toBe('0.13');
    expect(formatMetricValue(0.6)).toBe('0.60');
    expect(formatMetricValue(7.456)).toBe('7.5');
    expect(formatMetricValue(1)).toBe('1.0');
    expect(formatMetricValue('NaN')).toBe('');
  });

  it('D2: CI текстом 0.13–0.60', () => {
    expect(metricCiText(metric({ ciLower: 0.13333333333333333, ciUpper: 0.6 }))).toBe('0.13–0.60');
  });

  it('D2: в строке метрики есть полоса и CI', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'exact_match', value: 0.13333333333333333, ciLower: 0.13333333333333333, ciUpper: 0.6 }),
      ],
    });
    await userEvent.click(await screen.findByText('Метрики'));
    await waitFor(() => expect(metricRowTexts().some((text) => text.includes('0.13–0.60'))).toBe(true));
    expect(document.querySelectorAll('[data-component-id="zala.run.inspector.metric.bar"]').length).toBeGreaterThan(0);
  });
});

describe('RunInspector — скрытие нулей (E30)', () => {
  it('E30: по умолчанию нулевая метрика не рисуется, после выключения — рисуется', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'exact_match', value: 0, ciLower: 0, ciUpper: 0 }),
        metric({ name: 'pass_at_k', value: 0.4 }),
      ],
    });
    await userEvent.click(await screen.findByText('Метрики'));
    await screen.findByText('Скрыть нулевые');
    await waitFor(() => expect(metricRowTexts().some((text) => text.includes('pass_at_k'))).toBe(true));
    expect(metricRowTexts().some((text) => text.includes('exact_match'))).toBe(false);

    await userEvent.click(screen.getByText('Скрыть нулевые'));
    await waitFor(() => expect(metricRowTexts().some((text) => text.includes('exact_match'))).toBe(true));
  });
});

describe('RunInspector — вкладки (D6)', () => {
  it('D6: «Обзор» — качество ответа и судья, «Все метрики» ведёт на полный список', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'exact_match' }),
        metric({ name: 'judge_score', value: 7.5 }),
        metric({ name: 'latency_p50', value: 1.2 }),
      ],
    });
    await screen.findByText('Качество ответа');
    await waitFor(() => expect(sectionTitles()).toEqual(['Качество ответа', 'Судья']));
    expect(screen.getByText('Все метрики')).toBeTruthy();

    await userEvent.click(screen.getByText('Все метрики'));
    await waitFor(() => expect(sectionTitles()).toEqual(['Качество ответа', 'Судья', 'Производительность']));
    expect(screen.getByText('Скрыть нулевые')).toBeTruthy();
    expect(screen.getByText('Разрезы')).toBeTruthy();
  });
});

describe('RunInspector — разрезы (D10)', () => {
  it('D10: разрезы свёрнуты по умолчанию и раскрываются переключателем', async () => {
    renderInspector({
      loadMetrics: async () => [
        metric({ name: 'exact_match' }),
        metric({ name: 'exact_match.task_type.factuality', value: 0.4 }),
      ],
    });
    await userEvent.click(await screen.findByText('Метрики'));
    await screen.findByText('Разрезы');
    await waitFor(() => expect(metricRowTexts().some((text) => text.includes('task_type'))).toBe(false));

    await userEvent.click(screen.getByText('Разрезы'));
    await waitFor(() =>
      expect(metricRowTexts().some((text) => text.includes('exact_match.task_type.factuality'))).toBe(true),
    );
  });
});

describe('metricBar: полоса только для ограниченных метрик', () => {
  const metric = (name: string, value: number | null, ciLower: number | null = null, ciUpper: number | null = null): RunMetric => ({
    name,
    value,
    ciLower,
    ciUpper,
    n: 10,
    status: 'ok',
  });

  it('доля 0..1: 0.44 даёт 44 %, а не полную полосу', () => {
    expect(metricBar(metric('inspect.accuracy', 0.44))).toEqual({ fill: 44, ciStart: null, ciEnd: null });
    expect(metricBar(metric('scorer_accuracy', 0.44, 0.3, 0.58))).toEqual({ fill: 44, ciStart: 30, ciEnd: 58 });
  });

  it('оценка судьи 0..10 масштабируется десяткой', () => {
    expect(metricBar(metric('judge_score', 7))).toEqual({ fill: 70, ciStart: null, ciEnd: null });
  });

  it('метрика без границы полосы не имеет', () => {
    expect(metricBar(metric('tokens_total', 59682))).toBeNull();
    expect(metricBar(metric('latency_p95', 39.64))).toBeNull();
    expect(metricBar(metric('cost_per_solved_task', 69.6))).toBeNull();
  });

  it('разрез наследует границу базовой метрики', () => {
    expect(metricBar(metric('exact_match.task_type.factuality', 0.5))).toEqual({ fill: 50, ciStart: null, ciEnd: null });
  });
});

describe('Вариант A: сворачиваемые секции', () => {
  it('«Inspect» свёрнута по умолчанию, клик раскрывает', async () => {
    const metrics: RunMetric[] = [
      { name: 'scorer_accuracy', value: 0.44, ciLower: 0.3, ciUpper: 0.58, n: 50, status: 'ok' },
      { name: 'inspect.accuracy', value: 0.44, ciLower: null, ciUpper: null, n: 50, status: 'ok' },
    ];
    renderInspector({ loadMetrics: async () => metrics });
    await waitFor(() => expect(sectionTitles()).toContain('Качество ответа'));
    await userEvent.click(screen.getByText('Метрики'));
    await waitFor(() => expect(sectionTitles()).toContain('Inspect'));
    expect(metricRowTexts().some((text) => text.includes('inspect.accuracy'))).toBe(false);

    const toggles = Array.from(
      document.querySelectorAll<HTMLElement>('[data-component-id="zala.run.inspector.section.toggle"]'),
    );
    const inspectToggle = toggles.find((el) => (el.textContent || '').includes('Inspect'));
    expect(inspectToggle).toBeTruthy();
    await userEvent.click(inspectToggle as HTMLElement);
    await waitFor(() => expect(metricRowTexts().some((text) => text.includes('inspect.accuracy'))).toBe(true));
  });
});

describe('D7-F: вкладка «Сэмплы» не прячет хвост', () => {
  const page = (from: number, count: number): RunSampleData[] =>
    Array.from({ length: count }, (_, index) => sample(from + index));

  const openSamplesTab = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Сэмплы' }));
  };

  it('D7-F: «показано 50 из 295», «Показать ещё» догружает offset=50', async () => {
    const loadSamples = jest.fn(async (_runId: string, request?: RunSamplesPage) => {
      const offset = request?.offset ?? 0;
      return offset === 0
        ? samplesData({ samples: page(0, 50), total: 295, hasMore: true })
        : samplesData({ samples: page(50, 50), total: 295, hasMore: false });
    });
    renderInspector({ loadSamples });

    await openSamplesTab();
    expect(await screen.findByText('показано 50 из 295')).toBeTruthy();

    await userEvent.click(screen.getByText('Показать ещё'));
    await waitFor(() => expect(screen.getByText('показано 100 из 295')).toBeTruthy());
    expect(loadSamples).toHaveBeenLastCalledWith('run-0001-aaaa', { limit: 50, offset: 50 });
    expect(screen.queryByText('Показать ещё')).toBeNull();
  });

  it('D7-F: M ≤ N — ни счётчика, ни кнопки, все строки на месте', async () => {
    renderInspector({ loadSamples: async () => samplesData({ samples: page(0, 3), total: 3 }) });

    await openSamplesTab();
    await waitFor(() => expect(document.querySelectorAll('[data-component-id="zala.samples.row"]').length).toBe(3));
    expect(screen.queryByText(/показано/)).toBeNull();
    expect(screen.queryByText('Показать ещё')).toBeNull();
  });

  it('D7-F: «Обзор» считает «10 из 295», а не «10 из 50»', async () => {
    renderInspector({
      loadSamples: async () => samplesData({ samples: page(0, 50), total: 295, hasMore: true }),
    });
    expect(await screen.findByText('10 из 295')).toBeTruthy();
  });

  it('D7-F: смена рана во время догрузки не оставляет кнопку в «Загрузка…»', async () => {
    let release: (value: RunSamplesData) => void = () => {};
    const pending = new Promise<RunSamplesData>((resolve) => {
      release = resolve;
    });
    const loadSamples = jest.fn(async (_runId: string, request?: RunSamplesPage) =>
      (request?.offset ?? 0) === 0 ? samplesData({ samples: page(0, 50), total: 295, hasMore: true }) : pending,
    );
    const { rerender } = renderInspector({ loadSamples });

    await openSamplesTab();
    await userEvent.click(await screen.findByText('Показать ещё'));
    await waitFor(() => expect(screen.getByText('Загрузка…')).toBeTruthy());

    // У инспектора нет key (RunsPage.tsx:954): инстанс тот же, состояние живёт.
    rerender({ run: run({ run_id: 'run-0002-bbbb' }) });
    await waitFor(() => expect(screen.queryByText('Загрузка…')).toBeNull());
    expect(screen.getByText('Показать ещё')).toBeTruthy();

    release(samplesData({ samples: page(50, 50), total: 295, hasMore: false }));
  });

  it('D7-F: ошибка догрузки видна на вкладке «Сэмплы», а не только на «Обзоре»', async () => {
    const loadSamples = jest.fn(async (_runId: string, request?: RunSamplesPage) => {
      if ((request?.offset ?? 0) === 0) {
        return samplesData({ samples: page(0, 50), total: 295, hasMore: true });
      }
      throw new Error('сервис недоступен');
    });
    renderInspector({ loadSamples });

    await openSamplesTab();
    await userEvent.click(await screen.findByText('Показать ещё'));

    expect(await screen.findByText('Не удалось догрузить сэмплы: сервис недоступен')).toBeTruthy();
    // Кнопка вернулась — но клик больше не «молчит».
    expect(screen.getByText('Показать ещё')).toBeTruthy();
  });
});
