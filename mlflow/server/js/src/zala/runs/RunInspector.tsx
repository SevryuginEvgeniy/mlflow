/**
 * ZALABench — инспектор прогона (§3.6 спеки `zala-runs-page`).
 *
 * Правый пояс страницы `/#/zala`: шапка с переименованием, вердикт-полоса,
 * вкладки (Обзор · Метрики · Сэмплы · Судья), секции по ФАКТИЧЕСКИМ метрикам
 * прогона и 10 последних сэмплов ЗАГРУЖЕННОЙ страницы (не всего прогона).
 * Вкладка «Сэмплы» показывает страницу сэмплов и долистывает её (D7-36, D7-F).
 *
 * Типа прогона нет (§3.1): секция рисуется, только если у прогона есть хоть
 * одна её метрика; пустые секции не рисуются вовсе, незнакомая метрика
 * уходит в «Прочее». Раскладка повторяет `metrics/sections.py` (T1) на
 * клиенте — источник истины там, здесь только отображение.
 *
 * Данные:
 * - метрики — все метрики рана из MLflow `runs/get` (`zala.metric.*`,
 *   `zala.judge.*`, `zala.perf.*`, `inspect.*` и разрезы); artifact
 *   `metrics.json` через `fetchMetricsJson` (`api.ts`) обогащает их
 *   `value`/`ci`/`n`/`status` (§3.6, ревизия 2026-11-04);
 * - сэмплы — `GET /runs/{run_id}/samples` через `fetchRunSamples` (`runsApi.ts`);
 *   у идущего прогона они не запрашиваются, `pending` показывается сообщением
 *   (Ф11 §4.1);
 * - переименование — `PATCH /runs/{run_id}` через `renameRun` (`jobsApi.ts`),
 *   логика повторяет `ZalaPage.tsx:1790-1900` (Enter — сохранить, Esc — отмена).
 *
 * Токены — только `useDesignSystemTheme()` (GOTCHAS п.199), `componentId` —
 * литералами (п.201/202), числа терпят `string | null | undefined` (п.107).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  DropdownMenu,
  Input,
  PencilIcon,
  Spinner,
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { getAjaxUrl } from '../../common/utils/FetchUtils';
import { fetchMetricsJson } from '../api';
import { getGroup, renameRun } from '../jobsApi';
import type { ZalaGroup } from '../jobsApi';
import { SAMPLES_PAGE_SIZE, fetchRunSamples } from './runsApi';
import type { RunRowData, RunSampleData, RunSamplesData, RunSamplesPage } from './runsApi';
import { toCompareRun } from './compare';
import { JudgeModal } from './JudgeModal';
import { SamplesTable } from './SamplesTable';
import type { CompareMetric } from './compare';

/**
 * Строка прогона (§3.2) — тип T3 из `runsApi.ts` (там он `RunRowData`).
 *
 * Своей копии не держим: `GET /runs/{id}` отдаёт ровно эти поля, и
 * расхождение типов между списком и инспектором — дефект интеграции.
 */
export type RunRow = RunRowData;

/** Одна метрика прогона: значение, CI, n и статус (§3.1, §3.8). */
export interface RunMetric {
  /** Имя без префикса `zala.metric.` (`pass_at_k`, `judge_score`, …). */
  name: string;
  value: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  n: number | null;
  /** `ok` / `insufficient_data` / `not_applicable` / `error`. */
  status: string;
  /** Причина не-ok статуса: тег `zala.metric.<name>.reason` или `metrics.json` (§3.6, E29). */
  reason?: string | null;
}

/** Порог `n`, ниже которого агрегат не публикуется (`metrics/ci.py:26`). */
export const MIN_N = 5;

/** Секция для метрик вне таблицы §3.1. */
export const OTHER_SECTION = 'Прочее';

/**
 * Порядок секций фиксирован §3.1; «Прочее» — всегда последняя. Guard:
 * `RunInspector.test.tsx` сверяет имена/порядок с `SECTION_ORDER` из `compare.ts`.
 */
export const METRIC_SECTIONS: ReadonlyArray<{ name: string; patterns: readonly string[] }> = [
  {
    name: 'Качество ответа',
    patterns: ['pass_at_k', 'pass_k', 'exact_match', 'scorer_accuracy', 'compile_rate'],
  },
  { name: 'Судья', patterns: ['judge_score', 'judge_*', 'judge_single.*', 'judge_pairwise.*'] },
  {
    name: 'Траектория',
    patterns: ['tool_call_accuracy', 'steps_median', 'steps_p95', 'redundant_calls'],
  },
  { name: 'Задача', patterns: ['task_completion_rate', 'solved*'] },
  {
    name: 'Производительность',
    patterns: ['latency_*', 'tokens_*', 'retry_rate', 'queue_wait_s', 'calls_total', 'tokens_per_sec'],
  },
  { name: 'Стоимость', patterns: ['cost_per_solved_task', 'chain_cost'] },
  { name: 'Inspect', patterns: ['inspect.*'] },
  { name: 'Язык', patterns: ['delta_ru_en'] },
  {
    name: 'Детекторы',
    patterns: [
      'package_hallucination',
      'distinct_2',
      'distinct_3',
      'seq_rep_2',
      'seq_rep_3',
      'json_format_error',
      'tool_call_format_error',
    ],
  },
  { name: OTHER_SECTION, patterns: [] },
];

/**
 * Порядок метрик внутри секции — порядок `default_registry().names`
 * (`metrics/registry.py`), а не алфавит (GOTCHAS п.30). Guard:
 * `RunInspector.test.tsx` сверяет его с `METRIC_ORDER` из `compare.ts`.
 */
export const REGISTRY_ORDER: readonly string[] = [
  'exact_match',
  'scorer_accuracy',
  'compile_rate',
  'package_hallucination',
  'distinct_2',
  'distinct_3',
  'seq_rep_2',
  'seq_rep_3',
  'json_format_error',
  'tool_call_format_error',
  'cost_per_solved_task',
  'pass_at_k',
  'pass_k',
  'task_completion_rate',
  'tool_call_accuracy',
  'steps_median',
  'steps_p95',
  'redundant_calls',
  'chain_cost',
];

/** Префикс наших метрик в MLflow (`metrics/publish.py:32`). */
const METRIC_PREFIX = 'zala.metric.';

/** Префикс судейских метрик (`judge/publish.py`). */
const JUDGE_PREFIX = 'zala.judge.';

/** Префикс метрик производительности (`runner/perf.py`). */
const PERF_PREFIX = 'zala.perf.';

/** Per-sample шум Inspect (`inspect.sample.<uuid>.*`) — не агрегат прогона. */
const INSPECT_SAMPLE_PREFIX = 'inspect.sample.';

/** Маркер разреза по каналам: разрез — отдельная строка своей секции. */
const TASK_TYPE_MARKER = '.task_type.';

/** Маркер bucket-разреза `zala.perf.*` — разрез по размеру контекста. */
const BUCKET_MARKER = '_bucket_';

/**
 * Снимает префикс `zala.metric.` / `zala.judge.` / `zala.perf.`; не-строка и пустое дают `''`.
 *
 * `inspect.` не срезается: это имя метрики Inspect как есть (§3.1).
 */
export const stripMetricPrefix = (metricName: string): string => {
  if (typeof metricName !== 'string') {
    return '';
  }
  const name = metricName.trim();
  if (name.startsWith(METRIC_PREFIX)) {
    return name.slice(METRIC_PREFIX.length);
  }
  if (name.startsWith(JUDGE_PREFIX)) {
    return name.slice(JUDGE_PREFIX.length);
  }
  if (name.startsWith(PERF_PREFIX)) {
    return name.slice(PERF_PREFIX.length);
  }
  return name;
};

/** Базовое имя: срез разреза `.task_type.<channel>` / `_bucket_*` (§3.1). */
export const baseMetricName = (metricName: string): string => {
  const name = stripMetricPrefix(metricName);
  const cuts = [name.indexOf(TASK_TYPE_MARKER), name.indexOf(BUCKET_MARKER)].filter((index) => index >= 0);
  return cuts.length === 0 ? name : name.slice(0, Math.min(...cuts));
};

/** Шаблон секции: `*` — хвост-подстановка (как `_matches` в `sections.py`). */
const matchesPattern = (name: string, pattern: string): boolean =>
  pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern;

/** Имя секции для метрики; незнакомая — «Прочее» (§3.1). */
export const sectionOfMetric = (metricName: string): string => {
  const name = baseMetricName(metricName);
  for (const section of METRIC_SECTIONS) {
    if (section.patterns.some((pattern) => matchesPattern(name, pattern))) {
      return section.name;
    }
  }
  return OTHER_SECTION;
};

/** Группа секций: имя и метрики в порядке реестра. */
export interface MetricSection {
  section: string;
  metrics: RunMetric[];
}

/**
 * Раскладывает фактические метрики по секциям §3.1.
 *
 * Пустые секции в результат не попадают; внутри секции — порядок реестра,
 * метрики вне реестра идут после них в порядке появления. Разрезы
 * `.task_type.<channel>` / `_bucket_*` — отдельные строки и стоят сразу за
 * своей базовой метрикой. Дубликаты имён схлопываются (первое вхождение).
 */
export const groupMetricsBySection = (metrics: readonly RunMetric[]): MetricSection[] => {
  const registryIndex = new Map<string, number>(REGISTRY_ORDER.map((name, index) => [name, index]));
  const buckets = new Map<string, RunMetric[]>();
  const seen = new Set<string>();
  const appearance = new Map<string, number>();
  metrics.forEach((metric) => {
    const name = stripMetricPrefix(metric.name);
    if (!name || seen.has(name)) {
      return;
    }
    seen.add(name);
    appearance.set(name, appearance.size);
    const section = sectionOfMetric(name);
    const bucket = buckets.get(section);
    if (bucket) {
      bucket.push({ ...metric, name });
    } else {
      buckets.set(section, [{ ...metric, name }]);
    }
  });

  // Реестровый индекс базового имени: разрез наследует место своей метрики.
  const rank = (name: string): number => registryIndex.get(baseMetricName(name)) ?? REGISTRY_ORDER.length;
  const grouped: MetricSection[] = [];
  METRIC_SECTIONS.forEach(({ name: section }) => {
    const members = buckets.get(section);
    if (!members || members.length === 0) {
      return;
    }
    members.sort((left, right) => {
      const byRank = rank(left.name) - rank(right.name);
      if (byRank !== 0) {
        return byRank;
      }
      const leftBase = baseMetricName(left.name);
      const rightBase = baseMetricName(right.name);
      if (leftBase !== rightBase) {
        return (appearance.get(leftBase) ?? 0) - (appearance.get(rightBase) ?? 0);
      }
      // Одна базовая метрика: сначала она сама, затем её разрезы.
      const leftBreakdown = left.name === leftBase ? 0 : 1;
      const rightBreakdown = right.name === rightBase ? 0 : 1;
      if (leftBreakdown !== rightBreakdown) {
        return leftBreakdown - rightBreakdown;
      }
      return (appearance.get(left.name) ?? 0) - (appearance.get(right.name) ?? 0);
    });
    grouped.push({ section, metrics: members });
  });
  return grouped;
};

/** Число или `null`: строки `"NaN"`/мусор из API не роняют вкладку (п.107). */
const toFiniteNumber = (raw: unknown): number | null => {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

/** Компактный вывод числа (без хвостовых нулей); нечисло — пустая строка. */
export const formatMetricNumber = (value: unknown): string => {
  const numeric = toFiniteNumber(value);
  if (numeric === null) {
    return '';
  }
  return String(Number(numeric.toFixed(4)));
};

/**
 * Число метрики для экрана (§3.6, D2): 2 знака при |v| < 1, иначе 1 знак.
 *
 * Никаких `0.13333333333333333`: значение и границы CI печатаются одинаково.
 */
export const formatMetricValue = (value: unknown): string => {
  const numeric = toFiniteNumber(value);
  if (numeric === null) {
    return '';
  }
  return numeric.toFixed(Math.abs(numeric) < 1 ? 2 : 1);
};

/** Причина статуса из тега `<metric>.reason` — человеческим текстом (E29). */
export const reasonText = (reason: string | null | undefined): string | null => {
  const raw = (reason ?? '').trim();
  if (!raw) {
    return null;
  }
  if (raw === 'no_solved_samples') {
    return 'нет решённых задач';
  }
  if (raw === 'no_tool_calls') {
    return 'нет вызовов инструментов';
  }
  if (raw === 'no_task_with_n_ge_k') {
    return 'нет задач с n ≥ k';
  }
  if (raw === 'no_samples') {
    return 'нет сэмплов';
  }
  if (raw === 'no_scored_samples') {
    return 'нет оценённых сэмплов';
  }
  const threshold = /^n=(\d+)\s*<\s*min_n=(\d+)$/.exec(raw);
  if (threshold) {
    return `мало данных: ${threshold[1]} из ${threshold[2]}`;
  }
  return raw;
};

/** Метрика «есть на экране»: значение или явный `insufficient_data`. */
export const isMetricVisible = (metric: RunMetric): boolean =>
  metric.status === 'insufficient_data' || toFiniteNumber(metric.value) !== null;

/** Ровно ноль — такая метрика скрывается переключателем «Скрыть нулевые» (E30). */
export const isZeroMetric = (metric: RunMetric): boolean => toFiniteNumber(metric.value) === 0;

/** Разрез `.task_type.<channel>` / `_bucket_*` — сворачивается под базовой метрикой (D10). */
export const isBreakdownMetric = (metricName: string): boolean => {
  const name = stripMetricPrefix(metricName);
  return name.includes(TASK_TYPE_MARKER) || name.includes(BUCKET_MARKER);
};

/** Текст значения: причина статуса, число либо «мало данных: n из порога» (§3.6, E29). */
export const metricValueText = (metric: RunMetric): string => {
  if (metric.status === 'insufficient_data') {
    const reason = reasonText(metric.reason);
    if (reason) {
      return reason;
    }
    const n = toFiniteNumber(metric.n);
    return n === null ? 'мало данных' : `мало данных: ${n} из ${MIN_N}`;
  }
  return formatMetricValue(metric.value);
};

/** Границы CI текстом `0.13–0.60`; `null`, если хоть одной нет. */
export const metricCiText = (metric: RunMetric): string | null => {
  const lower = toFiniteNumber(metric.ciLower);
  const upper = toFiniteNumber(metric.ciUpper);
  if (lower === null || upper === null) {
    return null;
  }
  return `${formatMetricValue(lower)}–${formatMetricValue(upper)}`;
};

/** Полоса метрики: заливка значения и отрезок CI в процентах шкалы. */
/**
 * Верхняя граница шкалы метрики; `null` — метрика без границы.
 *
 * Полоса имеет смысл только там, где значение нормировано: доля 0..1 или
 * оценка судьи 0..10. У `tokens_total`, `latency_p95`, `cost_per_solved_task`
 * границы нет — рисовать полосу от произвольного максимума значит врать
 * (раньше масштаб брался от самого значения, и любая метрика была «полной»).
 */
export const metricDomain = (metricName: string): number | null => {
  const name = baseMetricName(metricName);
  if (name === 'judge_score' || name.startsWith('judge_')) {
    return 10;
  }
  // `inspect.accuracy` и `inspect.task.<task>.<scorer>.accuracy` — доля 0..1.
  if (name === 'inspect.accuracy' || name.endsWith('.accuracy')) {
    return 1;
  }
  const bounded = [
    'exact_match',
    'scorer_accuracy',
    'pass_at_k',
    'pass_k',
    'compile_rate',
    'task_completion_rate',
    'tool_call_accuracy',
    'retry_rate',
    'package_hallucination',
  ];
  return bounded.includes(name) ? 1 : null;
};

/** Полоса метрики: заливка значения и отрезок CI в процентах шкалы. */
export const metricBar = (metric: RunMetric): { fill: number; ciStart: number | null; ciEnd: number | null } | null => {
  const value = toFiniteNumber(metric.value);
  const domain = metricDomain(metric.name);
  if (value === null || domain === null) {
    return null;
  }
  const lower = toFiniteNumber(metric.ciLower);
  const upper = toFiniteNumber(metric.ciUpper);
  const percent = (raw: number): number =>
    Math.round(Math.max(0, Math.min(100, (Math.abs(raw) / domain) * 100)) * 100) / 100;
  return {
    fill: percent(value),
    ciStart: lower === null ? null : percent(lower),
    ciEnd: upper === null ? null : percent(upper),
  };
};

/** Три первые доступные метрики для вердикт-полосы (§3.6). */
export const verdictMetrics = (metrics: readonly RunMetric[], limit = 3): RunMetric[] => {
  const visible = metrics.filter(isMetricVisible);
  return groupMetricsBySection(visible)
    .flatMap((group) => group.metrics)
    .slice(0, limit);
};

/**
 * Метрики из artifact `metrics.json`.
 *
 * `metrics` — агрегат реестра, `judge.metrics` — судейские агрегаты
 * (`judge/publish.py:750-766`). Вложенный `by_channel` не разбираем: разрезы
 * приходят плоскими ключами сырого рана (`<name>.task_type.<channel>`) и
 * попадают на экран оттуда (§3.1).
 */
export const metricsFromReport = (report: unknown): RunMetric[] => {
  const payload = (report ?? {}) as Record<string, unknown>;
  const entries: unknown[] = [];
  if (Array.isArray(payload['metrics'])) {
    entries.push(...(payload['metrics'] as unknown[]));
  }
  const judge = payload['judge'];
  if (judge && typeof judge === 'object' && Array.isArray((judge as Record<string, unknown>)['metrics'])) {
    entries.push(...((judge as Record<string, unknown>)['metrics'] as unknown[]));
  }
  const metrics: RunMetric[] = [];
  entries.forEach((entry) => {
    if (!entry || typeof entry !== 'object') {
      return;
    }
    const raw = entry as Record<string, unknown>;
    const name = stripMetricPrefix(typeof raw['name'] === 'string' ? raw['name'] : '');
    if (!name || name.startsWith(INSPECT_SAMPLE_PREFIX)) {
      return;
    }
    const ci = Array.isArray(raw['ci']) ? (raw['ci'] as unknown[]) : [];
    metrics.push({
      name,
      value: toFiniteNumber(raw['value']),
      ciLower: toFiniteNumber(ci[0]),
      ciUpper: toFiniteNumber(ci[1]),
      n: toFiniteNumber(raw['n']),
      status: typeof raw['status'] === 'string' && raw['status'] ? raw['status'] : 'ok',
      reason: typeof raw['reason'] === 'string' && raw['reason'] ? raw['reason'] : null,
    });
  });
  return metrics;
};

/** MLflow REST: прогон целиком — источник `zala.perf.*` (D5). */
const MLFLOW_RUN_GET = 'ajax-api/2.0/mlflow/runs/get';

/** Ответ `runs/get` — только используемые поля. */
interface MlflowRunPayload {
  run?: {
    data?: {
      /** `value` — число, но `NaN`/`Infinity` сервер отдаёт строкой (GOTCHAS п.107). */
      metrics?: Array<{ key: string; value: number | string }>;
      tags?: Array<{ key: string; value: string }>;
    };
  };
}

/** Приводит значение метрики к числу; `NaN` остаётся `NaN`, мусор — `undefined`. */
const toRawMetricNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isNaN(parsed) && value.trim().toLowerCase() !== 'nan') {
      return undefined;
    }
    return parsed;
  }
  return undefined;
};

/** `CompareMetric` → `RunMetric` (n приходит строкой из тега). */
const toRunMetric = (metric: CompareMetric): RunMetric => ({
  name: metric.name,
  value: metric.value,
  ciLower: metric.ciLower,
  ciUpper: metric.ciUpper,
  n: metric.n === null || metric.n === undefined ? null : toFiniteNumber(metric.n),
  status: metric.status || 'ok',
  reason: metric.reason ?? null,
});

/**
 * Метрики производительности из MLflow `runs/get`.
 *
 * `metrics.json` пишет только реестр (`metrics/report.py`), а `zala.perf.*`,
 * `inspect.*` и разрезы публикуются отдельно — без этого запроса их нет ни
 * в инспекторе, ни в вердикте (D5, §3.6). Ошибка сети не роняет инспектор:
 * тогда единственным источником остаётся artifact.
 */
const loadRawRunMetrics = async (runId: string): Promise<RunMetric[]> => {
  try {
    const response = await fetch(`${getAjaxUrl(MLFLOW_RUN_GET)}?run_id=${encodeURIComponent(runId)}`);
    if (!response.ok) {
      return [];
    }
    const payload = (await response.json()) as MlflowRunPayload;
    const metrics: Record<string, number> = {};
    (payload.run?.data?.metrics ?? []).forEach(({ key, value }) => {
      const parsed = toRawMetricNumber(value);
      if (parsed !== undefined) {
        metrics[key] = parsed;
      }
    });
    const tags: Record<string, string> = {};
    (payload.run?.data?.tags ?? []).forEach(({ key, value }) => {
      tags[key] = value;
    });
    return toCompareRun({ runId, metrics, tags }).metrics.map(toRunMetric);
  } catch {
    return [];
  }
};

/**
 * Слияние сырого рана с artifact (§3.6, ревизия 2026-11-04).
 *
 * Наличие метрики определяет сырой ран (`runs/get`): в нём есть `inspect.*`,
 * разрезы и `zala.perf.*`, которых в `metrics.json` нет. Artifact обогащает
 * value/CI/n/status. Если `runs/get` недоступен, artifact остаётся
 * единственным источником; метрики, которых нет в ране, но есть в artifact,
 * добавляются в конце — иначе судейские агрегаты пропали бы при сбое сети.
 */
export const mergeMetrics = (raw: readonly RunMetric[], artifact: readonly RunMetric[]): RunMetric[] => {
  const artifactByName = new Map(artifact.map((metric) => [metric.name, metric]));
  const merged = raw.map((metric) => {
    const rich = artifactByName.get(metric.name);
    if (!rich) {
      return metric;
    }
    return {
      name: metric.name,
      value: rich.value ?? metric.value,
      ciLower: rich.ciLower ?? metric.ciLower,
      ciUpper: rich.ciUpper ?? metric.ciUpper,
      n: rich.n ?? metric.n,
      status: rich.status || metric.status,
      reason: rich.reason ?? metric.reason ?? null,
    };
  });
  const rawNames = new Set(raw.map((metric) => metric.name));
  return [...merged, ...artifact.filter((metric) => !rawNames.has(metric.name))];
};

/** Загрузчик метрик по умолчанию: сырой ран + обогащение из `metrics.json`. */
const loadMetricsFromArtifact = async (runId: string): Promise<RunMetric[]> => {
  const [report, raw] = await Promise.all([fetchMetricsJson(runId), loadRawRunMetrics(runId)]);
  return mergeMetrics(raw, metricsFromReport(report));
};

/**
 * Загрузчик сэмплов по умолчанию: `GET /runs/{run_id}/samples` (Ф11 §2.1).
 *
 * Возвращает не только сэмплы, но и `pending`: у идущего прогона `.eval` ещё
 * не залит, и это не ошибка.
 */
const loadSamplesFromService = (runId: string, page?: RunSamplesPage): Promise<RunSamplesData> =>
  fetchRunSamples(runId, page);

/** Загрузчик группы по умолчанию: `GET /groups/{group_id}`. */
const loadGroupFromService = (groupId: string): Promise<ZalaGroup> => getGroup(groupId);

/** Дата прогона: `04.11.2026 09:14`; битое время — прочерк. */
export const formatRunTime = (ms: number): string => {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
};

/** Цвет тега статуса прогона (только штатные цвета DS). */
const statusTagColor = (status: string): 'lime' | 'coral' | 'indigo' | undefined => {
  if (status === 'FINISHED') {
    return 'lime';
  }
  if (status === 'FAILED') {
    return 'coral';
  }
  if (status === 'RUNNING') {
    return 'indigo';
  }
  return undefined;
};

/** Вкладки инспектора (§3.6). */
type InspectorTab = 'overview' | 'metrics' | 'samples' | 'judge';

const TABS: ReadonlyArray<{ id: InspectorTab; label: string; componentId: string }> = [
  { id: 'overview', label: 'Обзор', componentId: 'zala.run.inspector.tab.overview' },
  { id: 'metrics', label: 'Метрики', componentId: 'zala.run.inspector.tab.metrics' },
  { id: 'samples', label: 'Сэмплы', componentId: 'zala.run.inspector.tab.samples' },
  { id: 'judge', label: 'Судья', componentId: 'zala.run.inspector.tab.judge' },
];

/** Сколько последних сэмплов показывает «Обзор» (§3.6). */
export const SAMPLES_PREVIEW = 10;

/**
 * Ф11 §4.1: сэмплов ещё нет — прогон идёт или сервис ответил `pending`.
 *
 * Одно сообщение на оба случая: `pending` оставлен для обратной совместимости
 * со старым сервисом, который отдавал 404 на идущем прогоне.
 */
export const SAMPLES_PENDING_TEXT = 'Прогон ещё идёт — сэмплы появятся после завершения';

export interface RunInspectorProps {
  /** Строка прогона (§3.2). */
  run: RunRow;
  /**
   * Bearer-токен сервиса для переименования (`PATCH /runs/{id}`).
   *
   * Читает его родитель (страница держит токен в состоянии): прямой
   * `sessionStorage` в новом файле ловится `@databricks/no-direct-storage`
   * (GOTCHAS п.207 — новых ошибок линта не добавляем).
   */
  apiToken?: string;
  /** «Сравнить»: положить прогон в лоток сравнения. */
  onCompare?: (runId: string) => void;
  /** «Открыть все» в блоке сэмплов. */
  onOpenSamples?: (runId: string) => void;
  /** «Открыть прогресс» для идущего прогона (E9). */
  onOpenProgress?: (runId: string) => void;
  /** «Открыть группу» для составного прогона (E10). */
  onOpenGroup?: (groupId: string) => void;
  /** «Дозапустить сэмплы» при `insufficient_data` (E7). */
  onRestartSamples?: (runId: string) => void;
  /** Имя изменилось после переименования — родитель обновляет список. */
  onRenamed?: (runId: string, runName: string) => void;
  /** Инжекция загрузчиков (тесты); по умолчанию — artifact/сервис. */
  loadMetrics?: (runId: string) => Promise<RunMetric[]>;
  /** D7-F: загрузчик страницы сэмплов; `page` — `limit`/`offset` (D7-36). */
  loadSamples?: (runId: string, page?: RunSamplesPage) => Promise<RunSamplesData>;
  loadGroup?: (groupId: string) => Promise<ZalaGroup>;
}

/** Полоса метрики: заливка = значение, усы = CI (D2, D3). */
const MetricBarView = ({ metric, height = 6 }: { metric: RunMetric; height?: number }) => {
  const { theme } = useDesignSystemTheme();
  const bar = metricBar(metric);
  if (!bar) {
    return null;
  }
  return (
    <div
      data-component-id="zala.run.inspector.metric.bar"
      css={{
        position: 'relative',
        height,
        width: '100%',
        borderRadius: height / 2,
        background: theme.colors.backgroundPrimary,
        border: `1px solid ${theme.colors.border}`,
        overflow: 'hidden',
      }}
    >
      {bar.ciStart !== null && bar.ciEnd !== null && (
        <div
          css={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${bar.ciStart}%`,
            width: `${Math.max(0, bar.ciEnd - bar.ciStart)}%`,
            background: theme.colors.actionDefaultBackgroundHover,
          }}
        />
      )}
      <div
        css={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          width: `${bar.fill}%`,
          background: theme.colors.actionPrimaryBackgroundDefault,
        }}
      />
    </div>
  );
};

/** Карточка вердикт-полосы: имя, значение (или «мало данных»), CI и полоса. */
const VerdictCard = ({ metric, provisional }: { metric: RunMetric; provisional: boolean }) => {
  const { theme } = useDesignSystemTheme();
  const ciText = metricCiText(metric);
  return (
    <div
      data-component-id="zala.run.inspector.verdict"
      css={{
        flex: '1 1 140px',
        minWidth: 120,
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.xs,
        padding: theme.spacing.sm,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
        background: theme.colors.backgroundSecondary,
      }}
    >
      <Typography.Text size="sm" color="secondary">
        {metric.name}
      </Typography.Text>
      <div css={{ display: 'flex', alignItems: 'baseline', gap: theme.spacing.xs, flexWrap: 'wrap' }}>
        <Typography.Text
          css={{
            fontSize: 20,
            fontWeight: 600,
            color: metric.status === 'insufficient_data' ? theme.colors.textSecondary : undefined,
          }}
        >
          {metricValueText(metric)}
        </Typography.Text>
        {provisional && (
          <Tag componentId="zala.run.inspector.verdict.provisional" color="lemon">
            предварительно
          </Tag>
        )}
      </div>
      {ciText && (
        <Typography.Text size="sm" color="secondary">
          95% CI: {ciText}
        </Typography.Text>
      )}
      <MetricBarView metric={metric} />
    </div>
  );
};

/**
 * Строка метрики в секции (§3.6, D9): имя | значение | полоса | CI | n | статус.
 *
 * Сетка, а не `flex-wrap`: колонки выровнены по вертикали между строками,
 * строки плотные — инспектор не «плывёт» при разной длине имени.
 */
/**
 * Строка метрики в секции (§3.6, вариант A): имя | значение | полоса | CI | n.
 *
 * Плотная сетка: колонка имени фиксирована (до 200 px), значение сразу за
 * ней — без растянутой пустоты. Причина и статус живут второй строкой под
 * именем: шестая колонка на узком инспекторе (499 px) обрезается.
 */
const MetricRowView = ({
  metric,
  detailed,
  provisional,
  onRestartSamples,
}: {
  metric: RunMetric;
  detailed: boolean;
  provisional: boolean;
  onRestartSamples?: () => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const ciText = metricCiText(metric);
  const insufficient = metric.status === 'insufficient_data';
  const statusText = reasonText(metric.reason) ?? (metric.status !== 'ok' ? metric.status : null);
  return (
    <div
      data-component-id="zala.run.inspector.metric"
      css={{
        display: 'grid',
        gridTemplateColumns: detailed
          ? 'minmax(0, 200px) 64px 56px 92px 40px'
          : 'minmax(0, 200px) 64px 92px',
        alignItems: 'center',
        columnGap: theme.spacing.sm,
        rowGap: theme.spacing.xs,
        padding: `${theme.spacing.xs}px 0`,
        borderBottom: `1px solid ${theme.colors.border}`,
      }}
    >
      <div css={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography.Text
          title={metric.name}
          css={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {metric.name}
        </Typography.Text>
        {((detailed && statusText) || provisional || (insufficient && onRestartSamples)) && (
          <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, flexWrap: 'wrap', minWidth: 0 }}>
            {detailed && statusText && (
              <Typography.Text size="sm" color="secondary" css={{ minWidth: 0 }}>
                {statusText}
              </Typography.Text>
            )}
            {provisional && (
              <Tag componentId="zala.run.inspector.metric.provisional" color="lemon">
                предварительно
              </Tag>
            )}
            {insufficient && onRestartSamples && (
              <Button
                componentId="zala.run.inspector.metric.restart_samples"
                size="small"
                type="link"
                onClick={onRestartSamples}
              >
                Дозапустить сэмплы
              </Button>
            )}
          </div>
        )}
      </div>
      <Typography.Text
        css={{
          fontWeight: 600,
          textAlign: 'right',
          fontVariantNumeric: 'tabular-nums',
          color: insufficient ? theme.colors.textSecondary : undefined,
        }}
      >
        {insufficient ? '—' : metricValueText(metric)}
      </Typography.Text>
      {detailed && (
        <div css={{ minWidth: 0 }}>
          <MetricBarView metric={metric} height={5} />
        </div>
      )}
      <Typography.Text
        size="sm"
        color="secondary"
        css={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
      >
        {ciText ?? ''}
      </Typography.Text>
      {detailed && (
        <Typography.Text size="sm" color="secondary" css={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
          {metric.n !== null ? `n=${formatMetricNumber(metric.n)}` : ''}
        </Typography.Text>
      )}
    </div>
  );
};

const GroupBlock = ({
  groupId,
  loadGroup,
  onOpenGroup,
}: {
  groupId: string;
  loadGroup: (groupId: string) => Promise<ZalaGroup>;
  onOpenGroup?: (groupId: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const [group, setGroup] = useState<ZalaGroup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    loadGroup(groupId)
      .then((result) => {
        if (!cancelled) {
          setGroup(result);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, loadGroup]);

  return (
    <div
      data-component-id="zala.run.inspector.group"
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.xs,
        padding: theme.spacing.sm,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
        background: theme.colors.backgroundSecondary,
      }}
    >
      <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
        <Typography.Title level={5} css={{ marginBottom: 0 }}>
          Составной прогон
        </Typography.Title>
        <Tag componentId="zala.run.inspector.group.id" title={groupId}>
          группа {groupId.slice(0, 8)}
        </Tag>
        {onOpenGroup && (
          <Button componentId="zala.run.inspector.group.open" size="small" onClick={() => onOpenGroup(groupId)}>
            Открыть группу
          </Button>
        )}
      </div>
      {isLoading && <Spinner size="small" />}
      {!isLoading && error && (
        <Typography.Text size="sm" color="secondary">
          Агрегат группы недоступен: {error}
        </Typography.Text>
      )}
      {!isLoading && !error && group && (
        <Typography.Text size="sm" color="secondary">
          {group.score === null
            ? 'Метрик группы пока нет — прогоны ещё не завершились'
            : `Общий скор ${formatMetricNumber(group.score)}${
                group.ciLower !== null && group.ciUpper !== null
                  ? ` [${formatMetricNumber(group.ciLower)}, ${formatMetricNumber(group.ciUpper)}]`
                  : ''
              } · сэмплов ${group.samples} · прогонов ${group.runs.length}`}
        </Typography.Text>
      )}
    </div>
  );
};

/**
 * Инспектор прогона (§3.6).
 *
 * Самодостаточен: метрики и сэмплы тянет сам, наружу отдаёт только действия
 * («Оценить», «Сравнить», «Открыть …»). Родитель передаёт строку прогона.
 */
export const RunInspector = ({
  run,
  apiToken,
  onCompare,
  onOpenSamples,
  onOpenProgress,
  onOpenGroup,
  onRestartSamples,
  onRenamed,
  loadMetrics = loadMetricsFromArtifact,
  loadSamples = loadSamplesFromService,
  loadGroup = loadGroupFromService,
}: RunInspectorProps) => {
  const { theme } = useDesignSystemTheme();
  const [tab, setTab] = useState<InspectorTab>('overview');
  // §3.6: «Оценить» открывает модалку судьи, а не планировщик.
  const [judgeOpen, setJudgeOpen] = useState<boolean>(false);
  // Вариант A: «Прочее» и «Inspect» свёрнуты по умолчанию — это шум, не суть.
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set<string>([OTHER_SECTION, 'Inspect']),
  );
  const toggleSection = useCallback((section: string) => {
    setCollapsedSections((current) => {
      const next = new Set(current);
      if (next.has(section)) {
        next.delete(section);
      } else {
        next.add(section);
      }
      return next;
    });
  }, []);
  const [metrics, setMetrics] = useState<RunMetric[]>([]);
  const [metricsLoading, setMetricsLoading] = useState<boolean>(true);
  const [samples, setSamples] = useState<RunSampleData[]>([]);
  const [samplesError, setSamplesError] = useState<string | null>(null);
  /** Ф11 §4.1: сэмплов ещё нет — прогон идёт или сервис ответил `pending`. */
  const [samplesPending, setSamplesPending] = useState<boolean>(false);
  /** D7-36: сколько сэмплов у прогона всего — для «показано N из M». */
  const [samplesTotal, setSamplesTotal] = useState<number>(0);
  /** D7-36: за показанной страницей есть ещё сэмплы. */
  const [samplesHasMore, setSamplesHasMore] = useState<boolean>(false);
  /** D7-F: страница догружается — кнопка не шлёт второй запрос. */
  const [samplesLoadingMore, setSamplesLoadingMore] = useState<boolean>(false);
  /** D7-F: номер запроса сэмплов; ответ прежнего прогона не применяем. */
  const samplesRequest = useRef<number>(0);
  const [displayName, setDisplayName] = useState<string>(run.run_name);
  const [renameEditing, setRenameEditing] = useState<boolean>(false);
  const [renameValue, setRenameValue] = useState<string>('');
  const [renameSaving, setRenameSaving] = useState<boolean>(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(run.run_name);
    setRenameEditing(false);
    setRenameError(null);
  }, [run.run_id, run.run_name]);

  useEffect(() => {
    let cancelled = false;
    setMetricsLoading(true);
    setMetrics([]);
    loadMetrics(run.run_id)
      .then((result) => {
        if (!cancelled) {
          setMetrics(result);
        }
      })
      .catch(() => {
        // Artifact недоступен — это E4 (метрик нет), а не ошибка экрана.
        if (!cancelled) {
          setMetrics([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setMetricsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.run_id, loadMetrics]);

  useEffect(() => {
    let cancelled = false;
    const request = ++samplesRequest.current;
    setSamplesError(null);
    setSamples([]);
    setSamplesTotal(0);
    setSamplesHasMore(false);
    // D7-F: догрузка прежнего рана не должна оставить кнопку в «Загрузка…»
    // навсегда — её `finally` отбрасывается по `samplesRequest`.
    setSamplesLoadingMore(false);
    // Ф11 §4.1: у идущего прогона `.eval` заливается в конце — сервис не
    // дёргаем вовсе, иначе получаем ложную ошибку «сэмплов нет».
    if (run.status === 'RUNNING') {
      setSamplesPending(true);
      return () => {
        cancelled = true;
      };
    }
    setSamplesPending(false);
    // D7-F: первая страница запрашивается явно. Без `limit` сервис отдаёт
    // свои 50, и клиент не отличает страницу от всего лога (D7-36).
    loadSamples(run.run_id, { limit: SAMPLES_PAGE_SIZE, offset: 0 })
      .then((result) => {
        if (!cancelled && samplesRequest.current === request) {
          setSamples(result.samples);
          setSamplesTotal(result.total);
          setSamplesHasMore(result.hasMore);
          // §4.1: `pending=true` — то же сообщение, что и для RUNNING.
          setSamplesPending(result.pending);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled && samplesRequest.current === request) {
          setSamplesError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run.run_id, run.status, loadSamples]);

  /**
   * D7-F: следующая страница сэмплов — `offset` по числу уже показанных.
   *
   * Ответ применяется, только если прогон не сменился за время запроса:
   * иначе страница прежнего рана дописалась бы в новый.
   */
  const loadMoreSamples = useCallback(() => {
    if (samplesLoadingMore) {
      return;
    }
    const request = samplesRequest.current;
    setSamplesLoadingMore(true);
    setSamplesError(null);
    loadSamples(run.run_id, { limit: SAMPLES_PAGE_SIZE, offset: samples.length })
      .then((result) => {
        if (samplesRequest.current !== request) {
          return;
        }
        setSamples((current) => [...current, ...result.samples]);
        setSamplesTotal(result.total);
        setSamplesHasMore(result.hasMore);
      })
      .catch((e: unknown) => {
        if (samplesRequest.current === request) {
          setSamplesError(e instanceof Error ? e.message : String(e));
        }
      })
      .finally(() => {
        if (samplesRequest.current === request) {
          setSamplesLoadingMore(false);
        }
      });
  }, [loadSamples, run.run_id, samples.length, samplesLoadingMore]);

  const startRename = useCallback((currentName: string) => {
    setRenameValue(currentName);
    setRenameError(null);
    setRenameEditing(true);
  }, []);

  const cancelRename = useCallback(() => {
    setRenameEditing(false);
    setRenameError(null);
  }, []);

  const commitRename = useCallback(async () => {
    if (renameSaving) {
      return;
    }
    const nextName = renameValue.trim();
    if (!nextName) {
      setRenameError('имя не может быть пустым');
      return;
    }
    const token = (apiToken ?? '').trim();
    if (!token) {
      setRenameError('введите токен на вкладке «Очередь» — без него переименование недоступно');
      return;
    }
    setRenameSaving(true);
    setRenameError(null);
    try {
      const result = await renameRun(run.run_id, nextName, token);
      setDisplayName(result.runName);
      setRenameEditing(false);
      onRenamed?.(run.run_id, result.runName);
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : String(e));
    } finally {
      setRenameSaving(false);
    }
  }, [apiToken, renameSaving, renameValue, run.run_id, onRenamed]);

  const visibleMetrics = useMemo(() => metrics.filter(isMetricVisible), [metrics]);
  const sections = useMemo(() => groupMetricsBySection(visibleMetrics), [visibleMetrics]);
  const judgeSections = useMemo(() => sections.filter((group) => group.section === 'Судья'), [sections]);
  /** «Обзор» — только вердикт, качество ответа и судья; разрезы свёрнуты (§3.6, D6, D10). */
  const overviewSections = useMemo(
    () =>
      groupMetricsBySection(visibleMetrics.filter((metric) => !isBreakdownMetric(metric.name))).filter(
        (group) => group.section === 'Качество ответа' || group.section === 'Судья',
      ),
    [visibleMetrics],
  );
  const verdict = useMemo(() => verdictMetrics(visibleMetrics), [visibleMetrics]);
  const provisional = run.status === 'RUNNING';
  const noMetrics = !metricsLoading && visibleMetrics.length === 0;
  const previewSamples = samples.slice(-SAMPLES_PREVIEW);

  const [hideZero, setHideZero] = useState<boolean>(true);
  const [showBreakdowns, setShowBreakdowns] = useState<boolean>(false);

  /** «Метрики» — все секции, нули и разрезы прячутся переключателями (E30, D10). */
  const metricsTabSections = useMemo(() => {
    const filtered = visibleMetrics.filter((metric) => {
      if (hideZero && isZeroMetric(metric)) {
        return false;
      }
      if (!showBreakdowns && isBreakdownMetric(metric.name)) {
        return false;
      }
      return true;
    });
    return groupMetricsBySection(filtered);
  }, [visibleMetrics, hideZero, showBreakdowns]);

  const openSamples = useCallback(() => {
    setTab('samples');
    onOpenSamples?.(run.run_id);
  }, [onOpenSamples, run.run_id]);

  const renderSections = (groups: MetricSection[], detailed: boolean) => (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      {groups.map((group) => {
        const isCollapsed = collapsedSections.has(group.section);
        return (
          <div key={group.section} data-component-id="zala.run.inspector.section">
            <button
              type="button"
              data-component-id="zala.run.inspector.section.toggle"
              aria-expanded={!isCollapsed}
              onClick={() => toggleSection(group.section)}
              css={{
                display: 'flex',
                alignItems: 'baseline',
                gap: theme.spacing.xs,
                width: '100%',
                padding: `${theme.spacing.xs}px 0`,
                border: 'none',
                background: 'none',
                cursor: 'pointer',
                textAlign: 'left',
                color: theme.colors.textPrimary,
              }}
            >
              <span css={{ width: 12, color: theme.colors.textSecondary }}>{isCollapsed ? '▸' : '▾'}</span>
              <Typography.Title level={5} css={{ marginBottom: 0 }}>
                {group.section}
              </Typography.Title>
              <Typography.Text size="sm" color="secondary">
                {group.metrics.length}
              </Typography.Text>
            </button>
            {!isCollapsed && (
              <div css={{ display: 'flex', flexDirection: 'column' }}>
                {group.metrics.map((metric) => (
                  <MetricRowView
                    key={metric.name}
                    metric={metric}
                    detailed={detailed}
                    provisional={provisional}
                    onRestartSamples={onRestartSamples ? () => onRestartSamples(run.run_id) : undefined}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const renderSamples = (items: RunSampleData[], withOpenAll: boolean) => (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
      <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
        <Typography.Title level={5} css={{ marginBottom: 0 }}>
          Сэмплы
        </Typography.Title>
        {!samplesPending && (
          <Typography.Text size="sm" color="secondary">
            {items.length} из {samplesTotal}
          </Typography.Text>
        )}
        {withOpenAll && (
          <Button componentId="zala.run.inspector.samples.open_all" size="small" onClick={openSamples}>
            Открыть все
          </Button>
        )}
      </div>
      {samplesError && (
        <Typography.Text size="sm" color="secondary">
          Сэмплы недоступны: {samplesError}
        </Typography.Text>
      )}
      {!samplesError && samplesPending && (
        <div data-component-id="zala.run.inspector.samples.pending">
          <Typography.Text size="sm" color="secondary">
            {SAMPLES_PENDING_TEXT}
          </Typography.Text>
        </div>
      )}
      {!samplesError && !samplesPending && items.length === 0 && (
        <Typography.Text size="sm" color="secondary">
          Сэмплов пока нет
        </Typography.Text>
      )}
      {items.map((sample) => {
        const score = sample.score ?? sample.judgeScore;
        return (
          <div
            key={sample.sampleId}
            data-component-id="zala.run.inspector.sample"
            css={{
              display: 'flex',
              alignItems: 'baseline',
              gap: theme.spacing.sm,
              flexWrap: 'wrap',
              paddingBottom: theme.spacing.xs,
              borderBottom: `1px solid ${theme.colors.border}`,
            }}
          >
            <Typography.Text size="sm" color="secondary" css={{ flex: '0 0 72px' }}>
              {sample.sampleId.slice(0, 8)}
            </Typography.Text>
            <Typography.Text
              css={{
                flex: '1 1 220px',
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {sample.input || '—'}
            </Typography.Text>
            <Typography.Text size="sm" css={{ fontWeight: 600 }}>
              {score === null || score === undefined ? 'без вердикта' : formatMetricNumber(score)}
            </Typography.Text>
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      data-component-id="zala.run.inspector"
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.sm,
        padding: theme.spacing.sm,
        background: theme.colors.backgroundPrimary,
        width: '100%',
        boxSizing: 'border-box',
        minWidth: 0,
      }}
    >
      {/* 1. Шапка: одна строка — имя, статус, модель · датасет · время, действия справа. */}
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
        <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, flexWrap: 'wrap', minWidth: 0 }}>
          <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, minWidth: 0, flex: '0 1 auto' }}>
            {renameEditing ? (
              <Input
                componentId="zala.run.inspector.rename_input"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelRename();
                  }
                }}
                disabled={renameSaving}
                autoFocus
                maxLength={64}
                css={{ minWidth: 220 }}
              />
            ) : (
              <>
                <Typography.Title
                  level={4}
                  title={displayName}
                  css={{
                    marginBottom: 0,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {displayName}
                </Typography.Title>
                <Button
                  componentId="zala.run.inspector.rename"
                  type="link"
                  size="small"
                  aria-label="Переименовать прогон"
                  loading={renameSaving}
                  onClick={() => startRename(displayName)}
                >
                  <PencilIcon />
                </Button>
              </>
            )}
          </div>
          <Tag componentId="zala.run.inspector.status" color={statusTagColor(run.status)}>
            {run.status}
          </Tag>
          {run.group_id && (
            <Tag componentId="zala.run.inspector.group_tag" color="indigo">
              группа
            </Tag>
          )}
          <Typography.Text
            size="sm"
            color="secondary"
            css={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {run.model} · {run.dataset} · {formatRunTime(run.start_time)}
          </Typography.Text>
          <div css={{ marginLeft: 'auto', display: 'flex', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
            <Button
              componentId="zala.run.inspector.judge"
              onClick={() => setJudgeOpen(true)}
              disabled={run.status !== 'FINISHED'}
            >
              Оценить
            </Button>
            <Button componentId="zala.run.inspector.compare" onClick={() => onCompare?.(run.run_id)}>
              Сравнить
            </Button>
            <DropdownMenu.Root modal={false}>
              <DropdownMenu.Trigger asChild>
                <Button componentId="zala.run.inspector.more" aria-label="Действия с прогоном">
                  …
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content side="bottom">
                <DropdownMenu.Item componentId="zala.run.inspector.more.samples" onSelect={openSamples}>
                  Открыть сэмплы
                </DropdownMenu.Item>
                {run.status === 'RUNNING' && (
                  <DropdownMenu.Item
                    componentId="zala.run.inspector.more.progress"
                    onSelect={() => onOpenProgress?.(run.run_id)}
                  >
                    Открыть прогресс
                  </DropdownMenu.Item>
                )}
                {run.group_id && (
                  <DropdownMenu.Item
                    componentId="zala.run.inspector.more.group"
                    onSelect={() => onOpenGroup?.(run.group_id as string)}
                  >
                    Открыть группу
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </div>
        </div>
        {renameError && (
          <Alert
            componentId="zala.run.inspector.rename_error"
            type="error"
            message="Не удалось переименовать"
            description={renameError}
            closable={false}
          />
        )}
      </div>

      {/* 2. Вердикт-полоса: три первые доступные метрики с CI и полосой. */}
      {verdict.length > 0 && (
        <div css={{ display: 'flex', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
          {verdict.map((metric) => (
            <VerdictCard key={metric.name} metric={metric} provisional={provisional} />
          ))}
        </div>
      )}

      {/* E9: идущий прогон — метрики предварительные. */}
      {provisional && (
        <Alert
          componentId="zala.run.inspector.running"
          type="info"
          message="Прогон идёт"
          description="Метрики предварительные: прогон ещё не завершён, числа могут измениться."
          actions={[
            {
              componentId: 'zala.run.inspector.running.progress',
              children: 'Открыть прогресс',
              onClick: () => onOpenProgress?.(run.run_id),
            },
          ]}
        />
      )}

      {/* E4: метрик нет вовсе — секции не рисуются. */}
      {noMetrics && (
        <Alert
          componentId="zala.run.inspector.no_metrics"
          type="info"
          message="Метрик пока нет"
          description="У прогона нет ни одной метрики zala.metric.* — секции не рисуются. Смоук-прогон или прогон без метрик."
          actions={[
            {
              componentId: 'zala.run.inspector.no_metrics.samples',
              children: 'Открыть сэмплы',
              onClick: openSamples,
            },
          ]}
        />
      )}

      {/* 3. Вкладки. */}
      <div css={{ display: 'flex', gap: theme.spacing.xs, flexWrap: 'wrap', alignItems: 'center' }}>
        {TABS.map((item) => (
          <Button
            key={item.id}
            componentId={item.componentId}
            type={tab === item.id ? 'primary' : 'tertiary'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </Button>
        ))}
        {provisional && (
          <Tag componentId="zala.run.inspector.provisional" color="lemon">
            предварительно
          </Tag>
        )}
      </div>

      {/* E10: блок группы — над секциями. */}
      {run.group_id && <GroupBlock groupId={run.group_id} loadGroup={loadGroup} onOpenGroup={onOpenGroup} />}

      {/* 4. Секции по фактическим метрикам. */}
      {metricsLoading && <Spinner size="small" />}
      {!metricsLoading && tab === 'overview' && overviewSections.length > 0 && renderSections(overviewSections, false)}
      {!metricsLoading && tab === 'metrics' && (
        <div css={{ display: 'flex', gap: theme.spacing.xs, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button
            componentId="zala.run.inspector.metrics.hide_zero"
            type={hideZero ? 'primary' : 'tertiary'}
            size="small"
            onClick={() => setHideZero((value) => !value)}
          >
            Скрыть нулевые
          </Button>
          <Button
            componentId="zala.run.inspector.metrics.breakdowns"
            type={showBreakdowns ? 'primary' : 'tertiary'}
            size="small"
            onClick={() => setShowBreakdowns((value) => !value)}
          >
            Разрезы
          </Button>
        </div>
      )}
      {!metricsLoading && tab === 'metrics' && metricsTabSections.length > 0 && renderSections(metricsTabSections, true)}
      {!metricsLoading && tab === 'metrics' && metricsTabSections.length === 0 && sections.length > 0 && (
        <Typography.Text size="sm" color="secondary">
          Все метрики скрыты переключателями
        </Typography.Text>
      )}
      {!metricsLoading && tab === 'judge' && judgeSections.length > 0 && renderSections(judgeSections, true)}
      {!metricsLoading && tab === 'judge' && judgeSections.length === 0 && (
        <Typography.Text size="sm" color="secondary">
          Судейских метрик у прогона нет
        </Typography.Text>
      )}
      {tab === 'judge' && (
        <Button
          componentId="zala.run.inspector.judge_tab.evaluate"
          css={{ alignSelf: 'flex-start' }}
          onClick={() => setJudgeOpen(true)}
          disabled={run.status !== 'FINISHED'}
        >
          Оценить прогон
        </Button>
      )}

      {/* 5. Сэмплы: 10 последних из загруженной страницы на «Обзоре», страница с долистыванием — на «Сэмплах». */}
      {tab === 'overview' && renderSamples(previewSamples, true)}
      {tab === 'samples' && samplesPending && (
        <div data-component-id="zala.run.inspector.samples.pending">
          <Typography.Text size="sm" color="secondary">
            {SAMPLES_PENDING_TEXT}
          </Typography.Text>
        </div>
      )}
      {tab === 'samples' && !samplesPending && samplesError && (
        <div data-component-id="zala.run.inspector.samples.error">
          <Typography.Text size="sm" color="secondary">
            {samples.length > 0 ? `Не удалось догрузить сэмплы: ${samplesError}` : `Сэмплы недоступны: ${samplesError}`}
          </Typography.Text>
        </div>
      )}
      {tab === 'samples' && !samplesPending && (
        <SamplesTable
          samples={samples}
          total={samplesTotal}
          hasMore={samplesHasMore}
          onLoadMore={loadMoreSamples}
          loadingMore={samplesLoadingMore}
          onJudge={() => setJudgeOpen(true)}
        />
      )}
      {!metricsLoading && tab === 'overview' && sections.length > 0 && (
        <Button
          componentId="zala.run.inspector.metrics.open_all"
          type="link"
          size="small"
          css={{ alignSelf: 'flex-start' }}
          onClick={() => setTab('metrics')}
        >
          Все метрики
        </Button>
      )}

      <JudgeModal
        runId={run.run_id}
        runModel={run.model}
        visible={judgeOpen}
        onClose={() => setJudgeOpen(false)}
      />
    </div>
  );
};

export default RunInspector;
