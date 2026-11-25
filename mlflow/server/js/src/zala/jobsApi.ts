/**
 * ZALABench — клиент сервиса `zalabench-api` для вкладки планировщика (Ф4.2).
 *
 * Данные очереди живут в нашей БД (`zala.*`), MLflow о них не знает,
 * поэтому страница ходит в FastAPI-сервис, а не в MLflow REST.
 *
 * Read-only GET — без токена; управляющие POST — с `X-Zala-Token`.
 * Не `Authorization`: за прокси на нём `auth_basic`, и браузерный Bearer
 * перетирал пароль входа — прокси отвечал 401 на каждый POST.
 */

/**
 * Базовый URL сервиса.
 *
 * Приоритет источников:
 * 1. `localStorage['zala.apiBase']` — ручное переопределение без пересборки;
 * 2. build-time `REACT_APP_ZALA_API_BASE` — абсолютный URL (прод за прокси);
 * 3. вычисление от адреса страницы: тот же хост, порт из
 *    `REACT_APP_ZALA_API_PORT` (по умолчанию 8000).
 *
 * Вариант 3 убирает хардкод `127.0.0.1`: UI, открытый по IP или имени
 * хоста, обращается к API на том же хосте, а не к localhost браузера.
 */
const BUILD_API_BASE = (process.env['REACT_APP_ZALA_API_BASE'] || '').trim();
const BUILD_API_PORT = (process.env['REACT_APP_ZALA_API_PORT'] || '8000').trim();

/** Базовый URL по умолчанию: build-time env или адрес страницы + порт API. */
const defaultApiBase = (): string => {
  if (BUILD_API_BASE) {
    return BUILD_API_BASE.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.location) {
    return `${window.location.protocol}//${window.location.hostname}:${BUILD_API_PORT}`;
  }
  return `http://127.0.0.1:${BUILD_API_PORT}`;
};

/** Текущий базовый URL (localStorage читается на каждый запрос). */
export const getApiBase = (): string => {
  try {
    // Ключ намеренно плоский (`zala.apiBase`), а не `useLocalStorage`-формат
    // с версией: переопределение задаётся вручную из консоли/доков.
    // eslint-disable-next-line @databricks/no-direct-storage -- ручной override вне React
    return localStorage.getItem('zala.apiBase') || defaultApiBase();
  } catch {
    // localStorage может быть недоступен (приватный режим) — берём дефолт.
    return defaultApiBase();
  }
};

/** Ошибка запроса с HTTP-статусом (нужен для E2: 401). */
export class ZalaApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ZalaApiError';
    this.status = status;
  }
}

/**
 * Что именно оценивает судейский job — короткой меткой для очереди.
 *
 * Разграничение «ответ / хронология» обязательно: без него не видно,
 * оценён ли текст ответа или ход решения агента.
 */
export const judgeKindsLabel = (kinds: string[]): string => {
  if (!kinds || kinds.length === 0) return '';
  const parts = kinds.map((kind) => {
    if (kind === 'trajectory') return 'хронология';
    if (kind === 'pairwise') return 'сравнение';
    return 'ответ';
  });
  return `судья: ${parts.join(' + ')}`;
};

/** Состояния активности из спеки §Состояния и пороги. */
export type ZalaJobActivityState =
  | 'starting'
  | 'waiting_model'
  | 'working'
  | 'retrying'
  | 'quiet'
  | 'stalled'
  | 'finished';

/**
 * Состояние активности прогона (спека 2026-11-10-job-activity.md §Контракт).
 *
 * Считает сервер по своим часам и отдаёт только для `running`-задач: клиент
 * не знает порогов и не выводит состояние сам. Все поля, кроме `state` и
 * `idleS`, опциональны — провайдер без usage оставляет их пустыми, и это
 * законно (E8).
 */
/**
 * Один завершённый вызов модели в истории раскрытия строки.
 *
 * `index` — номер вызова в прогоне (1, 2, …): по нему видно, что история
 * обрезана. `outcome` — `ok` либо причина повтора. Остальные поля пусты,
 * когда провайдер не отдал usage (E8).
 *
 * Ф11 §4.2: `sampleId` и `startedAt` — собственные у вызова (при параллельных
 * сэмплах чужие), `truncated`/`stopReason`/`maxTokens` показывают обрезку.
 * `reasoningTokens` — только точное значение провайдера,
 * `reasoningTokensEstimated` — оценка по тексту, и она не подменяет точное
 * поле (спека §3.3).
 */
export interface ZalaJobActivityCall {
  index: number;
  startedAt?: string | null;
  sampleId?: string | null;
  stopReason?: string | null;
  truncated?: boolean;
  maxTokens?: number | null;
  durationS?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
  reasoningTokensEstimated?: number | null;
  reasoningChars?: number | null;
  tokensPerSec?: number | null;
  outcome?: string | null;
}

export interface ZalaJobActivity {
  state: ZalaJobActivityState;
  /** Секунды с последнего события по часам сервера. */
  idleS: number;
  sampleId?: string | null;
  sampleStartedAt?: string | null;
  modelCallStartedAt?: string | null;
  lastActivityAt?: string | null;
  lastActivityKind?: string | null;
  workerHeartbeatAt?: string | null;
  /** Завершённых вызовов модели в этом job; `null` — данных ещё нет. */
  callsTotal?: number | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
  lastCallDurationS?: number | null;
  lastCallOutputTokens?: number | null;
  lastCallTokensPerSec?: number | null;
  tokensPerSecAvg?: number | null;
  retriesTotal?: number | null;
  lastError?: string | null;
  /** Остаток до watchdog, если он задан; в минус не уходит (E9). */
  watchdogRemainingS?: number | null;
  /** Последние вызовы модели, старые первыми; пусто — истории ещё нет. */
  recentCalls?: ZalaJobActivityCall[];
}

/** Job очереди (JobOut из zalabench-api). */
export interface ZalaJob {
  jobId: string;
  taskName: string;
  status: string;
  model: string;
  dataset: string;
  scheduledAt: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  attempts: number;
  progressDone: number;
  progressTotal: number | null;
  error: string | null;
  rolledOver: boolean;
  /** MLflow-эксперимент прогона (Ф5.6). */
  experiment: string;
  /** Ф5.2: составной прогон, к которому относится задача (`null` — одиночная). */
  groupId: string | null;
  /** Ф5.8e: приоритет очереди 0..10 (больше = раньше). */
  priority: number;
  /** Ф5.8e: watchdog задачи в секундах (`null` — без лимита). */
  timeLimitS: number | null;
  /** Ф5.8e: роли моделей (`judge`/`grader`/`user`) -> кластерный алиас. */
  modelRoles: Record<string, string>;
  /**
   * Ф5.8d S2 (#20): сколько pending-задач того же кластера впереди.
   *
   * Ненулевое значение у pending judge-job значит «кластер-судья занят»:
   * оценка появится после этих задач.
   */
  queueAhead: number;
  /** Что оценивает судейский job (`single`/`pairwise`/`trajectory`); пусто у прогонов. */
  judgeKinds: string[];
  /**
   * Живая активность (спека 2026-11-10): только у `running`, иначе `null`.
   *
   * Необязательное поле — чтобы фикстуры старых тестов не пришлось править;
   * `toZalaJob` всегда ставит `null`, когда сервер активности не отдал.
   */
  activity?: ZalaJobActivity | null;
}

/** Тело POST /jobs (JobCreate). */
export interface ZalaJobCreate {
  task: string;
  model: string;
  dataset?: string;
  seed?: number;
  epochs?: number;
  scheduledAt?: string;
  /** MLflow-эксперимент прогона (Ф5.6); по умолчанию `zalabench`. */
  experiment?: string;
  /** Ручки генерации (Ф5.1): temperature, max_tokens, reasoning_effort, ... */
  knobs?: Record<string, unknown>;
  /**
   * Ф5.2: составной прогон — N датасетов с общим `group_id`.
   *
   * Задан и непуст -> сервис создаёт N задач (по одной на датасет), `task`
   * определяется автоматически по имени датасета. Иначе — обычная задача.
   */
  datasets?: string[];
  /** Ф5.8e: приоритет очереди 0..10 (больше = раньше). */
  priority?: number;
  /** Ф5.8e: watchdog задачи в секундах. */
  timeLimitS?: number;
  /** Ф5.8e: роли моделей (`judge`/`grader`/`user`) -> имя модели шлюза. */
  modelRoles?: Record<string, string>;
  /**
   * §2 спеки 2026-11-10: разрешить роли-судье совпадать с моделью прогона.
   *
   * `false`/не задано — поле не передаётся, действует прежний запрет (422).
   */
  allowSelfJudge?: boolean;
  /**
   * Тикет #27/#28: имя прогона (1–64 символа). Пусто/не задано — сервис
   * вычисляет дефолт `<dataset>-<model>-<ДД.ММ>`.
   */
  name?: string;
}

/** Тело POST /judge (Ф5.1): судейство прогона из UI. */
export interface ZalaJudgeCreate {
  runId: string;
  judgeModel: string;
  kinds: Array<'single' | 'pairwise' | 'trajectory'>;
  referenceRunId?: string;
  experiment?: string;
  /** Сколько сэмплов судья оценивает одновременно (1..32). */
  concurrency?: number;
  /**
   * Ф5.8d S1 (#19): разрешить судье оценивать собственный прогон.
   *
   * По умолчанию сервис отвечает 422 при совпадении судьи с моделью
   * прогона. `true` — job ставится, имя модели вычищается из промпта,
   * вердикты помечаются `zala.judge.self` и в рейтинг не идут.
   */
  allowSelfJudge?: boolean;
}

/** Оценка длительности (GET /estimate). */
export interface ZalaEstimate {
  minutes: number;
  source: string;
}

/** Ответ GET /health. */
export interface ZalaHealth {
  status: string;
  checks: Record<string, unknown>;
}

/** Запись истории вызовов из ответа сервиса (snake_case). */
interface RawJobActivityCall {
  index: number;
  started_at?: string | null;
  sample_id?: string | null;
  stop_reason?: string | null;
  truncated?: boolean | null;
  max_tokens?: number | null;
  duration_s?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  reasoning_tokens?: number | null;
  reasoning_tokens_estimated?: number | null;
  reasoning_chars?: number | null;
  tokens_per_sec?: number | null;
  outcome?: string | null;
}

/** Строка `activity` из ответа сервиса (snake_case, спека §Контракт). */
interface RawJobActivity {
  state: string;
  idle_s: number;
  sample_id?: string | null;
  sample_started_at?: string | null;
  model_call_started_at?: string | null;
  last_activity_at?: string | null;
  last_activity_kind?: string | null;
  worker_heartbeat_at?: string | null;
  calls_total?: number | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  reasoning_tokens?: number | null;
  last_call_duration_s?: number | null;
  last_call_output_tokens?: number | null;
  last_call_tokens_per_sec?: number | null;
  tokens_per_sec_avg?: number | null;
  retries_total?: number | null;
  last_error?: string | null;
  watchdog_remaining_s?: number | null;
  recent_calls?: RawJobActivityCall[] | null;
}

/** Строка JobOut из ответа сервиса (snake_case). */
interface RawJob {
  job_id: string;
  task_name: string;
  status: string;
  model: string;
  dataset: string;
  scheduled_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  attempts: number;
  progress_done: number;
  progress_total: number | null;
  error: string | null;
  rolled_over?: boolean;
  experiment?: string;
  group_id?: string | null;
  priority?: number;
  time_limit_s?: number | null;
  model_roles?: Record<string, string>;
  queue_ahead?: number;
  judge_kinds?: string[];
  activity?: RawJobActivity | null;
}

/** Состояния, которые знает UI; неизвестное считаем `working`. */
const ACTIVITY_STATES: readonly string[] = [
  'starting',
  'waiting_model',
  'working',
  'retrying',
  'quiet',
  'stalled',
  'finished',
];

/** snake_case -> camelCase для `activity`; пустое поле остаётся `null`. */
const toZalaJobActivity = (raw: RawJobActivity | null | undefined): ZalaJobActivity | null => {
  if (!raw) {
    return null;
  }
  const state = ACTIVITY_STATES.includes(raw.state) ? (raw.state as ZalaJobActivityState) : 'working';
  return {
    state,
    idleS: raw.idle_s ?? 0,
    sampleId: raw.sample_id ?? null,
    sampleStartedAt: raw.sample_started_at ?? null,
    modelCallStartedAt: raw.model_call_started_at ?? null,
    lastActivityAt: raw.last_activity_at ?? null,
    lastActivityKind: raw.last_activity_kind ?? null,
    workerHeartbeatAt: raw.worker_heartbeat_at ?? null,
    callsTotal: raw.calls_total ?? null,
    inputTokens: raw.input_tokens ?? null,
    outputTokens: raw.output_tokens ?? null,
    reasoningTokens: raw.reasoning_tokens ?? null,
    lastCallDurationS: raw.last_call_duration_s ?? null,
    lastCallOutputTokens: raw.last_call_output_tokens ?? null,
    lastCallTokensPerSec: raw.last_call_tokens_per_sec ?? null,
    tokensPerSecAvg: raw.tokens_per_sec_avg ?? null,
    retriesTotal: raw.retries_total ?? null,
    lastError: raw.last_error ?? null,
    watchdogRemainingS: raw.watchdog_remaining_s ?? null,
    recentCalls: (raw.recent_calls ?? []).map(toZalaJobActivityCall),
  };
};

/** snake_case -> camelCase для записи истории вызовов. */
const toZalaJobActivityCall = (raw: RawJobActivityCall): ZalaJobActivityCall => ({
  index: raw.index,
  startedAt: raw.started_at ?? null,
  sampleId: raw.sample_id ?? null,
  stopReason: raw.stop_reason ?? null,
  truncated: raw.truncated ?? false,
  maxTokens: raw.max_tokens ?? null,
  durationS: raw.duration_s ?? null,
  inputTokens: raw.input_tokens ?? null,
  outputTokens: raw.output_tokens ?? null,
  reasoningTokens: raw.reasoning_tokens ?? null,
  reasoningTokensEstimated: raw.reasoning_tokens_estimated ?? null,
  reasoningChars: raw.reasoning_chars ?? null,
  tokensPerSec: raw.tokens_per_sec ?? null,
  outcome: raw.outcome ?? null,
});

/** snake_case -> camelCase. */
const toZalaJob = (raw: RawJob): ZalaJob => ({
  jobId: raw.job_id,
  taskName: raw.task_name,
  status: raw.status,
  model: raw.model,
  dataset: raw.dataset,
  scheduledAt: raw.scheduled_at,
  createdAt: raw.created_at,
  startedAt: raw.started_at,
  finishedAt: raw.finished_at,
  attempts: raw.attempts,
  progressDone: raw.progress_done,
  progressTotal: raw.progress_total,
  error: raw.error,
  rolledOver: Boolean(raw.rolled_over),
  experiment: raw.experiment || 'zalabench',
  groupId: raw.group_id ?? null,
  priority: raw.priority ?? 0,
  timeLimitS: raw.time_limit_s ?? null,
  modelRoles: raw.model_roles ?? {},
  queueAhead: raw.queue_ahead ?? 0,
  judgeKinds: raw.judge_kinds ?? [],
  activity: toZalaJobActivity(raw.activity),
});

/**
 * Читаемый текст 422-детали FastAPI: `[{loc: [...], msg: "..."}]`.
 *
 * `loc` — путь до поля (`["body", "dataset"]`), `msg` — причина. Склеиваем
 * в `body.dataset: field required`; строки без `loc`/`msg` не теряем.
 */
export const formatValidationDetail = (items: unknown[]): string =>
  items
    .map((item) => {
      if (typeof item === 'string') {
        return item;
      }
      if (item && typeof item === 'object') {
        const entry = item as { loc?: unknown; msg?: unknown };
        const loc = Array.isArray(entry.loc) ? entry.loc.map((part) => String(part)).join('.') : '';
        const msg = typeof entry.msg === 'string' ? entry.msg : '';
        if (loc || msg) {
          return [loc, msg].filter((part) => part.length > 0).join(': ');
        }
        return JSON.stringify(item);
      }
      return String(item);
    })
    .filter((line) => line.length > 0)
    .join('; ');

/**
 * Запрос к сервису с единым форматом ошибок.
 *
 * FastAPI отдаёт ошибки как `{"detail": ...}`; `detail` бывает строкой
 * или списком (422). Текст ошибки берём из `detail` (E4: 409 показывает его).
 */
const request = async <T>(path: string, init?: RequestInit, token?: string): Promise<T> => {
  const headers: Record<string, string> = {};
  Object.assign(headers, (init?.headers as Record<string, string>) ?? {});
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    // Не `Authorization`: за прокси на нём висит `auth_basic`, и браузерный
    // Bearer перетирал пароль входа — прокси отвечал 401 на каждый POST.
    headers['X-Zala-Token'] = token;
  }

  let response: Response;
  try {
    response = await fetch(`${getApiBase()}${path}`, { ...init, headers });
  } catch (e) {
    // Сетевая ошибка (E1): сервис не запущен или недоступен.
    throw new ZalaApiError(`Сервис недоступен: ${e instanceof Error ? e.message : String(e)}`, 0);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const payload = await response.json();
      const rawDetail = payload?.detail;
      if (typeof rawDetail === 'string') {
        detail = rawDetail;
      } else if (Array.isArray(rawDetail)) {
        // 422: список ошибок валидации — loc + msg, а не JSON.stringify.
        detail = formatValidationDetail(rawDetail);
      } else if (rawDetail !== undefined) {
        // Структурированная деталь (409 ранжирования и пр.) — как раньше.
        detail = JSON.stringify(rawDetail);
      }
    } catch {
      detail = await response.text().catch(() => '');
    }
    throw new ZalaApiError(detail || `HTTP ${response.status}`, response.status);
  }

  try {
    return (await response.json()) as T;
  } catch (e) {
    throw new ZalaApiError(
      `Некорректный ответ сервиса: ${e instanceof Error ? e.message : String(e)}`,
      response.status,
    );
  }
};

/** Страница очереди (новые первыми). */
export const listJobs = async (opts?: {
  status?: string;
  /** Ф9 §6.1: подстрока по task и id. */
  q?: string;
  sort?: 'created_at' | 'status' | 'model';
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}): Promise<{ jobs: ZalaJob[]; total: number }> => {
  const params = new URLSearchParams();
  if (opts?.status) {
    params.set('status', opts.status);
  }
  if (opts?.q) {
    params.set('q', opts.q);
  }
  if (opts?.sort) {
    params.set('sort', opts.sort);
  }
  if (opts?.order) {
    params.set('order', opts.order);
  }
  if (opts?.limit !== undefined) {
    params.set('limit', String(opts.limit));
  }
  if (opts?.offset !== undefined) {
    params.set('offset', String(opts.offset));
  }
  const query = params.toString();
  const payload = await request<{ jobs: RawJob[]; total: number }>(`/jobs${query ? `?${query}` : ''}`);
  return { jobs: (payload.jobs ?? []).map(toZalaJob), total: payload.total ?? 0 };
};

/** Ответ массового действия (Ф9 §6.2): что сделано и что не вышло. */
export interface ZalaBulkResult {
  done: string[];
  failed: Array<{ id: string; error: string }>;
}

/**
 * Массовое действие над очередью (Ф9 §6.2, `POST /jobs/bulk`).
 *
 * Ошибка по одному id не отменяет остальные — она приходит в `failed`.
 */
export const bulkJobs = async (
  action: 'cancel' | 'retry' | 'delete',
  ids: string[],
  token: string,
): Promise<ZalaBulkResult> =>
  request<ZalaBulkResult>('/jobs/bulk', { method: 'POST', body: JSON.stringify({ action, ids }) }, token);

/** Прогон, поставленный задачей (Ф9 §5.3): для кнопки «Открыть run». */
export interface ZalaJobRun {
  runId: string;
  experimentId: string;
}

/** Найти прогон задачи по тегу `zala.job_id`; нет прогона — 404. */
export const getJobRun = async (jobId: string): Promise<ZalaJobRun> => {
  const raw = await request<{ run_id: string; experiment_id: string }>(`/jobs/${encodeURIComponent(jobId)}/run`);
  return { runId: raw.run_id, experimentId: raw.experiment_id };
};

/** Отменить все pending/running задачи составного прогона (Ф9 §6.3). */
export const cancelGroup = async (groupId: string, token: string): Promise<ZalaBulkResult> =>
  request<ZalaBulkResult>(`/groups/${encodeURIComponent(groupId)}/cancel`, { method: 'POST' }, token);

/**
 * `datetime-local` -> ISO UTC с явной зоной.
 *
 * `<input type="datetime-local">` отдаёт naive-строку без зоны
 * (`2026-10-22T08:40`). Если отправить её как есть, сервер трактует время
 * в СВОЕЙ зоне (в контейнере это UTC), и пользователь получает сдвиг на
 * величину своего смещения (для UTC+4 — 4 часа вперёд). Здесь браузер
 * интерпретирует строку в локальной зоне пользователя и переводит в UTC.
 */
const toLocalIso = (value: string): string => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toISOString();
};

/** Поставить job в очередь. */
export const createJob = async (payload: ZalaJobCreate, token: string): Promise<ZalaJob> => {
  const body: Record<string, unknown> = {};
  body['task'] = payload.task;
  body['model'] = payload.model;
  if (payload.dataset !== undefined) {
    body['dataset'] = payload.dataset;
  }
  if (payload.seed !== undefined) {
    body['seed'] = payload.seed;
  }
  if (payload.epochs !== undefined) {
    body['epochs'] = payload.epochs;
  }
  if (payload.scheduledAt) {
    body['scheduled_at'] = toLocalIso(payload.scheduledAt);
  }
  if (payload.experiment) {
    body['experiment'] = payload.experiment;
  }
  if (payload.knobs && Object.keys(payload.knobs).length > 0) {
    body['knobs'] = payload.knobs;
  }
  if (payload.datasets && payload.datasets.length > 0) {
    body['datasets'] = payload.datasets;
  }
  if (payload.priority !== undefined) {
    body['priority'] = payload.priority;
  }
  if (payload.timeLimitS !== undefined) {
    body['time_limit_s'] = payload.timeLimitS;
  }
  if (payload.modelRoles && Object.keys(payload.modelRoles).length > 0) {
    body['model_roles'] = payload.modelRoles;
  }
  if (payload.allowSelfJudge) {
    body['allow_self_judge'] = true;
  }
  if (payload.name) {
    body['name'] = payload.name;
  }
  const raw = await request<RawJob>('/jobs', { method: 'POST', body: JSON.stringify(body) }, token);
  return toZalaJob(raw);
};

/** Один прогон внутри составного прогона (GroupRunOut). */
export interface ZalaGroupRun {
  runId: string;
  runName: string;
  dataset: string;
  task: string;
  model: string;
  status: string;
  /** Метрика прогона (`inspect.accuracy`); `null` — нет данных. */
  score: number | null;
  samples: number;
}

/** Агрегат составного прогона (GroupOut, Ф5.2). */
export interface ZalaGroup {
  groupId: string;
  /** Взвешенное по сэмплам среднее; `null` — прогонов с метрикой ещё нет. */
  score: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  samples: number;
  /** `false` — внутри группы различаются scoring/judge, агрегат читать нельзя. */
  comparable: boolean;
  /** Поля N-X, различие которых ломает сравнимость (scoring/judge). */
  incomparableFields: string[];
  /** Все различающиеся поля N-X (dataset/ground_truth/prompts — норма). */
  nxDiffFields: string[];
  runs: ZalaGroupRun[];
}

/** Строка GroupRunOut в ответе сервиса (snake_case). */
interface RawGroupRun {
  run_id: string;
  run_name: string;
  dataset: string;
  task: string;
  model: string;
  status: string;
  score: number | null;
  samples: number;
}

/** Ответ GET /groups/{id} (snake_case). */
interface RawGroup {
  group_id: string;
  score: number | null;
  ci_lower: number | null;
  ci_upper: number | null;
  samples: number;
  comparable: boolean;
  incomparable_fields?: string[];
  nx_diff_fields?: string[];
  runs?: RawGroupRun[];
}

/** snake_case -> camelCase (GroupOut). */
const toZalaGroup = (raw: RawGroup): ZalaGroup => ({
  groupId: raw.group_id,
  score: raw.score,
  ciLower: raw.ci_lower,
  ciUpper: raw.ci_upper,
  samples: raw.samples,
  comparable: raw.comparable,
  incomparableFields: raw.incomparable_fields ?? [],
  nxDiffFields: raw.nx_diff_fields ?? [],
  runs: (raw.runs ?? []).map((run) => ({
    runId: run.run_id,
    runName: run.run_name,
    dataset: run.dataset,
    task: run.task,
    model: run.model,
    status: run.status,
    score: run.score,
    samples: run.samples,
  })),
});

/**
 * Поставить составной прогон (Ф5.2): N задач с общим `group_id`.
 *
 * Сервис отвечает `{"group_id": ..., "jobs": [...]}` вместо одного JobOut.
 * Валидация всех датасетов идёт до первой постановки: при 422 в очередь
 * не попадает ни одна задача.
 */
export const createGroupJobs = async (
  payload: Omit<ZalaJobCreate, 'task' | 'dataset'> & { datasets: string[] },
  token: string,
): Promise<{ groupId: string; jobs: ZalaJob[] }> => {
  const body: Record<string, unknown> = {};
  // `task`/`dataset` сервис игнорирует при непустом `datasets`, но
  // JobCreate требует их присутствия (Pydantic) — шлём первый датасет.
  body['task'] = payload.datasets[0] ?? '';
  body['dataset'] = payload.datasets[0] ?? '';
  body['datasets'] = payload.datasets;
  body['model'] = payload.model;
  if (payload.seed !== undefined) {
    body['seed'] = payload.seed;
  }
  if (payload.epochs !== undefined) {
    body['epochs'] = payload.epochs;
  }
  if (payload.scheduledAt) {
    body['scheduled_at'] = toLocalIso(payload.scheduledAt);
  }
  if (payload.experiment) {
    body['experiment'] = payload.experiment;
  }
  if (payload.knobs && Object.keys(payload.knobs).length > 0) {
    body['knobs'] = payload.knobs;
  }
  if (payload.priority !== undefined) {
    body['priority'] = payload.priority;
  }
  if (payload.timeLimitS !== undefined) {
    body['time_limit_s'] = payload.timeLimitS;
  }
  if (payload.modelRoles && Object.keys(payload.modelRoles).length > 0) {
    body['model_roles'] = payload.modelRoles;
  }
  if (payload.allowSelfJudge) {
    body['allow_self_judge'] = true;
  }
  if (payload.name) {
    body['name'] = payload.name;
  }
  const raw = await request<{ group_id: string; jobs: RawJob[] }>(
    '/jobs',
    { method: 'POST', body: JSON.stringify(body) },
    token,
  );
  return { groupId: raw.group_id, jobs: (raw.jobs ?? []).map(toZalaJob) };
};

/**
 * Агрегат составного прогона (GET /groups/{group_id}, Ф5.2).
 *
 * Группа собирается по тегу `zala.group_id` на run'ах MLflow; пока прогоны
 * не появились, сервис отдаёт агрегат без метрик (`score = null`).
 * Неизвестная группа -> ZalaApiError(status=404).
 */
export const getGroup = async (groupId: string): Promise<ZalaGroup> => {
  const raw = await request<RawGroup>(`/groups/${encodeURIComponent(groupId)}`);
  return toZalaGroup(raw);
};

/**
 * Поставить судейство прогона (Ф5.1): job `task="judge"`.
 *
 * Его берёт свободный воркер модели-судьи; результат — вердикты в MLflow
 * (Assessments на трейсах прогона).
 */
export const createJudgeJob = async (payload: ZalaJudgeCreate, token: string): Promise<ZalaJob> => {
  const body: Record<string, unknown> = {};
  body['run_id'] = payload.runId;
  body['judge_model'] = payload.judgeModel;
  body['kinds'] = payload.kinds;
  if (payload.referenceRunId) {
    body['reference_run_id'] = payload.referenceRunId;
  }
  if (payload.experiment) {
    body['experiment'] = payload.experiment;
  }
  if (payload.concurrency) {
    body['concurrency'] = payload.concurrency;
  }
  if (payload.allowSelfJudge) {
    body['allow_self_judge'] = true;
  }
  const response = await request<{ job: RawJob; judge_model: string }>(
    '/judge',
    { method: 'POST', body: JSON.stringify(body) },
    token,
  );
  return toZalaJob(response.job);
};

/**
 * Отменить job (Ф5 §8.2).
 *
 * `pending` -> сразу `cancelled`; `running` -> кооперативная отмена: сервис
 * ставит флаг, статус меняется после того, как воркер завершит прогон.
 */
export const cancelJob = async (jobId: string, token: string): Promise<ZalaJob> => {
  const raw = await request<RawJob>(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }, token);
  return toZalaJob(raw);
};

/**
 * Удалить строку очереди (Ф5 §8.1).
 *
 * MLflow run и `.eval`-лог остаются. `running` -> 409: сначала отмена.
 */
export const deleteJob = async (jobId: string, token: string): Promise<{ deleted: number }> => {
  return request<{ deleted: number }>(`/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }, token);
};

/** Массовое удаление по статусу (Ф5 §8.1). Возвращает число удалённых строк. */
export const clearQueue = async (status: string, token: string): Promise<{ deleted: number }> => {
  const params = new URLSearchParams({ status });
  return request<{ deleted: number }>(`/jobs?${params.toString()}`, { method: 'DELETE' }, token);
};

/** Повторить failed-job. */
export const retryJob = async (jobId: string, token: string): Promise<ZalaJob> => {
  const raw = await request<RawJob>(`/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' }, token);
  return toZalaJob(raw);
};

/** Оценка длительности по истории (или fallback).
 *
 * B-98: `sandbox` передаётся, чтобы оценка валидировала песочницу так же, как
 * постановка; иначе `math_python` + `local` даёт 200 здесь и 422 на POST /jobs.
 */
export const estimateJob = async (
  task: string,
  model: string,
  samples?: number,
  dataset?: string,
  sandbox?: string,
): Promise<ZalaEstimate> => {
  const params = new URLSearchParams({ task, model });
  if (samples !== undefined) {
    params.set('samples', String(samples));
  }
  if (dataset) {
    params.set('dataset', dataset);
  }
  if (sandbox) {
    params.set('sandbox', sandbox);
  }
  return request<ZalaEstimate>(`/estimate?${params.toString()}`);
};

/** MLflow-эксперимент (Ф5.6). */
export interface ZalaExperiment {
  name: string;
  experimentId: string;
}

/** Список экспериментов (GET /experiments) — для выпадающего списка. */
export const listExperiments = async (): Promise<ZalaExperiment[]> => {
  const data = await request<{ experiments: { name: string; experiment_id: string }[] }>('/experiments');
  return (data.experiments ?? []).map((item) => ({
    name: item.name,
    experimentId: item.experiment_id,
  }));
};

/** Создать эксперимент (POST /experiments); дубль -> 409 (ZalaApiError). */
export const createExperiment = async (name: string, token: string): Promise<ZalaExperiment> => {
  const raw = await request<{ name: string; experiment_id: string }>(
    '/experiments',
    { method: 'POST', body: JSON.stringify({ name }) },
    token,
  );
  return { name: raw.name, experimentId: raw.experiment_id };
};

/** Ответ PATCH /runs/{run_id} (тикет #27/#28). */
export interface ZalaRunRenameResult {
  runId: string;
  runName: string;
}

/**
 * Переименовать прогон MLflow (PATCH /runs/{run_id}, тикеты #27/#28).
 *
 * Валидация имени — на сервере (1–64 символа: буквы, цифры, `-`, `_`,
 * пробел); при невалидном имени сервис отвечает 400 (`ZalaApiError`),
 * при отсутствии прогона — 404.
 */
export const renameRun = async (runId: string, name: string, token: string): Promise<ZalaRunRenameResult> => {
  const raw = await request<{ run_id?: string; run_name?: string; name?: string }>(
    `/runs/${encodeURIComponent(runId)}`,
    { method: 'PATCH', body: JSON.stringify({ name }) },
    token,
  );
  return {
    runId: raw.run_id ?? runId,
    runName: raw.run_name ?? raw.name ?? name,
  };
};

/** Состояние сервиса. */
/** Список моделей шлюза (GET /models). */
export const listModels = async (): Promise<string[]> => {
  const data = await request<{ models: string[] }>('/models');
  return data.models;
};

/** Список доступных тасков (GET /tasks). */
export const listTasks = async (): Promise<string[]> => {
  const data = await request<{ tasks: string[] }>('/tasks');
  return data.tasks;
};

/**
 * Один сэмпл прогона (GET /runs/{run_id}/samples, Ф5.8c J2/J6/J7).
 *
 * `judge*` — вердикт нашего судьи и его токены из аудита `judge_calls.jsonl`.
 * `null` означает «не оценивалось», а не ноль: UI показывает прочерк.
 */
export interface ZalaRunSample {
  sampleId: string;
  input: string;
  output: string;
  target: string | null;
  score: number | null;
  scorerName: string | null;
  verdict: unknown;
  explanation: string | null;
  judgeModel: string | null;
  judgeScore: number | null;
  judgeRationale: string | null;
  judgeKind: string | null;
  judgeInputTokens: number | null;
  judgeOutputTokens: number | null;
}

/** Строка RunSampleOut из ответа сервиса (snake_case). */
interface RawRunSample {
  sample_id: string;
  input: string;
  output: string;
  target?: string | null;
  score?: number | null;
  scorer_name?: string | null;
  verdict?: unknown;
  explanation?: string | null;
  judge_model?: string | null;
  judge_score?: number | null;
  judge_rationale?: string | null;
  judge_kind?: string | null;
  judge_input_tokens?: number | null;
  judge_output_tokens?: number | null;
}

/** Сэмплы прогона: оба вердикта (scorer + судья) и токены судьи. */
export const getRunSamples = async (runId: string): Promise<ZalaRunSample[]> => {
  const data = await request<{ run_id: string; samples: RawRunSample[] }>(`/runs/${encodeURIComponent(runId)}/samples`);
  return (data.samples ?? []).map((raw) => ({
    sampleId: raw.sample_id,
    input: raw.input,
    output: raw.output,
    target: raw.target ?? null,
    score: raw.score ?? null,
    scorerName: raw.scorer_name ?? null,
    verdict: raw.verdict ?? null,
    explanation: raw.explanation ?? null,
    judgeModel: raw.judge_model ?? null,
    judgeScore: raw.judge_score ?? null,
    judgeRationale: raw.judge_rationale ?? null,
    judgeKind: raw.judge_kind ?? null,
    judgeInputTokens: raw.judge_input_tokens ?? null,
    judgeOutputTokens: raw.judge_output_tokens ?? null,
  }));
};

export const apiHealth = async (): Promise<ZalaHealth> => {
  return request<ZalaHealth>('/health');
};

/**
 * Сколько запросов к модели идёт прямо сейчас (по всем живым воркерам).
 *
 * Планировщик показывает это число, чтобы не упереться в лимит шлюза:
 * превышение даёт RateLimitError и роняет прогоны.
 */
export const getLiveRequests = async (): Promise<number> => {
  const payload = await request<{ active: number }>('/jobs/live-requests');
  return payload.active ?? 0;
};
