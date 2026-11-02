/**
 * T6 (#37) — данные и чистая логика страницы лидерборда.
 *
 * Швы без рендера: валидатор рейтингового рана (спека §3.3), выбор рана
 * (§3.4), подпись строки и схлопывание дублей (§3.5), порядок строк (§3.6),
 * сравнимость по штампу судьи (§3.8), разбор абсолютных метрик (§3.9).
 *
 * Валидатор — повторная проверка на клиенте: серверный
 * `is_valid_rating_run` (`metrics/rating.py`) остаётся источником истины,
 * но страница читает раны из MLflow напрямую и обязана отбросить мусор
 * сама, иначе подделка снова встанет первой (A4-02).
 */
import type { ZalaRunSummary } from '../api';
import { normalizeModelName, readStamp, searchZalaRuns } from '../api';
import { getApiBase, listExperiments } from '../jobsApi';

/** Эксперимент, в котором живут раны расчёта. */
export const RATING_EXPERIMENT = 'zala-rating';
/** Сколько рангов эксперимента запрашивать (спека §3.4). */
export const RATING_RUNS_LIMIT = 20;
/** Порог «недостаточно данных» (FR-015). */
export const MIN_N = 5;
/** Сколько строк получают акцент топ-5. */
export const TOP_N = 5;

/** Кандидат из `/candidates`. */
export interface Candidate {
  id: string;
  displayName: string;
  config: Record<string, unknown>;
  signatureHash: string;
  isService: boolean;
}

/** Ран расчёта в объёме, нужном странице. */
export interface RatingRun {
  runId: string;
  startTime: number;
  metrics: Record<string, unknown>;
  tags: Record<string, string>;
}

/** Строка рейтинга: кандидат и его сила с границами CI. */
export interface RatingRow {
  candidateId: string;
  value: number;
  ciLower?: number;
  ciUpper?: number;
}

/** Ран, не прошедший проверку схемы, и причина (блок диагностики, E2). */
export interface RatingDiagnostic {
  runId: string;
  reason: string;
}

/** Ячейка абсолютной метрики. */
export interface AbsoluteCell {
  value?: number;
  n?: number;
  insufficient: boolean;
  ci?: string;
}

/** Строка таблицы после схлопывания полных дублей. */
export interface CollapsedRow {
  ids: string[];
  records: number;
  candidate: Candidate;
}

/** Метрики, доступные в колонках рядом с рейтингом (спека §3.9). */
export const ABSOLUTE_METRICS = ['exact_match', 'cost_per_solved_task'] as const;
export type AbsoluteMetric = (typeof ABSOLUTE_METRICS)[number];

/** Подписи колонок абсолютных метрик (единица измерения — в шапке). */
export const ABSOLUTE_LABELS: Record<AbsoluteMetric, string> = {
  exact_match: 'exact_match',
  cost_per_solved_task: 'токенов / решённую',
};

/** Значение -> число; `"NaN"` и мусор -> `undefined` (GOTCHAS п.107). */
export const toNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

/** Компактный вывод числа; пустое — прочерк. */
export const formatNumber = (value: number | undefined): string => {
  if (value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return String(Number(value.toFixed(3)));
};

const tagValue = (tags: Record<string, string>, key: string): string =>
  (tags[key] ?? '').trim();

const candidatesFromTags = (tags: Record<string, string>): string[] =>
  tagValue(tags, 'zala.matrix.models')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const isFiniteMetric = (value: unknown): boolean => toNumber(value) !== undefined;

/**
 * Рейтинговый ли ран: полный набор тегов §3.3 и конечные CI у всех.
 *
 * Повторяет серверный `is_valid_rating_run`; причина отказа — строка для
 * диагностики (E2), поэтому первый отказ возвращается как есть.
 */
export const isValidRatingRun = (
  metrics: Record<string, unknown>,
  tags: Record<string, string>,
): { valid: boolean; reason: string } => {
  if (tagValue(tags, 'zala.rating').toLowerCase() !== 'true') {
    return { valid: false, reason: 'нет тега zala.rating=true' };
  }
  if (!tagValue(tags, 'zala.judge.stamp')) {
    return { valid: false, reason: 'нет тега zala.judge.stamp' };
  }
  if (!tagValue(tags, 'zala.rating.dataset')) {
    return { valid: false, reason: 'нет тега zala.rating.dataset' };
  }
  const candidates = candidatesFromTags(tags);
  if (candidates.length === 0) {
    return { valid: false, reason: 'нет тега zala.matrix.models' };
  }
  if (!tagValue(tags, 'zala.matrix.judges')) {
    return { valid: false, reason: 'нет тега zala.matrix.judges' };
  }
  const samples = tagValue(tags, 'zala.matrix.samples');
  if (!samples) {
    return { valid: false, reason: 'нет тега zala.matrix.samples' };
  }
  const samplesNumber = Number(samples);
  if (!Number.isFinite(samplesNumber) || samplesNumber <= 0) {
    return { valid: false, reason: `тег zala.matrix.samples не положителен: ${samples}` };
  }
  for (const candidate of candidates) {
    if (!tagValue(tags, `zala.matrix.run.${candidate}`)) {
      return { valid: false, reason: `нет тега zala.matrix.run.${candidate}` };
    }
  }
  for (const candidate of candidates) {
    const base = `zala.rating.${candidate}`;
    if (!isFiniteMetric(metrics[base])) {
      return { valid: false, reason: `нет конечной метрики ${base}` };
    }
    const low = toNumber(metrics[`${base}.ci_low`]);
    const high = toNumber(metrics[`${base}.ci_high`]);
    if (low === undefined) {
      return { valid: false, reason: `нет конечной границы CI ${base}.ci_low` };
    }
    if (high === undefined) {
      return { valid: false, reason: `нет конечной границы CI ${base}.ci_high` };
    }
    if (low > high) {
      return { valid: false, reason: `границы CI ${base} перевёрнуты` };
    }
  }
  return { valid: true, reason: '' };
};

/**
 * Самый свежий валидный ран; невалидные — в диагностику с причиной.
 *
 * Правило §3.4: отбросить не прошедшие проверку, из оставшихся взять
 * самый свежий `startTime`; при равенстве — больший `runId` (E3).
 */
export const pickRatingRun = (
  runs: RatingRun[],
): { run: RatingRun | null; diagnostics: RatingDiagnostic[] } => {
  const diagnostics: RatingDiagnostic[] = [];
  const valid: RatingRun[] = [];
  runs.forEach((run) => {
    const verdict = isValidRatingRun(run.metrics, run.tags);
    if (verdict.valid) {
      valid.push(run);
    } else {
      diagnostics.push({ runId: run.runId, reason: verdict.reason });
    }
  });
  if (valid.length === 0) {
    return { run: null, diagnostics };
  }
  const picked = valid.reduce((best, run) => {
    if (run.startTime > best.startTime) {
      return run;
    }
    if (run.startTime === best.startTime && run.runId > best.runId) {
      return run;
    }
    return best;
  }, valid[0]);
  return { run: picked, diagnostics };
};

/** Строки рейтинга: только кандидаты с конечным значением (§3.3). */
export const parseRatingRows = (
  metrics: Record<string, unknown>,
  tags: Record<string, string>,
): RatingRow[] =>
  candidatesFromTags(tags).flatMap((candidateId) => {
    const value = toNumber(metrics[`zala.rating.${candidateId}`]);
    if (value === undefined) {
      return [];
    }
    return [
      {
        candidateId,
        value,
        ciLower: toNumber(metrics[`zala.rating.${candidateId}.ci_low`]),
        ciUpper: toNumber(metrics[`zala.rating.${candidateId}.ci_high`]),
      },
    ];
  });

/** Поля суффикса в фиксированном порядке (§3.5). */
const SUFFIX_FIELDS: Array<[string, string]> = [
  ['quant', 'quantization'],
  ['engine', 'engine'],
  ['T', 'temperature'],
  ['effort', 'reasoning_effort'],
];

const configValue = (candidate: Candidate, key: string): string => {
  const direct = candidate.config[key];
  if (direct !== undefined && direct !== null && direct !== '') {
    return String(direct);
  }
  const knobs = candidate.config['knobs'];
  if (knobs && typeof knobs === 'object') {
    const nested = (knobs as Record<string, unknown>)[key];
    if (nested !== undefined && nested !== null && nested !== '') {
      return String(nested);
    }
  }
  return '';
};

/**
 * Подпись строки (§3.5): суффикс конфигурации — только у различающихся
 * по имени кандидатов, порядок полей фиксирован, пустые пропускаются.
 */
export const buildLabel = (candidate: Candidate, all: Candidate[]): string => {
  const base = candidate.displayName || candidate.id;
  const duplicated = all.some(
    (other) => other.id !== candidate.id && (other.displayName || other.id) === base,
  );
  if (!duplicated) {
    return base;
  }
  const parts = SUFFIX_FIELDS.map(([label, key]) => {
    const value = configValue(candidate, key);
    return value ? `${label}=${value}` : '';
  }).filter(Boolean);
  return parts.length > 0 ? `${base} · ${parts.join(' · ')}` : base;
};

/** Схлопывание полных дублей по `signatureHash` (§3.5, E10). */
export const collapseDuplicates = (candidates: Candidate[]): CollapsedRow[] => {
  const order: string[] = [];
  const byHash = new Map<string, CollapsedRow>();
  candidates.forEach((candidate) => {
    const hash = candidate.signatureHash || candidate.id;
    const existing = byHash.get(hash);
    if (existing) {
      existing.ids.push(candidate.id);
      existing.records += 1;
      return;
    }
    order.push(hash);
    byHash.set(hash, { ids: [candidate.id], records: 1, candidate });
  });
  return order.map((hash) => byHash.get(hash) as CollapsedRow);
};

/** Порядок строк: ручной топ первым, остальные — по убыванию рейтинга (§3.6). */
export const orderRows = <T extends { candidateId: string; value?: number }>(
  rows: T[],
  manualOrder: string[],
): T[] => {
  const byId = new Map(rows.map((row) => [row.candidateId, row]));
  const ordered: T[] = [];
  manualOrder.forEach((id) => {
    const row = byId.get(id);
    if (row && !ordered.includes(row)) {
      ordered.push(row);
    }
  });
  const rest = rows
    .filter((row) => !ordered.includes(row))
    .sort((left, right) => (right.value ?? 0) - (left.value ?? 0));
  return [...ordered, ...rest];
};

/** Число вызовов расчёта (§3.10): судейства плюс генерации. */
export const computeCalls = (candidates: number, judges: number, samples: number): number =>
  candidates * judges * samples + candidates * samples;

/**
 * Сравнимость с текущим судейством (§3.8): строковое сравнение штампов.
 * Эталона нет — плашек нет (E12).
 */
export const isComparable = (stamp: string, currentStamp: string): boolean =>
  !currentStamp || stamp === currentStamp;

/** Ячейка абсолютной метрики (§3.9): значение, n, недостаточность данных. */
export const absoluteCell = (
  run: { metrics: Record<string, unknown>; tags: Record<string, string> },
  metric: AbsoluteMetric,
): AbsoluteCell => {
  const key = `zala.metric.${metric}`;
  const value = toNumber(run.metrics[key]);
  const n = toNumber(run.tags[`${key}.n`]);
  const status = run.tags[`${key}.status`] ?? 'ok';
  const low = toNumber(run.metrics[`${key}.ci_lower`]);
  const high = toNumber(run.metrics[`${key}.ci_upper`]);
  return {
    value,
    n,
    insufficient: status === 'insufficient_data' || n === undefined || n < MIN_N,
    ci: low !== undefined && high !== undefined ? `[${formatNumber(low)}…${formatNumber(high)}]` : undefined,
  };
};

/**
 * Судья упёрся в потолок шкалы (§3.11): медианы у всех = 10 и Δ = 0.
 * Тогда порядок держится только на попарных исходах — нужен баннер.
 */
export const isCeilingSaturated = (
  metrics: Record<string, unknown>,
  tags: Record<string, string>,
): boolean => {
  const candidates = candidatesFromTags(tags);
  if (candidates.length === 0) {
    return false;
  }
  const delta = toNumber(metrics['zala.rating.self_preference.delta']);
  if (delta !== 0) {
    return false;
  }
  return candidates.every((candidate) => toNumber(metrics[`zala.rating.median.${candidate}`]) === 10);
};

/** Конфиг прогона из параметра `metadata` (для сопоставления с кандидатом). */
const runConfig = (run: ZalaRunSummary): Record<string, unknown> => {
  const raw = run.params?.['metadata'];
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as { zala_run_config?: Record<string, unknown> };
    return parsed.zala_run_config ?? {};
  } catch {
    return {};
  }
};

/** Совпадает ли прогон с кандидатом по модели, квантизации и температуре. */
const runMatchesCandidate = (run: ZalaRunSummary, candidate: Candidate): boolean => {
  const config = runConfig(run);
  const model = normalizeModelName(String(config['model'] ?? run.model)).split('/').pop()?.toLowerCase();
  const candidateModel = normalizeModelName(String(candidate.config['model'] ?? ''))
    .split('/')
    .pop()
    ?.toLowerCase();
  if (!model || !candidateModel || model !== candidateModel) {
    return false;
  }
  const runKnobs = (config['knobs'] ?? {}) as Record<string, unknown>;
  const candidateKnobs = (candidate.config['knobs'] ?? {}) as Record<string, unknown>;
  const runTemperature = toNumber(runKnobs['temperature']);
  const candidateTemperature = toNumber(candidateKnobs['temperature']);
  if (runTemperature !== undefined && candidateTemperature !== undefined && runTemperature !== candidateTemperature) {
    return false;
  }
  const runQuantization = String(config['quantization'] ?? 'none');
  const candidateQuantization = String(candidate.config['quantization'] ?? 'none');
  return runQuantization === candidateQuantization;
};

/** Кандидаты из `/candidates` (служебные отсекает сервер). */
export const fetchCandidates = async (token: string): Promise<Candidate[]> => {
  const response = await fetch(`${getApiBase()}/candidates`, {
    headers: token ? { 'X-Zala-Token': token } : {},
  });
  if (!response.ok) {
    throw new Error(`GET /candidates: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { candidates?: Array<Record<string, unknown>> };
  return (payload.candidates ?? []).map((item) => ({
    id: String(item['id'] ?? ''),
    displayName: String(item['display_name'] ?? item['id'] ?? ''),
    config: (item['config'] ?? {}) as Record<string, unknown>,
    signatureHash: String(item['signature_hash'] ?? ''),
    isService: Boolean(item['is_service']),
  }));
};

/** Ручной топ: порядок id; недоступность API не роняет страницу (E24). */
export const fetchManualOrder = async (token: string): Promise<string[]> => {
  try {
    const response = await fetch(`${getApiBase()}/ranking/manual`, {
      headers: token ? { 'X-Zala-Token': token } : {},
    });
    if (!response.ok) {
      return [];
    }
    const payload = (await response.json()) as { items?: Array<{ candidate_id?: string }> };
    return (payload.items ?? [])
      .map((item) => String(item['candidate_id'] ?? ''))
      .filter(Boolean);
  } catch {
    return [];
  }
};

/** id эксперимента `zala-rating` (нет эксперимента — `null`). */
export const findRatingExperimentId = async (): Promise<string | null> => {
  const experiments = await listExperiments();
  return experiments.find((item) => item.name === RATING_EXPERIMENT)?.experimentId ?? null;
};

/** Раны расчёта из MLflow (свежие сверху, лимит §3.4). */
export const fetchRatingRuns = async (experimentId: string): Promise<RatingRun[]> => {
  const page = await searchZalaRuns([experimentId], { limit: RATING_RUNS_LIMIT });
  return page.runs.map((run) => ({
    runId: run.runId,
    startTime: run.startTime,
    metrics: run.metrics as Record<string, unknown>,
    tags: run.tags,
  }));
};

/**
 * Эталон текущего судейства: `zala.judge.stamp` самого свежего судейского
 * прогона (§3.8). Нет такого — пустая строка (плашек не будет).
 *
 * Раны эксперимента `zala-rating` исключаются: ран расчёта сам несёт штамп
 * судей и всегда оказывается свежее своих источников — без исключения
 * эталон совпадал бы сам с собой и плашка не появлялась бы никогда.
 */
export const fetchCurrentJudgeStamp = async (
  experimentIds: string[],
  ratingExperimentId: string,
): Promise<string> => {
  const sourceIds = experimentIds.filter((id) => id !== ratingExperimentId);
  if (sourceIds.length === 0) {
    return '';
  }
  const page = await searchZalaRuns(sourceIds, { limit: 200 });
  const stamped = page.runs
    .filter((run) => readStamp(run.tags).judgeStamp)
    .sort((left, right) => right.startTime - left.startTime);
  return stamped[0] ? readStamp(stamped[0].tags).judgeStamp ?? '' : '';
};

/**
 * Абсолютные метрики кандидатов на датасете (§3.9): самый свежий прогон
 * кандидата на этом датасете, по ячейке на метрику.
 */
export const fetchAbsoluteMetrics = async (
  experimentIds: string[],
  candidates: Candidate[],
  dataset: string,
  knownRuns?: ZalaRunSummary[],
): Promise<Map<string, Record<AbsoluteMetric, AbsoluteCell>>> => {
  const result = new Map<string, Record<AbsoluteMetric, AbsoluteCell>>();
  if (candidates.length === 0 || !dataset) {
    return result;
  }
  const runs = knownRuns ?? (experimentIds.length > 0 ? (await searchZalaRuns(experimentIds, { limit: 200 })).runs : []);
  const byCandidate = new Map<string, ZalaRunSummary>();
  runs.forEach((run) => {
    if (run.dataset !== dataset) {
      return;
    }
    candidates.forEach((candidate) => {
      if (!runMatchesCandidate(run, candidate)) {
        return;
      }
      const previous = byCandidate.get(candidate.id);
      if (!previous || run.startTime > previous.startTime) {
        byCandidate.set(candidate.id, run);
      }
    });
  });
  byCandidate.forEach((run, candidateId) => {
    const cells = {} as Record<AbsoluteMetric, AbsoluteCell>;
    ABSOLUTE_METRICS.forEach((metric) => {
      cells[metric] = absoluteCell({ metrics: run.metrics, tags: run.tags }, metric);
    });
    result.set(candidateId, cells);
  });
  return result;
};

/** Скрытые кандидаты (блок «скрытые», §3.7). */
export const fetchHiddenCandidates = async (token: string): Promise<Candidate[]> => {
  const response = await fetch(`${getApiBase()}/candidates?hidden=true`, {
    headers: token ? { 'X-Zala-Token': token } : {},
  });
  if (!response.ok) {
    throw new Error(`GET /candidates?hidden=true: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { candidates?: Array<Record<string, unknown>> };
  return (payload.candidates ?? []).map((item) => ({
    id: String(item['id'] ?? ''),
    displayName: String(item['display_name'] ?? item['id'] ?? ''),
    config: (item['config'] ?? {}) as Record<string, unknown>,
    signatureHash: String(item['signature_hash'] ?? ''),
    isService: Boolean(item['is_service']),
  }));
};

/** Вернуть скрытого кандидата в таблицу (§3.7, E5). */
export const unhideCandidate = async (candidateId: string, token: string): Promise<void> => {
  const response = await fetch(`${getApiBase()}/candidates/${encodeURIComponent(candidateId)}/hide`, {
    method: 'DELETE',
    headers: token ? { 'X-Zala-Token': token } : {},
  });
  if (!response.ok) {
    throw new Error(`DELETE /candidates/${candidateId}/hide: HTTP ${response.status}`);
  }
};

/**
 * Есть ли у рана артефакты судей (вкладка «Матрица судей» видна только
 * тогда, когда они есть, §3.5). Проверяется первый прогон из тегов.
 */
export const hasJudgeArtifacts = async (run: RatingRun): Promise<boolean> => {
  const runId = Object.entries(run.tags).find(([key]) => key.startsWith('zala.matrix.run.'))?.[1];
  if (!runId) {
    return false;
  }
  try {
    const response = await fetch(
      `/get-artifact?run_uuid=${encodeURIComponent(runId)}&path=judge_calls.jsonl`,
    );
    return response.ok;
  } catch {
    return false;
  }
};
