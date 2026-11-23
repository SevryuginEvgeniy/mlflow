/**
 * ZALABench — клиент списка прогонов `GET /runs` и `GET /runs/{id}` (§3.2).
 *
 * Базовый URL берётся из `jobsApi` (тот же сервис `zalabench-api`), своего
 * вычисления адреса здесь нет. Read-only GET — без токена (GOTCHAS п.208).
 *
 * Здесь же живёт URL-контракт §3.3: фильтры экрана — это query одного роута
 * `/#/zala`, поэтому разбор и сборка query — чистые функции без React.
 */

import { ZalaApiError, getApiBase } from '../jobsApi';
import type { ZalaRunSample } from '../jobsApi';

/** Значение «любой» для измерений фасетов (совпадает с API, §3.2). */
export const ANY_VALUE = '__any__';

/**
 * Значение `experiment`, означающее «все эксперименты» (§3.2).
 *
 * Литерал сервера (`routes_runs.py:84`, `ALL_EXPERIMENTS`). Дефолт API —
 * `zalabench`, поэтому UI обязан передавать значение явно: иначе прогоны
 * из других экспериментов на экран не попадают.
 */
export const EXPERIMENT_ALL = '__all__';

/** Допустимые размеры страницы (§3.2). */
export const RUNS_PAGE_LIMITS = [50, 100, 200] as const;

/** Размер страницы списка. */
export type RunsLimit = (typeof RUNS_PAGE_LIMITS)[number];

/** Окно по `start_time` (§3.2). */
export type RunsDays = '1' | '7' | '30' | 'all';

/** Размер страницы по умолчанию (§3.2). */
export const DEFAULT_LIMIT: RunsLimit = 100;

/**
 * Размер страницы сэмплов: дефолт сервиса (D7-36, `DEFAULT_SAMPLE_PAGE_LIMIT`).
 *
 * Клиент передаёт его явно. Без `limit` сервис отдаёт те же 50, но клиент не
 * знает, сколько он запросил, и не может отличить «все сэмплы» от «первой
 * страницы» — вкладка «Сэмплы» молча показывала 50 из 295 (D7-F).
 */
export const SAMPLES_PAGE_SIZE = 50;

/** N-X штамп прогона: 5 полей `zala.nx.*` + штамп судьи (§3.2). */
export interface NXStamp {
  dataset: string | null;
  scoring: string | null;
  judge: string | null;
  ground_truth: string | null;
  prompts: string | null;
  judge_stamp: string | null;
}

/** Строка списка прогонов (§3.2). */
export interface RunRowData {
  run_id: string;
  run_name: string;
  model: string;
  dataset: string;
  status: string;
  start_time: number;
  stamp: NXStamp;
  key_metric: number | null;
  key_metric_name: string | null;
  group_id: string | null;
}

/** Пункт фасета (§3.2). */
export interface FacetItem {
  name: string;
  count: number;
  comparable_count: number;
}

/** Фасеты списка (§3.2). */
export interface RunsFacets {
  datasets: FacetItem[];
  models: FacetItem[];
  statuses: FacetItem[];
}

/** Страница списка (§3.2). */
export interface RunsPageData {
  items: RunRowData[];
  total: number;
  total_is_lower_bound: boolean;
  facets: RunsFacets;
  next_cursor: string | null;
}

/** Параметры `GET /runs` (§3.2). */
export interface RunsQuery {
  experiment?: string;
  dataset?: string;
  model?: string;
  status?: string;
  days?: RunsDays;
  q?: string;
  limit?: RunsLimit;
  cursor?: string;
}

/** Состояние фильтров экрана — ровно ключи URL-контракта §3.3. */
export interface RunsFilters {
  experiment: string;
  dataset: string;
  model: string;
  status: string;
  days: RunsDays;
  q: string;
  limit: RunsLimit;
}

/** Фильтры по умолчанию: все эксперименты, ничего не выбрано, окно «всё», страница 100. */
export const DEFAULT_FILTERS: RunsFilters = {
  experiment: EXPERIMENT_ALL,
  dataset: ANY_VALUE,
  model: ANY_VALUE,
  status: ANY_VALUE,
  days: 'all',
  q: '',
  limit: DEFAULT_LIMIT,
};

/** Ключи URL, принадлежащие фильтрам (остальные — `a`, `b` — не трогаем). */
const FILTER_KEYS = ['experiment', 'dataset', 'model', 'status', 'days', 'q', 'limit'] as const;

const isLimit = (value: number): value is RunsLimit => (RUNS_PAGE_LIMITS as readonly number[]).includes(value);

const isDays = (value: string | null): value is RunsDays =>
  value === '1' || value === '7' || value === '30' || value === 'all';

/** Читает фильтры из query (§3.3). Неизвестные значения — дефолт. */
export const filtersFromParams = (params: URLSearchParams): RunsFilters => {
  const rawLimit = Number(params.get('limit'));
  const rawDays = params.get('days');
  return {
    experiment: params.get('experiment') || EXPERIMENT_ALL,
    dataset: params.get('dataset') || ANY_VALUE,
    model: params.get('model') || ANY_VALUE,
    status: params.get('status') || ANY_VALUE,
    days: isDays(rawDays) ? rawDays : 'all',
    q: params.get('q') || '',
    limit: isLimit(rawLimit) ? rawLimit : DEFAULT_LIMIT,
  };
};

/** Пишет фильтры в query: пустые значения не пишем, `limit` — только не дефолт. */
export const filtersToParams = (filters: RunsFilters): Record<string, string> => {
  const result: Record<string, string> = {};
  if (filters.experiment !== EXPERIMENT_ALL) {
    result['experiment'] = filters.experiment;
  }
  if (filters.dataset !== ANY_VALUE) {
    result['dataset'] = filters.dataset;
  }
  if (filters.model !== ANY_VALUE) {
    result['model'] = filters.model;
  }
  if (filters.status !== ANY_VALUE) {
    result['status'] = filters.status;
  }
  if (filters.days !== 'all') {
    result['days'] = filters.days;
  }
  if (filters.q.trim()) {
    result['q'] = filters.q;
  }
  if (filters.limit !== DEFAULT_LIMIT) {
    result['limit'] = String(filters.limit);
  }
  return result;
};

/**
 * Новый query с применёнными фильтрами (§3.3).
 *
 * Ключи вне фильтров (`a`, `b`) сохраняются как есть: смена фильтра не
 * сбрасывает выбранные для сравнения прогоны, даже если они выпали из
 * выборки — их догружает `GET /runs/{id}`.
 */
export const applyFilters = (current: URLSearchParams, filters: RunsFilters): URLSearchParams => {
  const next = new URLSearchParams();
  current.forEach((value, key) => {
    if (!(FILTER_KEYS as readonly string[]).includes(key)) {
      next.set(key, value);
    }
  });
  const written = filtersToParams(filters);
  Object.keys(written).forEach((key) => next.set(key, written[key]));
  return next;
};

/** Есть ли хоть один активный фильтр (для E2 «Сбросить фильтры»). */
export const hasActiveFilters = (filters: RunsFilters): boolean =>
  filters.experiment !== EXPERIMENT_ALL ||
  filters.dataset !== ANY_VALUE ||
  filters.model !== ANY_VALUE ||
  filters.status !== ANY_VALUE ||
  filters.days !== 'all' ||
  filters.q.trim().length > 0;

/**
 * Сборка query `GET /runs` (§3.2). Значения кодирует `URLSearchParams`.
 *
 * `experiment` пишется всегда: дефолт API — `zalabench`, и без явного
 * значения страница молча показывает один эксперимент (§3.2).
 */
export const buildRunsQuery = (query: RunsQuery = {}): string => {
  const params = new URLSearchParams();
  params.set('experiment', query.experiment || EXPERIMENT_ALL);
  if (query.dataset && query.dataset !== ANY_VALUE) {
    params.set('dataset', query.dataset);
  }
  if (query.model && query.model !== ANY_VALUE) {
    params.set('model', query.model);
  }
  if (query.status && query.status !== ANY_VALUE) {
    params.set('status', query.status);
  }
  if (query.days && query.days !== 'all') {
    params.set('days', query.days);
  }
  if (query.q && query.q.trim()) {
    params.set('q', query.q.trim());
  }
  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }
  if (query.cursor) {
    params.set('cursor', query.cursor);
  }
  return params.toString();
};

type JsonRecord = Record<string, unknown>;

const asRecord = (value: unknown): JsonRecord | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null;

const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

const asNullableString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

/** Число из JSON; `NaN`/`Infinity` строкой (GOTCHAS п.107) — не число. */
const asFiniteNumber = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

const asCount = (value: unknown): number => asFiniteNumber(value) ?? 0;

/** Разбор `NXStampOut`; отсутствующие поля — `null`, а не строка «null». */
export const parseStamp = (value: unknown): NXStamp => {
  const raw = asRecord(value) ?? {};
  return {
    dataset: asNullableString(raw['dataset']),
    scoring: asNullableString(raw['scoring']),
    judge: asNullableString(raw['judge']),
    ground_truth: asNullableString(raw['ground_truth']),
    prompts: asNullableString(raw['prompts']),
    judge_stamp: asNullableString(raw['judge_stamp']),
  };
};

/** Разбор `RunRow` (§3.2). Без `run_id` строка бессмысленна — ошибка. */
export const parseRunRow = (value: unknown): RunRowData => {
  const raw = asRecord(value);
  if (!raw) {
    throw new Error('RunRow: ожидался объект');
  }
  const runId = asString(raw['run_id']);
  if (!runId) {
    throw new Error('RunRow: нет run_id');
  }
  return {
    run_id: runId,
    run_name: asString(raw['run_name'], runId),
    model: asString(raw['model'], '—'),
    dataset: asString(raw['dataset'], '—'),
    status: asString(raw['status'], '—'),
    start_time: asCount(raw['start_time']),
    stamp: parseStamp(raw['stamp']),
    key_metric: asFiniteNumber(raw['key_metric']),
    key_metric_name: asNullableString(raw['key_metric_name']),
    group_id: asNullableString(raw['group_id']),
  };
};

const parseFacetItems = (value: unknown): FacetItem[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.reduce<FacetItem[]>((acc, item) => {
    const raw = asRecord(item);
    const name = raw ? asString(raw['name']) : '';
    if (raw && name) {
      acc.push({
        name,
        count: asCount(raw['count']),
        comparable_count: asCount(raw['comparable_count']),
      });
    }
    return acc;
  }, []);
};

const parseFacets = (value: unknown): RunsFacets => {
  const raw = asRecord(value) ?? {};
  return {
    datasets: parseFacetItems(raw['datasets']),
    models: parseFacetItems(raw['models']),
    statuses: parseFacetItems(raw['statuses']),
  };
};

/**
 * Разбор `RunsPageOut` (§3.2).
 *
 * Битые строки пропускаются, а не роняют страницу: одна испорченная запись
 * не должна превращать экран в белый. `total_is_lower_bound` — флаг капа
 * 1000 (E16).
 */
export const parseRunsPage = (value: unknown): RunsPageData => {
  const raw = asRecord(value);
  if (!raw) {
    throw new Error('RunsPageOut: ожидался объект');
  }
  const items: RunRowData[] = [];
  if (Array.isArray(raw['items'])) {
    raw['items'].forEach((item) => {
      try {
        items.push(parseRunRow(item));
      } catch {
        // Строка без run_id — пропускаем.
      }
    });
  }
  return {
    items,
    total: asCount(raw['total']),
    total_is_lower_bound: raw['total_is_lower_bound'] === true,
    facets: parseFacets(raw['facets']),
    next_cursor: asNullableString(raw['next_cursor']),
  };
};

/** Тело ошибки сервиса: `detail` FastAPI, иначе текст ответа. */
const errorDetail = async (response: Response): Promise<string> => {
  try {
    const payload: unknown = await response.json();
    const raw = asRecord(payload);
    const detail = raw ? raw['detail'] : undefined;
    if (typeof detail === 'string' && detail) {
      return detail;
    }
    return payload === undefined ? '' : JSON.stringify(payload);
  } catch {
    return response.text().catch(() => '');
  }
};

const request = async <T>(path: string, signal?: AbortSignal): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${getApiBase()}${path}`, { signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new ZalaApiError(`Сервис недоступен: ${message}`, 0);
  }
  if (!response.ok) {
    const detail = await errorDetail(response);
    throw new ZalaApiError(detail || `HTTP ${response.status}`, response.status);
  }
  try {
    return (await response.json()) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ZalaApiError(`Некорректный ответ сервиса: ${message}`, response.status);
  }
};

/** `GET /runs` — страница списка с фасетами (§3.2). */
export const fetchRuns = async (query: RunsQuery = {}, signal?: AbortSignal): Promise<RunsPageData> => {
  const qs = buildRunsQuery(query);
  const payload = await request<unknown>(`/runs${qs ? `?${qs}` : ''}`, signal);
  return parseRunsPage(payload);
};

/** `GET /runs/{run_id}` — одна строка, в том числе вне текущего фильтра (§3.3). */
export const fetchRun = async (runId: string, signal?: AbortSignal): Promise<RunRowData> => {
  const payload = await request<unknown>(`/runs/${encodeURIComponent(runId)}`, signal);
  return parseRunRow(payload);
};

/** Прерван ли запрос (AbortController) — такой ответ не показываем как ошибку. */
export const isAbortError = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

/**
 * Сэмпл с телеметрией Ф11 §2.2: время начала, обрезка и reasoning.
 *
 * Базовые поля — `ZalaRunSample` из `jobsApi`; телеметрия разбирается здесь,
 * потому что сервис отдаёт её только в `GET /runs/{id}/samples` (Ф11 §2.1).
 */
export interface RunSampleData extends ZalaRunSample {
  /** Время начала сэмпла, мс; `null` — сервис его не отдал. */
  startedAt: number | null;
  /** Причина остановки генерации (`max_tokens` и т.п.). */
  stopReason: string | null;
  /** Ответ обрезан по лимиту токенов. */
  truncated: boolean;
  /** ТОЛЬКО точное `reasoning_tokens` от провайдера. */
  reasoningTokens: number | null;
  /** Оценка по тексту reasoning, если точного значения нет. */
  reasoningTokensEstimated: number | null;
  /** Длина текста reasoning в символах. */
  reasoningChars: number | null;
}

/** Параметры страницы `GET /runs/{id}/samples` (D7-36). */
export interface RunSamplesPage {
  /** Размер страницы; не задан — дефолт сервиса (`SAMPLES_PAGE_SIZE`). */
  limit?: number;
  /** С какого сэмпла начинать; 0 — первая страница. */
  offset?: number;
}

/** Ответ `GET /runs/{id}/samples`: страница сэмплов и признак «лог ещё не залит». */
export interface RunSamplesData {
  samples: RunSampleData[];
  /** Ф11 §2.1: `.eval` ещё не залит (ран идёт) — сэмплов пока нет. */
  pending: boolean;
  /** Статус рана в MLflow, если сервис его назвал. */
  runStatus: string | null;
  /** Сколько сэмплов объявлено в логе (D7-36); сервис не назвал — длина страницы. */
  total: number;
  /** За показанными остались ещё сэмплы (D7-36). */
  hasMore: boolean;
}

/** Время из ISO-строки сервиса в мс; пустое/битое — `null`. */
const asTimestamp = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== 'string' || !value) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

/** Разбор `RunSampleOut` (Ф11 §2.2). Без `sample_id` строка бессмысленна. */
export const parseRunSample = (value: unknown): RunSampleData => {
  const raw = asRecord(value);
  if (!raw) {
    throw new Error('RunSampleOut: ожидался объект');
  }
  const sampleId = asString(raw['sample_id']);
  if (!sampleId) {
    throw new Error('RunSampleOut: нет sample_id');
  }
  return {
    sampleId,
    input: asString(raw['input']),
    output: asString(raw['output']),
    target: asNullableString(raw['target']),
    score: asFiniteNumber(raw['score']),
    scorerName: asNullableString(raw['scorer_name']),
    verdict: raw['verdict'] ?? null,
    explanation: asNullableString(raw['explanation']),
    judgeModel: asNullableString(raw['judge_model']),
    judgeScore: asFiniteNumber(raw['judge_score']),
    judgeRationale: asNullableString(raw['judge_rationale']),
    judgeKind: asNullableString(raw['judge_kind']),
    judgeInputTokens: asFiniteNumber(raw['judge_input_tokens']),
    judgeOutputTokens: asFiniteNumber(raw['judge_output_tokens']),
    startedAt: asTimestamp(raw['started_at']),
    stopReason: asNullableString(raw['stop_reason']),
    truncated: raw['truncated'] === true,
    reasoningTokens: asFiniteNumber(raw['reasoning_tokens']),
    reasoningTokensEstimated: asFiniteNumber(raw['reasoning_tokens_estimated']),
    reasoningChars: asFiniteNumber(raw['reasoning_chars']),
  };
};

/**
 * `GET /runs/{run_id}/samples` (Ф11 §2.1) — страница сэмплов вместе с `pending`.
 *
 * D7-36: сервис отдаёт страницу (`limit` по умолчанию 50, `offset` — с какого
 * сэмпла), `total` и `has_more`. Клиент передаёт `limit` явно
 * (`SAMPLES_PAGE_SIZE`): иначе «страница» и «весь лог» неразличимы, и вкладка
 * «Сэмплы» молча показывала 50 из 295 (D7-F).
 *
 * Битый сэмпл пропускается, а не роняет вкладку: одна испорченная запись не
 * должна превращать экран в белый.
 */
export const fetchRunSamples = async (
  runId: string,
  page: RunSamplesPage = {},
  signal?: AbortSignal,
): Promise<RunSamplesData> => {
  const params = new URLSearchParams();
  if (page.limit !== undefined) {
    params.set('limit', String(page.limit));
  }
  if (page.offset !== undefined && page.offset > 0) {
    params.set('offset', String(page.offset));
  }
  const qs = params.toString();
  const payload = await request<unknown>(`/runs/${encodeURIComponent(runId)}/samples${qs ? `?${qs}` : ''}`, signal);
  const raw = asRecord(payload);
  if (!raw) {
    throw new ZalaApiError('RunSamplesOut: ожидался объект', 200);
  }
  const samples: RunSampleData[] = [];
  if (Array.isArray(raw['samples'])) {
    raw['samples'].forEach((item) => {
      try {
        samples.push(parseRunSample(item));
      } catch {
        // Строка без sample_id — пропускаем.
      }
    });
  }
  const total = asFiniteNumber(raw['total']);
  return {
    samples,
    pending: raw['pending'] === true,
    runStatus: asNullableString(raw['run_status']),
    // Сервис до D7-36 не отдавал `total`: тогда страница и есть весь лог.
    // Верхнюю границу здесь не навязываем: сколько прочитано, знает клиент.
    total: total === null ? samples.length : total,
    hasMore: raw['has_more'] === true,
  };
};
