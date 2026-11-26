/**
 * ZALABench — сравнение прогонов: чистая логика без React (§3.7–§3.8, T5).
 *
 * Здесь живёт всё, что можно проверить без рендера: `Δ = B − A`, направление
 * метрики, значимость по непересечению CI, вердикт, скрытие метрик, которых
 * нет у одного из прогонов (E6), различия полей штампа (E5) и политика
 * лотка (E13). Компоненты `CompareSheet`/`CompareRow`/`ConditionsPanel`/
 * `CompareTray` только раскладывают результат этих функций.
 *
 * Направления и секции — клиентское зеркало `src/zalabench/metrics/
 * direction.py` и `sections.py` (T1): сервер отдаёт метрики плоским списком,
 * а таблица сравнения группирует их по §3.1. Расхождение с сервером —
 * дефект; таблицы ниже обязаны совпадать с Python-версией.
 *
 * Соглашения:
 * - `Δ = B − A` (A — база, B — второй прогон);
 * - цвет и стрелка — по направлению метрики, а не по знаку дельты:
 *   `up` и Δ > 0 — лучше B, `down` и Δ > 0 — хуже B;
 * - значимость — непересечение CI, а не «Δ больше нуля» (GOTCHAS п.28);
 * - метрика без направления — «=», дельта не подсвечивается, значимость
 *   не считается.
 */

/** Направление метрики: `up` — больше лучше, `down` — меньше лучше. */
export type MetricDirection = 'up' | 'down' | 'none';

/** Тон дельты: лучше / хуже / равно / не подсвечиваем. */
export type DeltaTone = 'better' | 'worse' | 'equal' | 'none';

/** Направления метрик — зеркало `METRIC_DIRECTION` (§3.8, 30 записей). */
export const METRIC_DIRECTION = {
  // качество ответа
  pass_at_k: 'up',
  pass_k: 'up',
  exact_match: 'up',
  scorer_accuracy: 'up',
  compile_rate: 'up',
  // задача и траектория
  task_completion_rate: 'up',
  tool_call_accuracy: 'up',
  steps_median: 'down',
  steps_p95: 'down',
  redundant_calls: 'down',
  // судья
  judge_score: 'up',
  judge_trajectory: 'up',
  // стоимость и производительность
  cost_per_solved_task: 'down',
  chain_cost: 'down',
  latency_p50: 'down',
  latency_p95: 'down',
  latency_p99: 'down',
  retry_rate: 'down',
  queue_wait_s: 'down',
  tokens_per_sec: 'up',
  tokens_in: 'down',
  tokens_out: 'down',
  tokens_total: 'down',
  // детекторы: меньше — лучше
  package_hallucination: 'down',
  // R-14 — детекторы первой волны: разнообразие n-грамм растёт, повторы и
  // ошибки формата (JSON/tool-call) падают.
  distinct_2: 'up',
  distinct_3: 'up',
  seq_rep_2: 'down',
  seq_rep_3: 'down',
  json_format_error: 'down',
  tool_call_format_error: 'down',
} satisfies Record<string, MetricDirection>;

/** Префикс наших метрик в MLflow (`metrics/publish.py`). */
const METRIC_PREFIX = 'zala.metric.';

/** Префикс судейских метрик (`judge/publish.py`). */
const JUDGE_PREFIX = 'zala.judge.';

/** Префикс метрик производительности (`runner/perf.py`). */
const PERF_PREFIX = 'zala.perf.';

/** Префикс метрик Inspect — имя остаётся с префиксом (§3.1). */
const INSPECT_PREFIX = 'inspect.';

/** Per-sample шум Inspect (`inspect.sample.<uuid>.*`) — не агрегат прогона. */
const INSPECT_SAMPLE_PREFIX = 'inspect.sample.';

/** Суффикс нижней границы CI. */
const CI_LOWER = '.ci_lower';

/** Суффикс верхней границы CI. */
const CI_UPPER = '.ci_upper';

/** Суффикс статуса метрики (живёт в тегах, не в метриках). */
const STATUS_SUFFIX = '.status';

/** Маркер разбивки по каналам: разрез — отдельная строка своей секции. */
const TASK_TYPE_MARKER = '.task_type.';

/** Маркер bucket-разбивки `zala.perf.*` — разрез по размеру контекста. */
const BUCKET_MARKER = '_bucket_';

/** Статус «всё хорошо»: пустой статус старых прогонов считаем нормальным. */
const STATUS_OK = 'ok';

/** Секция для метрик вне таблицы §3.1. */
export const OTHER_SECTION = 'Прочее';

/** Порядок секций §3.1; «Прочее» — последняя. */
export const SECTION_ORDER = [
  'Качество ответа',
  'Судья',
  'Траектория',
  'Задача',
  'Производительность',
  'Стоимость',
  'Inspect',
  'Язык',
  'Детекторы',
  OTHER_SECTION,
] as const;

/** Шаблоны секций — зеркало `SECTIONS` из `metrics/sections.py`. */
const SECTION_PATTERNS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Качество ответа', ['pass_at_k', 'pass_k', 'exact_match', 'scorer_accuracy', 'compile_rate']],
  ['Судья', ['judge_score', 'judge_*', 'judge_single.*', 'judge_pairwise.*']],
  ['Траектория', ['tool_call_accuracy', 'steps_median', 'steps_p95', 'redundant_calls']],
  ['Задача', ['task_completion_rate', 'solved*']],
  ['Производительность', ['latency_*', 'tokens_*', 'retry_rate', 'queue_wait_s', 'calls_total', 'tokens_per_sec']],
  ['Стоимость', ['cost_per_solved_task', 'chain_cost']],
  ['Inspect', ['inspect.*']],
  ['Язык', ['delta_ru_en']],
  [
    'Детекторы',
    [
      'package_hallucination',
      'distinct_2',
      'distinct_3',
      'seq_rep_2',
      'seq_rep_3',
      'json_format_error',
      'tool_call_format_error',
    ],
  ],
];

/** Порядок метрик внутри секции — зеркало `default_registry().names`. */
export const METRIC_ORDER: readonly string[] = [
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

/** Порядок выбора ключевой метрики вердикта (§3.1). */
const KEY_METRIC_ORDER: readonly string[] = [
  'pass_at_k',
  'task_completion_rate',
  'judge_score',
  'scorer_accuracy',
  'compile_rate',
];

/** Секция, из которой берётся ключевая метрика, если списка выше не хватило. */
const QUALITY_SECTION = 'Качество ответа';

/** Общая метрика, а не метрика задачи: в фолбэке она последняя (§3.1, п.112). */
const EXACT_MATCH = 'exact_match';

/** Сколько прогонов помещается в лоток (§3.7). */
export const MAX_TRAY_RUNS = 3;

/** Порог `n`, ниже которого агрегат не публикуется (`metrics/ci.py:26`). */
export const MIN_N = 5;

/** Одна метрика прогона: значение, CI и статус. */
export interface CompareMetric {
  /** Имя без префикса: `pass_at_k`, `judge_score`. */
  name: string;
  /** `null` — значения нет (например, `insufficient_data`). */
  value: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  /** `ok` / `insufficient_data` / `not_applicable` / `error`; `''` — тега нет. */
  status: string;
  /** Число сэмплов из тега `<metric>.n` (для «мало данных»). */
  n?: string | null;
  /** Причина не-ok статуса из тега `<metric>.reason`. */
  reason?: string | null;
}

/** N-X штамп прогона: 5 полей `zala.nx.*` + штамп судьи (§3.2). */
export interface CompareStamp {
  dataset: string | null;
  scoring: string | null;
  judge: string | null;
  ground_truth: string | null;
  prompts: string | null;
  judge_stamp: string | null;
}

/** Прогон в том виде, в котором его сравнивает лист (§3.7). */
export interface CompareRun {
  runId: string;
  runName: string;
  model: string;
  dataset: string;
  status: string;
  stamp: CompareStamp;
  metrics: CompareMetric[];
}

/** Сырой прогон MLflow: метрики и теги плоскими картами (как `ZalaRunSummary`). */
export interface RawRunLike {
  runId: string;
  runName?: string;
  model?: string;
  dataset?: string;
  status?: string;
  metrics?: Record<string, number>;
  tags?: Record<string, string>;
}

/** Строка таблицы сравнения. */
export interface CompareRowData {
  name: string;
  section: string;
  direction: MetricDirection;
  /** Метрика A (база); `null` — не должно случаться: такие строки скрыты. */
  a: CompareMetric | null;
  b: CompareMetric | null;
  /** `Δ = B − A`; `null` — нет значения у одного из прогонов. */
  delta: number | null;
  tone: DeltaTone;
  /** CI не пересекаются (и направление задано). */
  significant: boolean;
  /** «Предварительно»: у одной из сторон нет значения или статус не `ok`. */
  preliminary: boolean;
}

/** Секция таблицы: имя и её строки в порядке §3.1. */
export interface CompareSection {
  name: string;
  rows: CompareRowData[];
}

/** Результат `compareRows`: видимые строки, секции и счётчик скрытых (E6). */
export interface CompareRowsResult {
  rows: CompareRowData[];
  sections: CompareSection[];
  /** Имена метрик, которых нет у одного из прогонов (E6). */
  hidden: string[];
  hiddenCount: number;
}

/** Различие одного поля штампа. */
export interface StampFieldDiff {
  field: keyof CompareStamp;
  label: string;
  a: string;
  b: string;
}

/** Результат `conditionsDiff` (§3.8, E5). */
export interface ConditionsDiff {
  comparable: boolean;
  diffs: StampFieldDiff[];
  judgeStampDiffers: boolean;
}

/** Вид вердикта листа (§3.7). */
export type VerdictKind = 'winner' | 'equal' | 'not_significant' | 'insufficient' | 'no_data' | 'incomparable';

/** Вердикт-заголовок листа сравнения. */
export interface Verdict {
  kind: VerdictKind;
  /** Кто лучше: `a` — база, `b` — второй прогон; `null` — победителя нет. */
  winner: 'a' | 'b' | null;
  /** Метрика, по которой вынесен вердикт. */
  metric: string | null;
  delta: number | null;
  significant: boolean;
  /** `true` — штампы разошлись, числа справочные (E5). */
  reference: boolean;
  /** Счёт по значимым метрикам с направлением (для «B лучше на N из M»). */
  counts: { better: number; worse: number; equal: number; total: number };
}

/** Снимает префикс `zala.metric.` / `zala.judge.` / `zala.perf.`; не-строка даёт `''`. */
export const stripMetricPrefix = (name: string): string => {
  if (typeof name !== 'string') {
    return '';
  }
  const trimmed = name.trim();
  if (trimmed.startsWith(METRIC_PREFIX)) {
    return trimmed.slice(METRIC_PREFIX.length);
  }
  if (trimmed.startsWith(JUDGE_PREFIX)) {
    return trimmed.slice(JUDGE_PREFIX.length);
  }
  if (trimmed.startsWith(PERF_PREFIX)) {
    return trimmed.slice(PERF_PREFIX.length);
  }
  return trimmed;
};

/** Ключ относится к метрикам прогона: наши префиксы или `inspect.*`. */
const isRunMetricKey = (key: string): boolean =>
  key.startsWith(METRIC_PREFIX) ||
  key.startsWith(JUDGE_PREFIX) ||
  key.startsWith(PERF_PREFIX) ||
  key.startsWith(INSPECT_PREFIX);

/** Bucket-разрез (`latency_p50_bucket_0_50k`) — отдельная строка, не базовая метрика. */
export const isBucketMetric = (name: string): boolean => stripMetricPrefix(name).includes(BUCKET_MARKER);

/**
 * Базовое имя метрики: срез разреза `.task_type.<channel>` / `_bucket_*`.
 *
 * Разрез — отдельная строка экрана, но секция и направление у него те же,
 * что у базовой метрики (§3.1): иначе он уезжает в «Прочее» и теряет цвет.
 */
export const baseMetricName = (metricName: string): string => {
  const name = stripMetricPrefix(metricName);
  const cuts = [name.indexOf(TASK_TYPE_MARKER), name.indexOf(BUCKET_MARKER)].filter((index) => index >= 0);
  return cuts.length === 0 ? name : name.slice(0, Math.min(...cuts));
};

const matchesPattern = (name: string, pattern: string): boolean =>
  pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern;

/** Секция метрики по §3.1; незнакомая — «Прочее». */
export const sectionOfMetric = (metricName: string): string => {
  const name = baseMetricName(metricName);
  for (const [section, patterns] of SECTION_PATTERNS) {
    if (patterns.some((pattern) => matchesPattern(name, pattern))) {
      return section;
    }
  }
  return OTHER_SECTION;
};

/** Направление метрики по имени; незнакомое имя — `none` (E19). */
export const directionOf = (metricName: string): MetricDirection =>
  (METRIC_DIRECTION as Record<string, MetricDirection>)[baseMetricName(metricName)] ?? 'none';

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** `Δ = B − A`; `null`, если значения нет у одной из сторон. */
export const delta = (a: CompareMetric | null, b: CompareMetric | null): number | null => {
  if (!a || !b || !isFiniteNumber(a.value) || !isFiniteNumber(b.value)) {
    return null;
  }
  return b.value - a.value;
};

/** Тон дельты по направлению метрики: `up` и Δ > 0 — лучше B. */
export const deltaTone = (metric: CompareMetric | null, value: number | null): DeltaTone => {
  if (!metric || value === null || !Number.isFinite(value)) {
    return 'none';
  }
  const direction = directionOf(metric.name);
  if (direction === 'none') {
    return 'none';
  }
  if (value === 0) {
    return 'equal';
  }
  const grows = value > 0;
  return (direction === 'up') === grows ? 'better' : 'worse';
};

const isOkStatus = (status: string | undefined): boolean => !status || status === STATUS_OK;

const hasCi = (metric: CompareMetric | null): boolean =>
  Boolean(metric) && isFiniteNumber(metric?.ciLower) && isFiniteNumber(metric?.ciUpper);

/**
 * Значимость: CI метрик не пересекаются (GOTCHAS п.28).
 *
 * Не значимо, если CI пересекаются или касаются границами, если CI нет,
 * если статус одной из сторон не `ok` (E7) или у метрики нет направления
 * (E19 — значимость не считаем).
 */
export const isSignificant = (a: CompareMetric | null, b: CompareMetric | null): boolean => {
  if (!a || !b) {
    return false;
  }
  if (directionOf(a.name) === 'none') {
    return false;
  }
  if (!isOkStatus(a.status) || !isOkStatus(b.status)) {
    return false;
  }
  if (!hasCi(a) || !hasCi(b)) {
    return false;
  }
  const aLower = a.ciLower as number;
  const aUpper = a.ciUpper as number;
  const bLower = b.ciLower as number;
  const bUpper = b.ciUpper as number;
  return aUpper < bLower || bUpper < aLower;
};

/** Прогон завершён: у идущего метрики частичные (E9). */
export const isRunFinal = (status: string): boolean => (status ?? '').toUpperCase() !== 'RUNNING';

const isPreliminary = (metric: CompareMetric | null): boolean =>
  !metric || !isOkStatus(metric.status) || !isFiniteNumber(metric.value);

/**
 * Метрика без значения и CI — не строка таблицы (§3.1).
 *
 * Исключение — `insufficient_data`: это E7, строка нужна, чтобы показать
 * «мало данных» и действие «Дозапустить сэмплы».
 */
const isBlankMetric = (metric: CompareMetric): boolean =>
  !isFiniteNumber(metric.value) &&
  !isFiniteNumber(metric.ciLower) &&
  !isFiniteNumber(metric.ciUpper) &&
  metric.status !== 'insufficient_data';

const toMetricMap = (run: CompareRun): Map<string, CompareMetric> => {
  const map = new Map<string, CompareMetric>();
  run.metrics.forEach((metric) => {
    const name = stripMetricPrefix(metric.name);
    if (name) {
      map.set(name, { ...metric, name });
    }
  });
  return map;
};

/**
 * Строки таблицы сравнения (§3.8).
 *
 * Метрика, которой нет у одного из прогонов, в таблицу не попадает — она
 * уходит в `hidden` и считается в футере (E6). Метрика, которая есть у
 * обоих, но без значения у одной стороны, остаётся только при
 * `insufficient_data` (E7); пустая с обеих сторон или `not_applicable` —
 * не строка вовсе (§3.1 «никаких прочерков»).
 */
export const compareRows = (a: CompareRun, b: CompareRun): CompareRowsResult => {
  const aMetrics = toMetricMap(a);
  const bMetrics = toMetricMap(b);

  const appearance = new Map<string, number>();
  [...a.metrics, ...b.metrics].forEach((metric) => {
    const name = stripMetricPrefix(metric.name);
    if (name && !appearance.has(name)) {
      appearance.set(name, appearance.size);
    }
  });

  const hidden: string[] = [];
  const rows: CompareRowData[] = [];
  // E9: у идущего прогона метрики частичные — весь лист помечается
  // «предварительно», вердикт по таким числам не выносится.
  const runsFinal = isRunFinal(a.status) && isRunFinal(b.status);

  appearance.forEach((_index, name) => {
    const left = aMetrics.get(name) ?? null;
    const right = bMetrics.get(name) ?? null;
    if (!left || !right) {
      hidden.push(name);
      return;
    }
    if (isBlankMetric(left) || isBlankMetric(right)) {
      return;
    }
    const value = delta(left, right);
    rows.push({
      name,
      section: sectionOfMetric(name),
      direction: directionOf(name),
      a: left,
      b: right,
      delta: value,
      tone: deltaTone(left, value),
      significant: runsFinal && isSignificant(left, right),
      preliminary: !runsFinal || isPreliminary(left) || isPreliminary(right),
    });
  });

  const registryIndex = new Map(METRIC_ORDER.map((name, index) => [name, index]));
  const sectionIndex = new Map<string, number>(SECTION_ORDER.map((name, index) => [name, index]));
  rows.sort((left, right) => {
    const bySection =
      (sectionIndex.get(left.section) ?? SECTION_ORDER.length) -
      (sectionIndex.get(right.section) ?? SECTION_ORDER.length);
    if (bySection !== 0) {
      return bySection;
    }
    // Метрики без направления — в конце секции (§3.8).
    const byDirection = (left.direction === 'none' ? 1 : 0) - (right.direction === 'none' ? 1 : 0);
    if (byDirection !== 0) {
      return byDirection;
    }
    const byRegistry =
      (registryIndex.get(left.name) ?? METRIC_ORDER.length) - (registryIndex.get(right.name) ?? METRIC_ORDER.length);
    if (byRegistry !== 0) {
      return byRegistry;
    }
    return (appearance.get(left.name) ?? 0) - (appearance.get(right.name) ?? 0);
  });

  const sections: CompareSection[] = [];
  rows.forEach((row) => {
    const last = sections[sections.length - 1];
    if (last && last.name === row.section) {
      last.rows.push(row);
    } else {
      sections.push({ name: row.section, rows: [row] });
    }
  });

  return { rows, sections, hidden, hiddenCount: hidden.length };
};

/** Поля штампа в порядке панели условий (§3.7). */
const STAMP_FIELDS: ReadonlyArray<readonly [keyof CompareStamp, string]> = [
  ['dataset', 'dataset'],
  ['scoring', 'scoring'],
  ['judge', 'judge'],
  ['ground_truth', 'ground_truth'],
  ['prompts', 'prompts'],
];

/**
 * Различия полей штампа (§3.8, E5).
 *
 * Качество сравнимо только при совпадении всех полей: любое различие делает
 * прогоны несравнимыми, но числа не скрываются — пользователь должен видеть,
 * что именно разошлось. Разошедшийся судейский штамп (`zala.judge.stamp`)
 * показывается полем `judge` и отдельным флагом.
 */
export const conditionsDiff = (a: CompareStamp, b: CompareStamp): ConditionsDiff => {
  const diffs: StampFieldDiff[] = [];
  STAMP_FIELDS.forEach(([field, label]) => {
    const left = a?.[field] ?? '';
    const right = b?.[field] ?? '';
    if (left !== right) {
      diffs.push({ field, label, a: left, b: right });
    }
  });

  const judgeStampDiffers = (a?.judge_stamp ?? '') !== (b?.judge_stamp ?? '');
  if (judgeStampDiffers && !diffs.some((item) => item.field === 'judge')) {
    diffs.push({
      field: 'judge',
      label: 'judge',
      a: a?.judge_stamp ?? '',
      b: b?.judge_stamp ?? '',
    });
  }

  return { comparable: diffs.length === 0, diffs, judgeStampDiffers };
};

/** Секции, которые портит разошедшееся поле штампа (§3.7 «только общее»). */
const STAMP_AFFECTED_SECTIONS: Record<keyof CompareStamp, readonly string[]> = {
  dataset: ['Качество ответа', 'Судья', 'Траектория', 'Задача', 'Язык', 'Детекторы'],
  scoring: ['Качество ответа', 'Задача', 'Язык', 'Детекторы'],
  judge: ['Судья'],
  ground_truth: ['Качество ответа', 'Судья', 'Язык', 'Детекторы'],
  prompts: ['Качество ответа', 'Судья', 'Задача', 'Траектория', 'Язык', 'Детекторы'],
  judge_stamp: ['Судья'],
};

/**
 * Секции, которые остаются сравнимыми при расхождении штампа (§3.7).
 *
 * «Сравнить только общее» оставляет то, что не зависит от разошедшихся
 * условий: при разных `prompts` это производительность, стоимость и прочее,
 * а качество и судья уходят — их числа справочные.
 */
export const commonSections = (diff: ConditionsDiff): Set<string> => {
  const affected = new Set<string>();
  diff.diffs.forEach((item) => {
    (STAMP_AFFECTED_SECTIONS[item.field] ?? []).forEach((section) => affected.add(section));
  });
  return new Set(SECTION_ORDER.filter((section) => !affected.has(section)));
};

const isUsableForVerdict = (row: CompareRowData): boolean =>
  row.direction !== 'none' && !row.preliminary && row.delta !== null;

const pickKeyRow = (rows: CompareRowData[]): CompareRowData | null => {
  for (const name of KEY_METRIC_ORDER) {
    const row = rows.find((candidate) => candidate.name === name && isUsableForVerdict(candidate));
    if (row) {
      return row;
    }
  }
  // `exact_match` — общая метрика, а не метрика задачи (GOTCHAS п.112):
  // в фолбэке по «Качеству ответа» она последняя, после любых других.
  const quality = rows.find(
    (row) => row.section === QUALITY_SECTION && baseMetricName(row.name) !== EXACT_MATCH && isUsableForVerdict(row),
  );
  if (quality) {
    return quality;
  }
  return rows.find(isUsableForVerdict) ?? null;
};

/**
 * Вердикт-заголовок листа (§3.7).
 *
 * `insufficient_data` в вердикт не берётся (E7): ключевая метрика выбирается
 * среди тех, у кого есть значение и статус `ok`. При равенстве — «различий
 * нет» (E21), при пересечении CI — без победителя (E20), при расхождении
 * штампа — «сравнимо только общее» с пометкой «справочно» (E5).
 */
export const verdict = (a: CompareRun, b: CompareRun): Verdict => {
  const { rows } = compareRows(a, b);
  const diff = conditionsDiff(a.stamp, b.stamp);
  const key = pickKeyRow(rows);

  const counts = { better: 0, worse: 0, equal: 0, total: 0 };
  rows.forEach((row) => {
    if (!isUsableForVerdict(row)) {
      return;
    }
    counts.total += 1;
    if (row.tone === 'better') {
      counts.better += 1;
    } else if (row.tone === 'worse') {
      counts.worse += 1;
    } else if (row.tone === 'equal') {
      counts.equal += 1;
    }
  });

  const base = {
    metric: key?.name ?? null,
    delta: key?.delta ?? null,
    significant: key?.significant ?? false,
    counts,
  };

  if (!diff.comparable) {
    return { ...base, kind: 'incomparable', winner: null, reference: true };
  }
  if (rows.length === 0) {
    return { ...base, kind: 'no_data', winner: null, reference: false };
  }
  if (!key) {
    return { ...base, kind: 'insufficient', winner: null, reference: false };
  }
  if (key.delta === 0) {
    return { ...base, kind: 'equal', winner: null, reference: false };
  }
  if (!key.significant) {
    return { ...base, kind: 'not_significant', winner: null, reference: false };
  }
  return {
    ...base,
    kind: 'winner',
    winner: key.tone === 'better' ? 'b' : 'a',
    reference: false,
  };
};

const readStamp = (tags: Record<string, string>): CompareStamp => ({
  dataset: tags['zala.nx.dataset'] ?? null,
  scoring: tags['zala.nx.scoring'] ?? null,
  judge: tags['zala.nx.judge'] ?? null,
  ground_truth: tags['zala.nx.ground_truth'] ?? null,
  prompts: tags['zala.nx.prompts'] ?? null,
  judge_stamp: tags['zala.judge.stamp'] ?? null,
});

/**
 * Приводит сырой прогон MLflow к `CompareRun`.
 *
 * Метрики — плоские ключи `zala.metric.<name>`, `zala.judge.<name>`,
 * `zala.perf.<name>` и `inspect.<name>` с суффиксами `.ci_lower` /
 * `.ci_upper`; статус и причина живут в тегах (`<key>.status`, `<key>.n`,
 * `<key>.reason`). Имя `inspect.*` сохраняется с префиксом.
 *
 * Разрезы `.task_type.<channel>` и `_bucket_*` — отдельные метрики своей
 * секции (§3.1), а не служебные ключи. Скрывается только per-sample шум
 * `inspect.sample.<uuid>.*`. Метрика без значения и CI (кроме
 * `insufficient_data`) в результат не попадает — §3.1 «никаких прочерков».
 */
export const toCompareRun = (raw: RawRunLike): CompareRun => {
  const metrics = new Map<string, CompareMetric>();
  const ensure = (name: string): CompareMetric => {
    const existing = metrics.get(name);
    if (existing) {
      return existing;
    }
    const created: CompareMetric = { name, value: null, ciLower: null, ciUpper: null, status: '' };
    metrics.set(name, created);
    return created;
  };

  const rawMetrics = raw.metrics ?? {};
  Object.entries(rawMetrics).forEach(([key, value]) => {
    if (!isRunMetricKey(key)) {
      return;
    }
    const rest = stripMetricPrefix(key);
    if (!rest || rest.startsWith(INSPECT_SAMPLE_PREFIX)) {
      return;
    }
    if (rest.endsWith(CI_LOWER)) {
      ensure(rest.slice(0, -CI_LOWER.length)).ciLower = isFiniteNumber(value) ? value : null;
      return;
    }
    if (rest.endsWith(CI_UPPER)) {
      ensure(rest.slice(0, -CI_UPPER.length)).ciUpper = isFiniteNumber(value) ? value : null;
      return;
    }
    ensure(rest).value = isFiniteNumber(value) ? value : null;
  });

  const rawTags = raw.tags ?? {};
  Object.entries(rawTags).forEach(([key, value]) => {
    if (!isRunMetricKey(key)) {
      return;
    }
    const rest = stripMetricPrefix(key);
    if (!rest || rest.startsWith(INSPECT_SAMPLE_PREFIX)) {
      return;
    }
    if (rest.endsWith(STATUS_SUFFIX)) {
      ensure(rest.slice(0, -STATUS_SUFFIX.length)).status = value;
      return;
    }
    if (rest.endsWith('.n')) {
      ensure(rest.slice(0, -'.n'.length)).n = value;
      return;
    }
    if (rest.endsWith('.reason')) {
      ensure(rest.slice(0, -'.reason'.length)).reason = value;
    }
  });

  const parsed = Array.from(metrics.values())
    .map((metric) => ({
      name: metric.name,
      value: metric.value,
      ciLower: metric.ciLower,
      ciUpper: metric.ciUpper,
      status: metric.status,
      ...(metric.n === undefined ? {} : { n: metric.n }),
      ...(metric.reason === undefined ? {} : { reason: metric.reason }),
    }))
    // §3.1: метрика без значения, CI и явного `insufficient_data` — не
    // строка таблицы. Иначе `not_applicable`-теги дают прочерки (D3).
    .filter(
      (metric) =>
        metric.value !== null ||
        metric.ciLower !== null ||
        metric.ciUpper !== null ||
        metric.status === 'insufficient_data',
    )
    .sort((left, right) => left.name.localeCompare(right.name));

  return {
    runId: raw.runId,
    runName: raw.runName ?? raw.runId,
    model: raw.model ?? '',
    dataset: raw.dataset ?? '',
    status: raw.status ?? '',
    stamp: readStamp(rawTags),
    metrics: parsed,
  };
};

/** Кладёт прогон в лоток; четвёртый вытесняет самый старый (E13). */
export const addToTray = (tray: CompareRun[], run: CompareRun, max = MAX_TRAY_RUNS): CompareRun[] => {
  if (tray.some((item) => item.runId === run.runId)) {
    return tray;
  }
  const next = [...tray, run];
  return next.length > max ? next.slice(next.length - max) : next;
};

/** Убирает прогон из лотка по `runId`. */
export const removeFromTray = (tray: CompareRun[], runId: string): CompareRun[] =>
  tray.filter((item) => item.runId !== runId);

/** Подпись чипа лотка: A, B, C (§3.7). */
export const trayLabel = (index: number): string => String.fromCharCode('A'.charCodeAt(0) + index);

/** Компактное число: 4 знака после точки, прочерк для пустого. */
export const formatMetricValue = (value: number | null | undefined): string => {
  if (!isFiniteNumber(value)) {
    return '—';
  }
  return String(Number(value.toFixed(4)));
};

/** Дельта со знаком: `+0.2`, `-0.2`, `0`, `—`. */
export const formatDelta = (value: number | null | undefined): string => {
  if (!isFiniteNumber(value)) {
    return '—';
  }
  const formatted = formatMetricValue(value);
  return value > 0 ? `+${formatted}` : formatted;
};

/**
 * Значение метрики для ячейки A/B (§3.8).
 *
 * `insufficient_data` — не прочерк, а «мало данных: n из порога» (E7);
 * остальные без значения — `—` (такие строки в таблицу не попадают).
 */
export const formatCompareValue = (metric: CompareMetric | null): string => {
  if (!metric) {
    return '—';
  }
  if (metric.status === 'insufficient_data') {
    const n = metric.n === null || metric.n === undefined ? null : Number(metric.n);
    return n !== null && Number.isFinite(n) ? `мало данных: ${n} из ${MIN_N}` : 'мало данных';
  }
  return formatMetricValue(metric.value);
};

/**
 * Стрелка изменения значения: `↑` при Δ > 0, `↓` при Δ < 0, `=` при нуле.
 *
 * Направление стрелки — по знаку `Δ = B − A`, а не по тону: у `down`-метрики
 * уменьшение значения — это `↓` (и зелёный цвет), а не `↑` (D10).
 */
export const deltaArrow = (value: number | null | undefined): string => {
  if (!isFiniteNumber(value) || value === 0) {
    return '=';
  }
  return value > 0 ? '↑' : '↓';
};
