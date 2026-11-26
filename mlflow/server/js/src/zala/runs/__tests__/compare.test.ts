/**
 * Сравнение прогонов — чистая логика (§3.8, T5).
 *
 * E-cases спеки `docs/specs/zala-runs-page.md` §4: E5 (штампы разошлись),
 * E6 (метрики нет у одного из прогонов), E7 (`insufficient_data`),
 * E19 (метрика без направления), E20 (CI пересекаются), E21 (равенство).
 * Плюс разбор сырых метрик MLflow (`zala.metric.*` / `zala.judge.*`) и
 * политика лотка (E13 — вытеснение самого старого).
 */
import { describe, it, expect } from '@jest/globals';

import type { CompareMetric, CompareRun, CompareStamp } from '../compare';
import {
  MAX_TRAY_RUNS,
  addToTray,
  compareRows,
  commonSections,
  conditionsDiff,
  delta,
  deltaArrow,
  deltaTone,
  directionOf,
  formatCompareValue,
  formatDelta,
  formatMetricValue,
  isBucketMetric,
  isRunFinal,
  isSignificant,
  removeFromTray,
  sectionOfMetric,
  toCompareRun,
  trayLabel,
  verdict,
} from '../compare';

const stamp = (overrides: Partial<CompareStamp> = {}): CompareStamp => ({
  dataset: 'nx-dataset',
  scoring: 'nx-scoring',
  judge: 'nx-judge',
  ground_truth: 'nx-gt',
  prompts: 'nx-prompts',
  judge_stamp: 'judge-stamp',
  ...overrides,
});

const metric = (
  name: string,
  value: number | null,
  ciLower: number | null = null,
  ciUpper: number | null = null,
  status = 'ok',
): CompareMetric => ({ name, value, ciLower, ciUpper, status });

const run = (overrides: Partial<CompareRun> = {}): CompareRun => ({
  runId: 'run-a',
  runName: 'run A',
  model: 'GLM',
  dataset: 'math_notools',
  status: 'FINISHED',
  stamp: stamp(),
  metrics: [],
  ...overrides,
});

describe('directionOf (E19 — метрика без направления)', () => {
  it('E19: незнакомая метрика — none, а не падение', () => {
    expect(directionOf('brand_new_metric')).toBe('none');
    expect(directionOf('')).toBe('none');
    expect(directionOf('pass@k')).toBe('none');
  });

  it('E19: направления из METRIC_DIRECTION §3.8', () => {
    expect(directionOf('pass_at_k')).toBe('up');
    expect(directionOf('judge_score')).toBe('up');
    expect(directionOf('steps_p95')).toBe('down');
    expect(directionOf('cost_per_solved_task')).toBe('down');
    expect(directionOf('tokens_total')).toBe('down');
    expect(directionOf('package_hallucination')).toBe('down');
  });

  it('R-14: детекторы — distinct растёт, повторы и ошибки формата падают', () => {
    expect(directionOf('distinct_2')).toBe('up');
    expect(directionOf('distinct_3')).toBe('up');
    expect(directionOf('seq_rep_2')).toBe('down');
    expect(directionOf('seq_rep_3')).toBe('down');
    expect(directionOf('json_format_error')).toBe('down');
    expect(directionOf('tool_call_format_error')).toBe('down');
  });

  it('D12: направления perf-метрик', () => {
    expect(directionOf('tokens_per_sec')).toBe('up');
    expect(directionOf('retry_rate')).toBe('down');
    expect(directionOf('calls_total')).toBe('none');
  });

  it('E19: префикс zala.metric./zala.judge. снимается', () => {
    expect(directionOf('zala.metric.pass_at_k')).toBe('up');
    expect(directionOf('zala.judge.judge_score')).toBe('up');
    expect(directionOf('zala.metric.latency_p95')).toBe('down');
  });

  it('E19: метрика без направления — дельта есть, чипа/тона нет', () => {
    const a = metric('brand_new_metric', 1);
    const b = metric('brand_new_metric', 3);
    expect(delta(a, b)).toBe(2);
    expect(deltaTone(a, delta(a, b))).toBe('none');
  });
});

describe('delta (Δ = B − A)', () => {
  it('Δ = B − A, а не наоборот', () => {
    expect(delta(metric('pass_at_k', 0.5), metric('pass_at_k', 0.7))).toBeCloseTo(0.2);
  });

  it('нет значения у одного из прогонов — дельты нет', () => {
    expect(delta(metric('pass_at_k', 0.5), metric('pass_at_k', null))).toBeNull();
    expect(delta(null, metric('pass_at_k', 0.5))).toBeNull();
  });

  it('направление задаёт тон: up растёт — лучше, down растёт — хуже', () => {
    const up = metric('pass_at_k', 0.5);
    const upB = metric('pass_at_k', 0.7);
    expect(deltaTone(up, delta(up, upB))).toBe('better');

    const down = metric('steps_p95', 10);
    const downB = metric('steps_p95', 8);
    expect(deltaTone(down, delta(down, downB))).toBe('better');
    expect(deltaTone(down, delta(down, metric('steps_p95', 12)))).toBe('worse');
  });

  it('Δ = 0 — «равно», а не «лучше»', () => {
    const a = metric('pass_at_k', 0.5);
    expect(deltaTone(a, delta(a, metric('pass_at_k', 0.5)))).toBe('equal');
  });
});

describe('isSignificant (E20 — значимость по непересечению CI)', () => {
  it('E20: CI пересекаются — не значимо, даже если Δ > 0', () => {
    const a = metric('pass_at_k', 0.5, 0.4, 0.6);
    const b = metric('pass_at_k', 0.6, 0.5, 0.7);
    expect(delta(a, b)).toBeGreaterThan(0);
    expect(isSignificant(a, b)).toBe(false);
  });

  it('E20: CI не пересекаются — значимо', () => {
    expect(isSignificant(metric('pass_at_k', 0.4, 0.3, 0.45), metric('pass_at_k', 0.7, 0.6, 0.8))).toBe(true);
  });

  it('E20: касание границ — это пересечение, не значимо', () => {
    expect(isSignificant(metric('pass_at_k', 0.4, 0.3, 0.5), metric('pass_at_k', 0.6, 0.5, 0.7))).toBe(false);
  });

  it('E20: нет CI или статус не ok — значимость не считается', () => {
    expect(isSignificant(metric('pass_at_k', 0.4), metric('pass_at_k', 0.7, 0.6, 0.8))).toBe(false);
    expect(
      isSignificant(metric('pass_at_k', 0.4, 0.3, 0.45), metric('pass_at_k', null, 0.6, 0.8, 'insufficient_data')),
    ).toBe(false);
  });

  it('E19: метрика без направления — значимость не считается', () => {
    expect(isSignificant(metric('brand_new_metric', 1, 0, 2), metric('brand_new_metric', 9, 8, 10))).toBe(false);
  });
});

describe('compareRows (E6 — метрика есть только у одного)', () => {
  it('E6: метрика, которой нет у B, в таблицу не попадает и считается скрытой', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.5), metric('exact_match', 0.9)] });
    const b = run({ runId: 'run-b', metrics: [metric('pass_at_k', 0.6)] });
    const result = compareRows(a, b);
    expect(result.rows.map((row) => row.name)).toEqual(['pass_at_k']);
    expect(result.hidden).toEqual(['exact_match']);
    expect(result.hiddenCount).toBe(1);
  });

  it('E6: метрика есть у B, нет у A — тоже скрыта', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.5)] });
    const b = run({ metrics: [metric('pass_at_k', 0.6), metric('judge_score', 0.8)] });
    const result = compareRows(a, b);
    expect(result.rows.map((row) => row.name)).toEqual(['pass_at_k']);
    expect(result.hiddenCount).toBe(1);
  });

  it('E6: метрика со статусом, но без значения у одного — строка остаётся (это E7)', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.5, 0.4, 0.6)] });
    const b = run({ metrics: [metric('pass_at_k', null, null, null, 'insufficient_data')] });
    const result = compareRows(a, b);
    expect(result.rows).toHaveLength(1);
    expect(result.hiddenCount).toBe(0);
    expect(result.rows[0].preliminary).toBe(true);
  });

  it('D3: пустая метрика у обоих — не строка и не «скрыто»', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.5), metric('compile_rate', null, null, null, 'not_applicable')] });
    const b = run({
      runId: 'run-b',
      metrics: [metric('pass_at_k', 0.6), metric('compile_rate', null, null, null, 'not_applicable')],
    });
    const result = compareRows(a, b);
    expect(result.rows.map((row) => row.name)).toEqual(['pass_at_k']);
    expect(result.hiddenCount).toBe(0);
  });

  it('секции §3.1: порядок фиксирован, «Прочее» последняя', () => {
    const a = run({
      metrics: [
        metric('brand_new_metric', 1),
        metric('steps_p95', 10),
        metric('pass_at_k', 0.5),
        metric('judge_score', 0.7),
      ],
    });
    const b = run({
      metrics: [
        metric('brand_new_metric', 2),
        metric('steps_p95', 9),
        metric('pass_at_k', 0.6),
        metric('judge_score', 0.8),
      ],
    });
    const result = compareRows(a, b);
    expect(result.sections.map((section) => section.name)).toEqual([
      'Качество ответа',
      'Судья',
      'Траектория',
      'Прочее',
    ]);
    expect(result.sections[result.sections.length - 1].rows.map((row) => row.name)).toEqual(['brand_new_metric']);
  });

  it('метрики без направления — в конце секции', () => {
    // `solved_rate` попадает в «Задачу» по шаблону `solved*`, но направления
    // у неё нет — она обязана идти после `task_completion_rate`.
    const a = run({ metrics: [metric('solved_rate', 1), metric('task_completion_rate', 0.5)] });
    const b = run({ metrics: [metric('solved_rate', 2), metric('task_completion_rate', 0.6)] });
    const task = compareRows(a, b).sections.find((section) => section.name === 'Задача');
    expect(task?.rows.map((row) => row.name)).toEqual(['task_completion_rate', 'solved_rate']);
  });

  it('E19: строка без направления помечена direction = none', () => {
    const a = run({ metrics: [metric('brand_new_metric', 1)] });
    const b = run({ metrics: [metric('brand_new_metric', 2)] });
    expect(compareRows(a, b).rows[0].direction).toBe('none');
  });
});

describe('conditionsDiff (E5 — штампы разошлись)', () => {
  it('E5: одинаковые штампы — сравнимо, различий нет', () => {
    const diff = conditionsDiff(stamp(), stamp());
    expect(diff.comparable).toBe(true);
    expect(diff.diffs).toEqual([]);
    expect(diff.judgeStampDiffers).toBe(false);
  });

  it('E5: разошлись prompts — поле в списке различий, сравнимость ложна', () => {
    const diff = conditionsDiff(stamp(), stamp({ prompts: 'other' }));
    expect(diff.comparable).toBe(false);
    expect(diff.diffs.map((item) => item.field)).toEqual(['prompts']);
    expect(diff.diffs[0].label).toBe('prompts');
  });

  it('E5: разошёлся судейский штамп — поле judge и флаг judgeStampDiffers', () => {
    const diff = conditionsDiff(stamp(), stamp({ judge_stamp: 'other' }));
    expect(diff.comparable).toBe(false);
    expect(diff.judgeStampDiffers).toBe(true);
    expect(diff.diffs.map((item) => item.field)).toEqual(['judge']);
  });

  it('E5: пустой тег против заполненного — тоже различие', () => {
    const diff = conditionsDiff(stamp({ scoring: null }), stamp({ scoring: 'nx-scoring' }));
    expect(diff.diffs.map((item) => item.field)).toEqual(['scoring']);
  });

  it('E5: оба пустых — не различие (старые прогоны без штампа)', () => {
    const diff = conditionsDiff(stamp({ judge: null }), stamp({ judge: null }));
    expect(diff.comparable).toBe(true);
  });

  it('E5: «только общее» оставляет производительность и стоимость', () => {
    const diff = conditionsDiff(stamp(), stamp({ prompts: 'other' }));
    const sections = commonSections(diff);
    expect(sections.has('Качество ответа')).toBe(false);
    expect(sections.has('Судья')).toBe(false);
    expect(sections.has('Производительность')).toBe(true);
    expect(sections.has('Стоимость')).toBe(true);
  });

  it('E5: разошёлся только судейский штамп — качество остаётся сравнимым', () => {
    const diff = conditionsDiff(stamp(), stamp({ judge_stamp: 'other' }));
    const sections = commonSections(diff);
    expect(sections.has('Судья')).toBe(false);
    expect(sections.has('Качество ответа')).toBe(true);
  });

  it('R-14: prompts diff скрывает «Язык»/«Детекторы», Performance/Cost остаются', () => {
    const diff = conditionsDiff(stamp(), stamp({ prompts: 'other' }));
    const sections = commonSections(diff);
    expect(sections.has('Язык')).toBe(false);
    expect(sections.has('Детекторы')).toBe(false);
    expect(sections.has('Производительность')).toBe(true);
    expect(sections.has('Стоимость')).toBe(true);
  });

  it('R-14: judge_stamp diff оставляет «Язык»/«Детекторы»', () => {
    const diff = conditionsDiff(stamp(), stamp({ judge_stamp: 'other' }));
    const sections = commonSections(diff);
    expect(sections.has('Язык')).toBe(true);
    expect(sections.has('Детекторы')).toBe(true);
  });
});

describe('verdict (E5, E7, E9, E20, E21)', () => {
  it('E21: равные значения — «различий нет», победителя нет', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.5, 0.4, 0.6)] });
    const b = run({ metrics: [metric('pass_at_k', 0.5, 0.4, 0.6)] });
    const result = verdict(a, b);
    expect(result.kind).toBe('equal');
    expect(result.winner).toBeNull();
    expect(result.metric).toBe('pass_at_k');
  });

  it('E20: CI пересекаются — вердикт без победителя', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.5, 0.4, 0.6)] });
    const b = run({ metrics: [metric('pass_at_k', 0.6, 0.5, 0.7)] });
    const result = verdict(a, b);
    expect(result.kind).toBe('not_significant');
    expect(result.winner).toBeNull();
    expect(result.significant).toBe(false);
  });

  it('значимая разница: up и Δ > 0 — лучше B', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] });
    const b = run({ metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)] });
    const result = verdict(a, b);
    expect(result.kind).toBe('winner');
    expect(result.winner).toBe('b');
    expect(result.significant).toBe(true);
    expect(result.delta).toBeCloseTo(0.3);
  });

  it('значимая разница: down и Δ > 0 — лучше A', () => {
    const a = run({ metrics: [metric('steps_p95', 8, 7, 9)] });
    const b = run({ metrics: [metric('steps_p95', 20, 18, 22)] });
    const result = verdict(a, b);
    expect(result.winner).toBe('a');
  });

  it('E7: insufficient_data в вердикт не идёт — берётся следующая метрика', () => {
    const a = run({
      metrics: [
        metric('pass_at_k', null, null, null, 'insufficient_data'),
        metric('task_completion_rate', 0.4, 0.3, 0.45),
      ],
    });
    const b = run({
      metrics: [
        metric('pass_at_k', null, null, null, 'insufficient_data'),
        metric('task_completion_rate', 0.8, 0.7, 0.9),
      ],
    });
    const result = verdict(a, b);
    expect(result.metric).toBe('task_completion_rate');
    expect(result.winner).toBe('b');
  });

  it('E7: все метрики предварительные — вердикт «мало данных»', () => {
    const a = run({ metrics: [metric('pass_at_k', null, null, null, 'insufficient_data')] });
    const b = run({ metrics: [metric('pass_at_k', null, null, null, 'insufficient_data')] });
    expect(verdict(a, b).kind).toBe('insufficient');
  });

  it('E5: штампы разошлись — вердикт «сравнимо только общее», числа справочные', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] });
    const b = run({
      stamp: stamp({ prompts: 'other' }),
      metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)],
    });
    const result = verdict(a, b);
    expect(result.kind).toBe('incomparable');
    expect(result.reference).toBe(true);
    expect(result.winner).toBeNull();
  });

  it('E9: идущий прогон — метрики предварительные, вердикта нет', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] });
    const b = run({ runId: 'run-b', status: 'RUNNING', metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)] });
    const rows = compareRows(a, b).rows;
    expect(rows[0].preliminary).toBe(true);
    expect(rows[0].significant).toBe(false);
    expect(verdict(a, b).kind).toBe('insufficient');
    expect(isRunFinal('FINISHED')).toBe(true);
    expect(isRunFinal('RUNNING')).toBe(false);
  });

  it('нет общих метрик — «нет данных»', () => {
    const a = run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] });
    const b = run({ metrics: [metric('exact_match', 0.7, 0.6, 0.8)] });
    expect(verdict(a, b).kind).toBe('no_data');
  });

  it('E27: при scorer_accuracy и exact_match ключевая — scorer_accuracy', () => {
    const a = run({
      metrics: [metric('exact_match', 0.4, 0.3, 0.45), metric('scorer_accuracy', 0.5, 0.4, 0.55)],
    });
    const b = run({
      metrics: [metric('exact_match', 0.7, 0.6, 0.8), metric('scorer_accuracy', 0.8, 0.7, 0.9)],
    });
    expect(verdict(a, b).metric).toBe('scorer_accuracy');
  });

  it('E27: exact_match — последняя в фолбэке по «Качеству ответа»', () => {
    const a = run({ metrics: [metric('exact_match', 0.4, 0.3, 0.45), metric('pass_k', 0.5, 0.4, 0.55)] });
    const b = run({ metrics: [metric('exact_match', 0.7, 0.6, 0.8), metric('pass_k', 0.8, 0.7, 0.9)] });
    expect(verdict(a, b).metric).toBe('pass_k');
  });
});

describe('toCompareRun (разбор сырых метрик MLflow)', () => {
  it('значение, CI и статус из zala.metric.*', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      runName: 'run 1',
      model: 'GLM',
      dataset: 'math_notools',
      status: 'FINISHED',
      metrics: {
        'zala.metric.pass_at_k': 0.5,
        'zala.metric.pass_at_k.ci_lower': 0.4,
        'zala.metric.pass_at_k.ci_upper': 0.6,
      },
      tags: { 'zala.metric.pass_at_k.status': 'ok' },
    });
    expect(parsed.metrics).toEqual([{ name: 'pass_at_k', value: 0.5, ciLower: 0.4, ciUpper: 0.6, status: 'ok' }]);
  });

  it('судейские метрики zala.judge.* тоже попадают в сравнение', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {
        'zala.judge.judge_score': 0.7,
        'zala.judge.judge_score.ci_lower': 0.6,
        'zala.judge.judge_score.ci_upper': 0.8,
      },
      tags: { 'zala.judge.judge_score.status': 'ok' },
    });
    expect(parsed.metrics.map((item) => item.name)).toEqual(['judge_score']);
  });

  it('E26: разбивка по каналам — отдельная метрика, служебные теги не теряются', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {
        'zala.metric.pass_at_k': 0.5,
        'zala.metric.pass_at_k.task_type.math': 0.9,
        'zala.metric.pass_at_k.ci_lower': 0.4,
      },
      tags: { 'zala.metric.pass_at_k.n': '12', 'zala.metric.pass_at_k.reason': 'few samples' },
    });
    expect(parsed.metrics.map((item) => item.name)).toEqual(['pass_at_k', 'pass_at_k.task_type.math']);
    expect(parsed.metrics[0].n).toBe('12');
    expect(parsed.metrics[0].reason).toBe('few samples');
    expect(parsed.metrics[1].value).toBe(0.9);
  });

  it('E25: inspect.* сохраняется с префиксом, per-sample шум скрыт', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {
        'inspect.accuracy': 0.72,
        'inspect.tokens.total_tokens': 1234,
        'inspect.sample.3f2a9c1e-0000-4000-8000-000000000000.score': 1,
        'inspect.sample.3f2a9c1e-0000-4000-8000-000000000000.tokens': 42,
        'zala.metric.pass_at_k': 0.5,
      },
    });
    expect(parsed.metrics.map((item) => item.name)).toEqual([
      'inspect.accuracy',
      'inspect.tokens.total_tokens',
      'pass_at_k',
    ]);
    expect(parsed.metrics.find((item) => item.name === 'inspect.accuracy')?.value).toBe(0.72);
  });

  it('метрика только со статусом (значения нет) не теряется', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {},
      tags: { 'zala.metric.pass_at_k.status': 'insufficient_data' },
    });
    expect(parsed.metrics).toEqual([
      { name: 'pass_at_k', value: null, ciLower: null, ciUpper: null, status: 'insufficient_data' },
    ]);
  });

  it('D3: not_applicable без значения не становится строкой с прочерком', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {},
      tags: {
        'zala.metric.compile_rate.status': 'not_applicable',
        'zala.metric.pass_at_k.status': 'ok',
      },
    });
    expect(parsed.metrics.map((item) => item.name)).toEqual([]);
  });

  it('D5: zala.perf.* читается с тем же снятием префикса', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {
        'zala.perf.latency_p50': 1.25,
        'zala.perf.tokens_per_sec': 42,
        'zala.perf.retry_rate': 0.1,
      },
      tags: { 'zala.perf.latency_p50.status': 'ok' },
    });
    expect(parsed.metrics.map((item) => item.name)).toEqual(['latency_p50', 'retry_rate', 'tokens_per_sec']);
    expect(parsed.metrics.find((item) => item.name === 'latency_p50')?.value).toBe(1.25);
  });

  it('E26: bucket-разрезы сохраняются отдельными метриками', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {
        'zala.perf.latency_p50': 1.25,
        'zala.perf.latency_p50_bucket_0_50k': 1.25,
        'zala.perf.calls_total_bucket_300k_plus': 3,
      },
      tags: {
        'zala.perf.latency_p50_bucket_0_50k.status': 'ok',
        'zala.perf.calls_total_bucket_300k_plus.status': 'insufficient_data',
      },
    });
    expect(parsed.metrics.map((item) => item.name)).toEqual([
      'calls_total_bucket_300k_plus',
      'latency_p50',
      'latency_p50_bucket_0_50k',
    ]);
    expect(parsed.metrics.find((item) => item.name === 'latency_p50_bucket_0_50k')?.value).toBe(1.25);
    expect(isBucketMetric('zala.perf.latency_p50_bucket_0_50k')).toBe(true);
    expect(isBucketMetric('latency_p50')).toBe(false);
  });

  it('штамп читается из тегов zala.nx.*', () => {
    const parsed = toCompareRun({
      runId: 'r1',
      metrics: {},
      tags: {
        'zala.nx.dataset': 'd',
        'zala.nx.scoring': 's',
        'zala.nx.judge': 'j',
        'zala.nx.ground_truth': 'g',
        'zala.nx.prompts': 'p',
        'zala.judge.stamp': 'js',
      },
    });
    expect(parsed.stamp).toEqual({
      dataset: 'd',
      scoring: 's',
      judge: 'j',
      ground_truth: 'g',
      prompts: 'p',
      judge_stamp: 'js',
    });
  });
});

describe('лоток (E13 — переполнение)', () => {
  const r = (id: string) => run({ runId: id, runName: id });

  it('E13: четвёртый прогон вытесняет самый старый', () => {
    let tray: CompareRun[] = [];
    ['a', 'b', 'c', 'd'].forEach((id) => {
      tray = addToTray(tray, r(id));
    });
    expect(tray.map((item) => item.runId)).toEqual(['b', 'c', 'd']);
  });

  it('E13: лоток не больше MAX_TRAY_RUNS', () => {
    let tray: CompareRun[] = [];
    ['a', 'b', 'c', 'd', 'e'].forEach((id) => {
      tray = addToTray(tray, r(id));
    });
    expect(tray).toHaveLength(MAX_TRAY_RUNS);
    expect(MAX_TRAY_RUNS).toBe(3);
  });

  it('повторное добавление не дублирует прогон', () => {
    const tray = addToTray(addToTray([], r('a')), r('a'));
    expect(tray.map((item) => item.runId)).toEqual(['a']);
  });

  it('чипы A/B/C по порядку', () => {
    expect(trayLabel(0)).toBe('A');
    expect(trayLabel(1)).toBe('B');
    expect(trayLabel(2)).toBe('C');
  });

  it('удаление по runId', () => {
    const tray = removeFromTray([r('a'), r('b')], 'a');
    expect(tray.map((item) => item.runId)).toEqual(['b']);
  });
});

describe('форматирование', () => {
  it('значение: 4 значащих, прочерк для пустого', () => {
    expect(formatMetricValue(0.123456)).toBe('0.1235');
    expect(formatMetricValue(12)).toBe('12');
    expect(formatMetricValue(null)).toBe('—');
    expect(formatMetricValue(Number.NaN)).toBe('—');
  });

  it('дельта со знаком', () => {
    expect(formatDelta(0.2)).toBe('+0.2');
    expect(formatDelta(-0.2)).toBe('-0.2');
    expect(formatDelta(0)).toBe('0');
    expect(formatDelta(null)).toBe('—');
  });

  it('D9: insufficient_data — «мало данных: n из порога», а не прочерк', () => {
    expect(formatCompareValue(metric('pass_at_k', null, null, null, 'insufficient_data'))).toBe('мало данных');
    expect(
      formatCompareValue({ ...metric('pass_at_k', null, null, null, 'insufficient_data'), n: '3' }),
    ).toBe('мало данных: 3 из 5');
    expect(formatCompareValue(metric('pass_at_k', 0.5))).toBe('0.5');
  });

  it('D10: стрелка по знаку дельты, а не по тону', () => {
    expect(deltaArrow(-1.406)).toBe('↓');
    expect(deltaArrow(1.406)).toBe('↑');
    expect(deltaArrow(0)).toBe('=');
    expect(deltaArrow(null)).toBe('=');
  });
});

describe('R-14: секция «Детекторы»', () => {
  const DETECTOR_METRICS = [
    'package_hallucination',
    'distinct_2',
    'distinct_3',
    'seq_rep_2',
    'seq_rep_3',
    'json_format_error',
    'tool_call_format_error',
  ];

  it('package_hallucination и шесть счётчиков — в «Детекторах»', () => {
    DETECTOR_METRICS.forEach((name) => expect(sectionOfMetric(name)).toBe('Детекторы'));
  });

  it('внутри секции — порядок реестра, «Детекторы» перед «Прочим»', () => {
    const shuffled = [
      'tool_call_format_error',
      'seq_rep_3',
      'package_hallucination',
      'json_format_error',
      'distinct_3',
      'seq_rep_2',
      'distinct_2',
    ];
    const a = run({ metrics: shuffled.map((name) => metric(name, 1)) });
    const b = run({ runId: 'run-b', metrics: shuffled.map((name) => metric(name, 2)) });
    const result = compareRows(a, b);
    expect(result.sections.map((section) => section.name)).toEqual(['Детекторы']);
    expect(result.sections[0].rows.map((row) => row.name)).toEqual(DETECTOR_METRICS);
  });

  it('«Детекторы» идут перед «Прочим»', () => {
    const a = run({ metrics: [metric('brand_new_metric', 1), metric('package_hallucination', 0.1)] });
    const b = run({
      runId: 'run-b',
      metrics: [metric('brand_new_metric', 2), metric('package_hallucination', 0.2)],
    });
    expect(compareRows(a, b).sections.map((section) => section.name)).toEqual(['Детекторы', 'Прочее']);
  });
});

describe('sectionOfMetric (§3.1)', () => {
  it('секции по фактическим именам', () => {
    expect(sectionOfMetric('pass_at_k')).toBe('Качество ответа');
    expect(sectionOfMetric('judge_score')).toBe('Судья');
    expect(sectionOfMetric('steps_p95')).toBe('Траектория');
    expect(sectionOfMetric('task_completion_rate')).toBe('Задача');
    expect(sectionOfMetric('latency_p95')).toBe('Производительность');
    expect(sectionOfMetric('cost_per_solved_task')).toBe('Стоимость');
    expect(sectionOfMetric('inspect.accuracy')).toBe('Inspect');
    expect(sectionOfMetric('inspect.tokens.total_tokens')).toBe('Inspect');
    expect(sectionOfMetric('delta_ru_en')).toBe('Язык');
    expect(sectionOfMetric('package_hallucination')).toBe('Детекторы');
    expect(sectionOfMetric('brand_new_metric')).toBe('Прочее');
  });

  it('E26: разрез определяется по базовому имени, а не уезжает в «Прочее»', () => {
    expect(sectionOfMetric('zala.metric.exact_match.task_type.factuality')).toBe('Качество ответа');
    expect(sectionOfMetric('zala.perf.latency_p50_bucket_0_50k')).toBe('Производительность');
    expect(sectionOfMetric('zala.perf.calls_total')).toBe('Производительность');
    expect(sectionOfMetric('zala.perf.tokens_per_sec')).toBe('Производительность');
  });
});
