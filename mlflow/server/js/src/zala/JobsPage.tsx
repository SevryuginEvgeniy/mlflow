/**
 * ZALABench — вкладка планировщика (Ф4.2).
 *
 * Очередь job'ов, постановка нового прогона, оценка длительности и действия
 * cancel/retry. Данные — из нашего сервиса `zalabench-api` (FastAPI),
 * не из MLflow REST (см. docs/UI-FORK.md).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Input, Spinner, Tag, Typography, useDesignSystemTheme } from '@databricks/design-system';

import { JobComposer, NEW_EXPERIMENT_VALUE } from './JobComposer';
import { JobsTable, isGroupExpandedByDefault } from './JobsTable';
import type { ZalaDatasetSummary } from './datasetsApi';
import { listDatasets } from './datasetsApi';
import { LONGCTX_DEFAULTS, buildLongctxKnobs, isLongctxSelected } from './longctxKnobs';
import { firstErrorField, validateJobForm } from './jobComposer/validation';
import type { ValidationErrors } from './jobComposer/validation';
import type { ZalaEstimate, ZalaJob } from './jobsApi';
import { bulkJobs, cancelGroup, getJobRun, judgeKindsLabel } from './jobsApi';
import {
  ZalaApiError,
  apiHealth,
  cancelJob,
  clearQueue,
  createGroupJobs,
  createJob,
  deleteJob,
  estimateJob,
  getApiBase,
  getLiveRequests,
  createExperiment,
  listExperiments,
  listJobs,
  listModels,
  listTasks,
  retryJob,
} from './jobsApi';

/** Ключ sessionStorage с Bearer-токеном сервиса. */
const TOKEN_STORAGE_KEY = 'zala.apiToken';

/** Ключ localStorage с ручным раскрытием групп (спека §5.3). */
const GROUP_STATE_STORAGE_KEY = 'zala.jobs.groupState';

/** Период автообновления очереди, мс. */
const POLL_INTERVAL_MS = 5000;

/**
 * Поле формы → `componentId` контрола (Ф9 §7, E10). По этой карте фокус
 * уходит на первое ошибочное поле.
 */
const FIELD_COMPONENT = {
  token: 'zala.jobs.token',
  selection: 'zala.jobs.form.dataset',
  seed: 'zala.jobs.form.seed',
  epochs: 'zala.jobs.form.epochs',
  priority: 'zala.jobs.form.priority',
  timeLimitMinutes: 'zala.jobs.form.time_limit_minutes',
  temperature: 'zala.jobs.form.temperature',
  maxTokens: 'zala.jobs.form.max_tokens',
  sampleLimit: 'zala.jobs.form.limit',
};

/** Задержка debounce для оценки длительности, мс. */
const ESTIMATE_DEBOUNCE_MS = 500;

/** Датасет по умолчанию (как в JobCreate). */
const DEFAULT_DATASET = 'Various eval';

/** MLflow-эксперимент по умолчанию (как в JobCreate). */
const DEFAULT_EXPERIMENT = 'zalabench';

/** Бейдж статуса job'а. */
/** Статусы, строку которых можно удалить из очереди (Ф5 §8.1). */
const DELETABLE_STATUSES = ['pending', 'failed', 'done', 'cancelled', 'partial'];

/** Русские подписи статусов; неизвестный статус показываем как есть. */
const STATUS_LABELS: Record<string, string> = {
  pending: 'pending',
  running: 'running',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
  partial: 'partial',
};

const StatusBadge = ({ status }: { status: string }) => {
  const color =
    status === 'running'
      ? 'indigo'
      : status === 'done'
        ? 'lime'
        : status === 'failed'
          ? 'coral'
          : status === 'pending'
            ? 'lemon'
            : status === 'cancelled'
              ? 'charcoal'
              : status === 'partial'
                ? 'turquoise'
                : 'default';
  return (
    <Tag componentId="zala.jobs.status" color={color}>
      {STATUS_LABELS[status] ?? status}
    </Tag>
  );
};

/**
 * Ф5.8 M3: дата и время по отдельности — колонка узкая, однострочное
 * «дд.мм.гггг, чч:мм:сс» обрезалось до даты. Ячейка показывает дату крупно,
 * время второй строкой мелким шрифтом.
 */
const formatDateParts = (value: string | null): { date: string; time: string } => {
  if (!value) {
    return { date: '—', time: '' };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { date: '—', time: '' };
  }
  return {
    date: date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    time: date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  };
};

/** Ф5.8 M3: ячейка даты/времени в две строки — дата сверху, время снизу мелким. */
const DateTimeCell = ({ value }: { value: string | null }) => {
  const { theme } = useDesignSystemTheme();
  const parts = formatDateParts(value);
  if (!parts.time) {
    return <span>{parts.date}</span>;
  }
  return (
    <div css={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
      <span>{parts.date}</span>
      <span css={{ fontSize: theme.typography.fontSizeSm, color: theme.colors.textSecondary }}>{parts.time}</span>
    </div>
  );
};

/** Длительность прогона: finished - started; для running — до текущего момента. */
const formatDuration = (startedAt: string | null, finishedAt: string | null): string => {
  if (!startedAt) {
    return '—';
  }
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const ms = end - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}ч ${minutes}м`;
  }
  if (minutes > 0) {
    return `${minutes}м ${seconds}с`;
  }
  return `${seconds}с`;
};

/** Прошедшее время от старта job'а в человекочитаемом виде. */
/** Ф5.8d S2 (#20): «1 задача / 2 задачи / 5 задач» для индикатора очереди. */
const pluralTasks = (count: number): string => {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) {
    return 'задача';
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'задачи';
  }
  return 'задач';
};

/**
 * Подпись датасета под именем задачи в очереди (B-50).
 *
 * У судейского job'а (`task="judge"`) датасета нет — бэкенд оставляет в
 * `JobCreate.dataset` дефолт `"Various eval"`, и в планировщике это
 * читается как настоящий датасет. Показываем `judge_job` вместо него.
 */
const jobDatasetLabel = (job: ZalaJob): string =>
  job.taskName === 'judge' ? 'judge_job' : job.dataset || '—';

/** Читает токен из sessionStorage (может быть недоступен). */
const readToken = (): string => {
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

/** Сохраняет токен в sessionStorage (может быть недоступен). */
const writeToken = (value: string): void => {
  try {
    if (value) {
      sessionStorage.setItem(TOKEN_STORAGE_KEY, value);
    } else {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // sessionStorage недоступен — токен останется только в состоянии страницы.
  }
};

/** Текст ошибки для показа пользователю. */
const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Ручное раскрытие групп: `true` — раскрыта, `false` — свёрнута. Дефолт из
 * данных в состоянии не хранится (спека §5.3), иначе свежая группа не
 * раскроется после обновления списка.
 */
type GroupOverrides = Record<string, boolean>;

/**
 * Читает ручное раскрытие групп из localStorage (может быть недоступен).
 * Прямой доступ ловится `@databricks/no-direct-storage` — точечный
 * `eslint-disable`, как у токена ниже.
 */
const readGroupOverrides = (): GroupOverrides => {
  try {
    // eslint-disable-next-line @databricks/no-direct-storage -- ручное раскрытие групп вне React, как токен ниже
    const raw = localStorage.getItem(GROUP_STATE_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: GroupOverrides = {};
    for (const [groupId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'boolean') {
        result[groupId] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
};

/** Сохраняет ручное раскрытие групп в localStorage (может быть недоступен). */
const writeGroupOverrides = (value: GroupOverrides): void => {
  try {
    // eslint-disable-next-line @databricks/no-direct-storage -- ручное раскрытие групп вне React, как токен ниже
    localStorage.setItem(GROUP_STATE_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // localStorage недоступен — раскрытие останется только в состоянии страницы.
  }
};

export const JobsPage = () => {
  const { theme } = useDesignSystemTheme();

  const [jobs, setJobs] = useState<ZalaJob[]>([]);
  const [total, setTotal] = useState(0);
  // B-113: фильтр по статусу. Кнопка очистки работает по выбранному
  // статусу, а не всегда по «pending» — иначе она серая, когда очередь
  // пуста, хотя failed-задач полно.
  const [statusFilter, setStatusFilter] = useState<string>('');
  // Ф9 §5.2–5.5: поиск, сортировка и пагинация списка.
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortKey, setSortKey] = useState<'created_at' | 'status' | 'model'>('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<{ message: string; offline: boolean } | null>(null);

  const [healthStatus, setHealthStatus] = useState<string>('unknown');
  const [healthError, setHealthError] = useState<string | null>(null);
  // Сколько запросов к модели идёт прямо сейчас — чтобы не упереться
  // в лимит шлюза (превышение даёт RateLimitError и роняет прогоны).
  const [liveRequests, setLiveRequests] = useState<number>(0);

  const [token, setToken] = useState<string>(() => readToken());
  const [tokenError, setTokenError] = useState<string | null>(null);

  // Форма постановки.
  const [taskOptions, setTaskOptions] = useState<string[]>([]);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [model, setModel] = useState<string>('');
  // Датасеты реестра (GET /datasets): не хардкод — локальные + внешние.
  const [datasetOptions, setDatasetOptions] = useState<ZalaDatasetSummary[]>([]);
  // Тикет #8: единый список выбора — датасеты реестра и служебные таски
  // (hello, agent_*) в одном наборе. Один элемент -> одна задача; два и
  // больше внешних датасетов -> составной прогон с общим group_id.
  const [selection, setSelection] = useState<string[]>([]);
  const [experimentOptions, setExperimentOptions] = useState<string[]>([DEFAULT_EXPERIMENT]);
  const [experiment, setExperiment] = useState<string>(DEFAULT_EXPERIMENT);
  const [newExperiment, setNewExperiment] = useState<string>('');
  // Тикет #28: необязательное имя прогона. Пусто -> сервис вычислит дефолт.
  const [runName, setRunName] = useState<string>('');
  const [seed, setSeed] = useState<string>('42');
  const [epochs, setEpochs] = useState<string>('1');
  // longctx_stress Q1: параллельные запросы (knobs.max_samples, 1..256).
  // Дефолт 1 — видно, сколько запросов идёт в параллель (B-96).
  const [maxSamples, setMaxSamples] = useState<string>('1');
  // W5C §11.2: ручки стресс-теста longctx_stress — видны только для его
  // датасета/таска (см. isLongctxSelected), пустое = не передаём (канон limit).
  // Дефолты — из спеки §11.2 (B-92): поля показывают значения по умолчанию,
  // чтобы пользователь видел, с чем работает, и мог осознанно изменить.
  const [ctxMin, setCtxMin] = useState<string>(String(LONGCTX_DEFAULTS.ctxMin));
  const [ctxMax, setCtxMax] = useState<string>(String(LONGCTX_DEFAULTS.ctxMax));
  const [turnMin, setTurnMin] = useState<string>(String(LONGCTX_DEFAULTS.turnMin));
  const [turnMax, setTurnMax] = useState<string>(String(LONGCTX_DEFAULTS.turnMax));
  const [durationMin, setDurationMin] = useState<string>(String(LONGCTX_DEFAULTS.durationMin));
  const [scheduledAt, setScheduledAt] = useState<string>('');
  // Ф5.8e: приоритет очереди, watchdog (минуты в UI, секунды в API) и роли.
  const [priority, setPriority] = useState<string>('0');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<string>('');
  // Тикет #16: роли из реестра датасетов — только те, что нужны выбранным.
  const [modelRoles, setModelRoles] = useState<Record<string, string>>({});
  // §2 спеки 2026-11-10: осознанно разрешить судье оценивать свою же модель.
  // Дефолт `false` — прежний запрет (422) остаётся.
  const [allowSelfJudge, setAllowSelfJudge] = useState<boolean>(false);
  // Ф5.8e: раскрытые строки таблицы (роли моделей не влезают в 12 колонок).

  // Ф5.1: ручки генерации. Основные — всегда на виду, расширенные — свёрнуты.
  // Дефолт 0.8 — совпадает с DEFAULT_KNOBS API (B-92).
  const [temperature, setTemperature] = useState<string>('0.8');
  const [maxTokens, setMaxTokens] = useState<string>('');
  // #31: первые N сэмплов датасета — smoke-прогон на подвыборке.
  const [sampleLimit, setSampleLimit] = useState<string>('');
  // §3 спеки 2026-11-10: случайная подвыборка вместо первых N. Ручка имеет
  // смысл только вместе с лимитом — без него это перемешивание всего датасета.
  const [shuffle, setShuffle] = useState<boolean>(false);
  const [reasoningEffort, setReasoningEffort] = useState<string>('auto');
  // W2C: песочница агентских тасков. `auto` — ключ не передаём (W1B подставит).
  const [sandbox, setSandbox] = useState<string>('auto');
  const [systemPrompt, setSystemPrompt] = useState<string>('');
  const [topP, setTopP] = useState<string>('');
  const [topK, setTopK] = useState<string>('');
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  // Тикет #8: единый список — внешние датасеты реестра и служебные таски.
  // Локальный dev-датасет (various_eval_dev) — не отдельный пункт: он
  // подставляется датасетом для служебных тасков (песочница для smoke).
  const externalDatasets = useMemo(
    () => datasetOptions.filter((item) => item.kind === 'external'),
    [datasetOptions],
  );
  // Локальные датасеты, объявившие свои таски (реестр `DATASET_TASKS`):
  // выбираются как обычный пункт, каждый таск -> отдельная задача.
  const localTaskDatasets = useMemo(
    () => datasetOptions.filter((item) => item.kind === 'local' && item.tasks.length > 0),
    [datasetOptions],
  );
  // Датасет для служебных тасков: локальный БЕЗ объявленных тасков
  // (various_eval_dev). Иначе первый по алфавиту локальный датасет
  // (например math_tooluse) подменял бы его у hello/agent_*.
  const localDataset = useMemo(
    () =>
      datasetOptions.find((item) => item.kind === 'local' && item.tasks.length === 0)?.name ??
      DEFAULT_DATASET,
    [datasetOptions],
  );
  // Служебные таски — те, что не принадлежат ни одному датасету.
  // Сравнивать только с `item.name` мало: у локального датасета есть СВОИ
  // таски (`math_tooluse` -> math_calc/math_python/math_notools), и они
  // попадали в оба блока сразу (V13). Исключаем и имена, и их таски.
  const serviceTasks = useMemo(
    () =>
      taskOptions.filter(
        (name) =>
          !datasetOptions.some(
            (item) => item.name === name || item.tasks.includes(name),
          ),
      ),
    [taskOptions, datasetOptions],
  );
  const selectedExternalDatasets = useMemo(
    () => selection.filter((name) => externalDatasets.some((item) => item.name === name)),
    [selection, externalDatasets],
  );
  const selectedServiceTasks = useMemo(
    () => selection.filter((name) => serviceTasks.includes(name)),
    [selection, serviceTasks],
  );
  // Выбранные таски локальных датасетов: "датасет::таск".
  const selectedLocalTasks = useMemo(
    () =>
      selection
        .filter((name) => name.includes('::'))
        .map((name) => {
          const [dataset, task] = name.split('::');
          return { dataset, task };
        })
        .filter(({ dataset }) => localTaskDatasets.some((item) => item.name === dataset)),
    [selection, localTaskDatasets],
  );
  // §1 спеки 2026-11-10: элемент составного прогона — пара (датасет, task).
  // Внешний датасет уходит как `dataset` (таск определяет сервис), локальный —
  // как `dataset::task`: у локального датасета тасков несколько, и без таска
  // пара неоднозначна. Служебные таски в группу не входят.
  const groupPairs = useMemo(
    () => [
      ...selectedExternalDatasets.map((dataset) => ({ key: dataset, dataset, task: dataset })),
      ...selectedLocalTasks.map(({ dataset, task }) => ({ key: `${dataset}::${task}`, dataset, task })),
    ],
    [selectedExternalDatasets, selectedLocalTasks],
  );
  // Две и более пары — один составной прогон с общим `group_id`.
  const isGroupRun = groupPairs.length >= 2;
  // W5C §11.2: поля стресс-теста видны только при выборе longctx_stress.
  const isLongctx = isLongctxSelected(selection);
  // Тикет #16: роли — объединение ролей выбранных датасетов (роль -> описание).
  // Спека 2026-11-10 §1: источник — все выбранные пары, а не только внешние
  // датасеты: у локальных осей (o1_knowledge, o5_planning) тоже есть роль
  // `judge`, и без неё селект роли у локального выбора не рисовался.
  const availableRoles = useMemo(() => {
    const roles: Record<string, string> = {};
    for (const { dataset } of groupPairs) {
      const item = datasetOptions.find((option) => option.name === dataset);
      for (const [role, description] of Object.entries(item?.roles ?? {})) {
        if (!(role in roles)) {
          roles[role] = description;
        }
      }
    }
    return roles;
  }, [groupPairs, datasetOptions]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Ф9 §7: ошибки валидации по полям — считаются перед отправкой.
  const [errors, setErrors] = useState<ValidationErrors>({});
  // Ф9 §5.4: выделение строк таблицы и ручное раскрытие групп (спека §5.3).
  const [selectedJobs, setSelectedJobs] = useState<string[]>([]);
  const [groupOverrides, setGroupOverrides] = useState<GroupOverrides>(readGroupOverrides);
  // Ручное раскрытие — двумя списками для таблицы; дефолт по данным считается в ней.
  const expandedGroups = useMemo(
    () => Object.keys(groupOverrides).filter((groupId) => groupOverrides[groupId]),
    [groupOverrides],
  );
  const collapsedGroups = useMemo(
    () => Object.keys(groupOverrides).filter((groupId) => !groupOverrides[groupId]),
    [groupOverrides],
  );
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  // Оценка длительности.
  const [estimate, setEstimate] = useState<ZalaEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);

  // Действия над строкой очереди.
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingJobId, setPendingJobId] = useState<string | null>(null);

  // Защита от наложения запросов polling'а.
  const inFlight = useRef(false);

  /** Загружает очередь и состояние сервиса; `initial` включает большой Spinner. */
  const refresh = useCallback(async (initial = false) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    if (initial) {
      setIsLoading(true);
    } else {
      setIsRefreshing(true);
    }

    // Health и очередь независимы: health может ответить 503 (status=down).
    const healthPromise = apiHealth()
      .then((result) => {
        setHealthStatus(result.status);
        setHealthError(null);
      })
      .catch((e: unknown) => {
        setHealthStatus('down');
        setHealthError(errorText(e));
      });

    // Счётчик активных запросов — отдельно от очереди: он нужен даже
    // когда список job'ов не загрузился.
    const livePromise = getLiveRequests()
      .then((active) => setLiveRequests(active))
      .catch(() => setLiveRequests(0));

    try {
      const result = await listJobs({
        limit: pageSize,
        offset: page * pageSize,
        sort: sortKey,
        order: sortOrder,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(searchQuery.trim() ? { q: searchQuery.trim() } : {}),
      });
      setJobs(result.jobs);
      setTotal(result.total);
      setLoadError(null);
    } catch (e: unknown) {
      const offline = e instanceof ZalaApiError && e.status === 0;
      setLoadError({ message: errorText(e), offline });
      if (offline) {
        setJobs([]);
      }
    } finally {
      inFlight.current = false;
      setIsLoading(false);
      setIsRefreshing(false);
    }

    await Promise.all([healthPromise, livePromise]);
  }, [statusFilter, searchQuery, sortKey, sortOrder, page, pageSize]);

  // Опции формы: таски и модели из сервиса (не хардкод).
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [taskList, modelList, datasetList, experimentList] = await Promise.all([
          listTasks(),
          listModels(),
          listDatasets(),
          listExperiments().catch(() => []),
        ]);
        if (cancelled) return;
        setTaskOptions(taskList);
        setModelOptions(modelList);
        setDatasetOptions(datasetList);
        // Ф5.6: эксперименты — из сервиса; дефолт остаётся zalabench.
        setExperimentOptions(
          experimentList.length > 0 ? experimentList.map((item) => item.name) : [DEFAULT_EXPERIMENT],
        );
        if (modelList.length > 0 && !model) setModel(modelList[0]);
        // Тикет #8: по умолчанию выбран первый внешний датасет реестра
        // (локальный dev — не отдельный пункт, он подставляется служебным).
        setSelection((prev) => {
          if (prev.length > 0) return prev;
          const firstExternal = datasetList.find((item) => item.kind === 'external');
          return firstExternal ? [firstExternal.name] : [];
        });
      } catch {
        // Опции не критичны: форма покажет пустые списки.
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Первичная загрузка + автообновление раз в 5 с. Ф9 §2: пока вкладка
  // скрыта, опрос не идёт — незачем дёргать API из фона.
  useEffect(() => {
    refresh(true);
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        refresh(false);
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  // E-оценка: debounce 500 мс при изменении выбора/модели. Для внешнего
  // датасета task = имя датасета; для служебных — сам таск на локальном.
  useEffect(() => {
    let cancelled = false;
    setEstimate(null);
    setEstimateError(null);
    const estimateTask =
      selectedExternalDatasets[0] ??
      selectedLocalTasks[0]?.task ??
      selectedServiceTasks[0] ??
      serviceTasks[0] ??
      '';
    const estimateDataset =
      selectedExternalDatasets[0] ?? selectedLocalTasks[0]?.dataset ?? localDataset;
    // Пустой таск -> /estimate отдаёт 422 и в форме всплывает «Something went
    // wrong». Оценки нет — это не ошибка, просто не запрашиваем.
    if (!estimateTask) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      // B-98: 'auto' = ручки нет (как и при постановке), иначе оценка разошлась
      // бы с POST /jobs на math_python + local.
      estimateJob(
        estimateTask,
        model,
        undefined,
        estimateDataset,
        sandbox === 'auto' ? undefined : sandbox,
      )
        .then((result) => {
          if (!cancelled) {
            setEstimate(result);
          }
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            setEstimateError(errorText(e));
          }
        });
    }, ESTIMATE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    selectedExternalDatasets,
    selectedLocalTasks,
    selectedServiceTasks,
    serviceTasks,
    localDataset,
    model,
    sandbox,
  ]);

  /**
   * Тикет #8: единый выбор. Внешние датасеты можно отмечать несколько —
   * 2+ дадут составной прогон; служебные таски в него не входят и ставятся
   * отдельными задачами. Внутри одной группы отметки складываются.
   */
  const onSelectionToggle = useCallback((name: string, checked: boolean) => {
    setSubmitError(null);
    setSubmitNotice(null);
    setSelection((prev) =>
      checked ? (prev.includes(name) ? prev : [...prev, name]) : prev.filter((item) => item !== name),
    );
  }, []);

  // Тикет #16: смена датасета убирает роли, которых у него нет (иначе в
  // запрос ушла бы роль, которую датасет не использует).
  useEffect(() => {
    setModelRoles((prev) => {
      const next: Record<string, string> = {};
      for (const role of Object.keys(availableRoles)) {
        if (prev[role]) next[role] = prev[role];
      }
      return Object.keys(next).length === Object.keys(prev).length ? prev : next;
    });
  }, [availableRoles]);

  const onTokenChange = useCallback((value: string) => {
    setToken(value);
    writeToken(value);
    setTokenError(null);
    setSubmitError(null);
    setActionError(null);
  }, []);

  /** Общая обработка ошибок управляющих запросов: 401 и 409 (E2/E4). */
  const handleActionError = useCallback((e: unknown) => {
    if (e instanceof ZalaApiError && e.status === 401) {
      setTokenError('неверный токен');
      return;
    }
    setActionError(errorText(e));
  }, []);

  const onSubmit = useCallback(async () => {
    // Ф9 §7: сначала валидация формы целиком — ошибки ложатся на поля,
    // фокус уходит на первое, отправка не идёт (E1–E10).
    const formErrors = validateJobForm({
      token,
      selection,
      seed,
      epochs,
      priority,
      timeLimitMinutes,
      temperature,
      maxTokens,
      sampleLimit,
    });
    setErrors(formErrors);
    const firstField = firstErrorField(formErrors);
    if (firstField) {
      setSubmitError(formErrors[firstField] ?? 'исправьте ошибки формы');
      document
        .querySelector<HTMLElement>(`[data-component-id="${FIELD_COMPONENT[firstField as keyof typeof FIELD_COMPONENT] ?? 'zala.jobs.token'}"]`)
        ?.focus();
      return;
    }
    if (!token) {
      setTokenError('введите токен');
      return;
    }
    const seedValue = Number(seed);
    const epochsValue = Number(epochs);
    if (!Number.isInteger(seedValue)) {
      setSubmitError('seed: ожидалось целое число');
      return;
    }
    if (!Number.isInteger(epochsValue) || epochsValue < 1) {
      setSubmitError('epochs: ожидалось целое число >= 1');
      return;
    }
    // Ф5.8e: приоритет 0..10 и лимит времени в минутах (в API — секунды).
    const priorityValue = priority.trim() === '' ? 0 : Number(priority);
    if (!Number.isInteger(priorityValue) || priorityValue < 0 || priorityValue > 10) {
      setSubmitError('приоритет: целое 0..10');
      return;
    }
    let timeLimitS: number | undefined;
    if (timeLimitMinutes.trim() !== '') {
      const minutesValue = Number(timeLimitMinutes);
      if (!Number.isInteger(minutesValue) || minutesValue < 1) {
        setSubmitError('лимит времени: пусто (без лимита) или целое >= 1 мин');
        return;
      }
      timeLimitS = minutesValue * 60;
    }
    // Тикет #16: шлём только роли, которые нужны выбранным датасетам.
    const roles: Record<string, string> = {};
    for (const role of Object.keys(availableRoles)) {
      const value = modelRoles[role];
      if (value) roles[role] = value;
    }
    // Тикет #8: без выбора ставить нечего.
    if (selection.length === 0) {
      setSubmitError('выберите датасет или служебный таск');
      return;
    }
    // Ф5.1: ручки генерации — проверяем диапазоны до отправки (сервис тоже
    // вернёт 422, но здесь сообщение понятнее и без похода в сеть).
    const knobs: Record<string, unknown> = {};
    const temperatureValue = Number(temperature);
    if (temperature.trim() === '' || !Number.isFinite(temperatureValue)) {
      setSubmitError('temperature: ожидалось число');
      return;
    }
    if (temperatureValue < 0 || temperatureValue > 2) {
      setSubmitError('temperature: диапазон 0.0–2.0');
      return;
    }
    knobs['temperature'] = temperatureValue;
    if (maxTokens.trim() !== '') {
      const value = Number(maxTokens);
      if (!Number.isInteger(value) || value < 1) {
        setSubmitError('max_tokens: пусто (без лимита) или целое >= 1');
        return;
      }
      knobs['max_tokens'] = value;
    }
    // §3: shuffle существует ради случайной подвыборки — без положительного
    // лимита это перемешивание полного датасета, сервис ответил бы 422.
    if (shuffle && sampleLimit.trim() === '') {
      setSubmitError('shuffle: нужен лимит сэмплов — перемешивается подвыборка');
      return;
    }
    // #31: лимит сэмплов — пусто = весь датасет.
    if (sampleLimit.trim() !== '') {
      const value = Number(sampleLimit);
      if (!Number.isInteger(value) || value < 1) {
        setSubmitError('лимит сэмплов: пусто (весь датасет) или целое >= 1');
        return;
      }
      knobs['limit'] = value;
      // §3: выборку и порядок задаёт seed; ключ идёт только вместе с лимитом.
      if (shuffle) {
        knobs['shuffle'] = true;
      }
    }
    // longctx_stress Q1: параллельные запросы (уровень потоков стресс-теста).
    if (maxSamples.trim() !== '') {
      const value = Number(maxSamples);
      if (!Number.isInteger(value) || value < 1 || value > 256) {
        setSubmitError('параллельные запросы: пусто (по умолчанию) или целое 1..256');
        return;
      }
      knobs['max_samples'] = value;
    }
    // W5C §11.2: ручки стресс-теста — только когда выбран longctx_stress;
    // пустое = не передаём (канон limit/max_samples), min <= max.
    if (isLongctx) {
      const longctx = buildLongctxKnobs({
        ctxMin,
        ctxMax,
        turnMin,
        turnMax,
        durationMin,
      });
      if (longctx.error) {
        setSubmitError(longctx.error);
        return;
      }
      Object.assign(knobs, longctx.knobs);
    }
    if (reasoningEffort !== 'auto') {
      knobs['reasoning_effort'] = reasoningEffort;
    }
    // W2C: `auto` — ключа нет вовсе (не пустая строка/undefined), сервис
    // подставит REQUIRED_SANDBOX; явный `local` для math_python даёт 422.
    if (sandbox !== 'auto') {
      knobs['sandbox'] = sandbox;
    }
    if (systemPrompt.trim()) {
      knobs['system_prompt'] = systemPrompt.trim();
    }
    if (topP.trim() !== '') {
      const value = Number(topP);
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        setSubmitError('top_p: диапазон 0.0–1.0');
        return;
      }
      knobs['top_p'] = value;
    }
    if (topK.trim() !== '') {
      const value = Number(topK);
      if (!Number.isInteger(value) || value < 0) {
        setSubmitError('top_k: целое >= 0');
        return;
      }
      knobs['top_k'] = value;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setSubmitNotice(null);
    setTokenError(null);
    try {
      // Ф5.6: выбранный эксперимент; «новый» -> создаём перед постановкой.
      let experimentName = experiment;
      if (experiment === NEW_EXPERIMENT_VALUE) {
        const name = newExperiment.trim();
        if (!name) {
          setSubmitError('имя нового эксперимента: пусто');
          setIsSubmitting(false);
          return;
        }
        const createdExperiment = await createExperiment(name, token);
        experimentName = createdExperiment.name;
        setExperimentOptions((prev) => (prev.includes(name) ? prev : [...prev, name]));
        setExperiment(name);
        setNewExperiment('');
      }

      const created: string[] = [];
      // §1: 2+ пары (любого вида) -> один составной прогон с общим group_id.
      // Внешняя пара уходит как `dataset` (task определяет сервис), локальная —
      // как `dataset::task`; system_prompt у внешних вшит в inspect_evals.
      if (isGroupRun) {
        const groupKnobs = { ...knobs };
        // system_prompt у внешних вшит в inspect_evals — в группе с внешними
        // парами ручку не шлём вовсе (payload один на все пары); в локальной
        // группе она работает как у одиночной задачи.
        if (selectedExternalDatasets.length > 0) {
          delete groupKnobs['system_prompt'];
        }
        const group = await createGroupJobs(
          {
            datasets: groupPairs.map((pair) => pair.key),
            model,
            seed: seedValue,
            epochs: epochsValue,
            scheduledAt: scheduledAt || undefined,
            experiment: experimentName,
            knobs: groupKnobs,
            priority: priorityValue,
            timeLimitS,
            modelRoles: roles,
            allowSelfJudge,
            name: runName.trim() || undefined,
          },
          token,
        );
        group.jobs.forEach((job) => created.push(job.jobId.slice(0, 8)));
        setSubmitNotice(
          `Составной прогон ${group.groupId.slice(0, 8)}: задач ${created.length} (${created.join(', ')}).`,
        );
      } else if (selectedExternalDatasets.length === 1) {
        const name = selectedExternalDatasets[0];
        // system_prompt у внешних датасетов вшит в inspect_evals — не шлём.
        const externalKnobs = { ...knobs };
        delete externalKnobs['system_prompt'];
        const job = await createJob(
          {
            task: name,
            dataset: name,
            model,
            seed: seedValue,
            epochs: epochsValue,
            scheduledAt: scheduledAt || undefined,
            experiment: experimentName,
            knobs: externalKnobs,
            priority: priorityValue,
            timeLimitS,
            modelRoles: roles,
            allowSelfJudge,
            name: runName.trim() || undefined,
          },
          token,
        );
        created.push(job.jobId.slice(0, 8));
        setSubmitNotice(`Job ${created[0]} поставлен в очередь.`);
      }
      // Служебные таски — всегда отдельные задачи на локальном датасете,
      // в составной прогон не входят.
      for (const taskName of selectedServiceTasks) {
        const job = await createJob(
          {
            task: taskName,
            dataset: localDataset,
            model,
            seed: seedValue,
            epochs: epochsValue,
            scheduledAt: scheduledAt || undefined,
            experiment: experimentName,
            knobs,
            priority: priorityValue,
            timeLimitS,
            // Роли — только у внешних датасетов (у служебных тасков их нет).
            modelRoles: {},
            allowSelfJudge,
            name: runName.trim() || undefined,
          },
          token,
        );
        created.push(job.jobId.slice(0, 8));
        if (!isGroupRun && selectedExternalDatasets.length === 0) {
          setSubmitNotice(
            selectedServiceTasks.length === 1
              ? `Job ${created[created.length - 1]} поставлен в очередь.`
              : `Поставлено задач: ${created.length} (${created.join(', ')}).`,
          );
        }
      }
      // Локальные датасеты со своими тасками (math_tooluse и т.п.): вне группы
      // каждый выбранный таск -> отдельная задача; внутри группы пары уже
      // ушли одним запросом, второй раз их не ставим.
      // Роли у локальных осей такие же, как у внешних датасетов (спека
      // 2026-11-10 §1): одиночный локальный job получает собранные `roles`.
      if (!isGroupRun) {
        for (const { dataset, task } of selectedLocalTasks) {
          const job = await createJob(
            {
              task,
              dataset,
              model,
              seed: seedValue,
              epochs: epochsValue,
              scheduledAt: scheduledAt || undefined,
              experiment: experimentName,
              knobs,
              priority: priorityValue,
              timeLimitS,
              modelRoles: roles,
              allowSelfJudge,
              name: runName.trim() || undefined,
            },
            token,
          );
          created.push(job.jobId.slice(0, 8));
          if (selectedExternalDatasets.length === 0) {
            setSubmitNotice(
              selectedLocalTasks.length === 1
                ? `Job ${created[created.length - 1]} поставлен в очередь.`
                : `Поставлено задач: ${created.length} (${created.join(', ')}).`,
            );
          }
        }
      }
      // §2: флаг само-оценки — разовое разрешение. После успешной постановки
      // возвращаем его в дефолт (off), чтобы он не залипал на следующем прогоне.
      setAllowSelfJudge(false);
      await refresh(false);
    } catch (e: unknown) {
      if (e instanceof ZalaApiError && e.status === 401) {
        setTokenError('неверный токен');
      } else {
        setSubmitError(errorText(e));
      }
    } finally {
      setIsSubmitting(false);
    }
  }, [
    token,
    seed,
    epochs,
    selection,
    model,
    selectedExternalDatasets,
    selectedServiceTasks,
    selectedLocalTasks,
    groupPairs,
    isGroupRun,
    localDataset,
    availableRoles,
    modelRoles,
    allowSelfJudge,
    scheduledAt,
    experiment,
    newExperiment,
    runName,
    temperature,
    maxTokens,
    sampleLimit,
    shuffle,
    maxSamples,
    reasoningEffort,
    sandbox,
    systemPrompt,
    topP,
    topK,
    priority,
    timeLimitMinutes,
    isLongctx,
    ctxMin,
    ctxMax,
    turnMin,
    turnMax,
    durationMin,
    refresh,
  ]);

  const onCancel = useCallback(
    async (jobId: string) => {
      // Ф5 §8.3: отмена running необратима — подтверждаем.
      if (!window.confirm(`Отменить задачу ${jobId.slice(0, 8)}? Прогон будет прерван.`)) {
        return;
      }
      setPendingJobId(jobId);
      setActionError(null);
      setTokenError(null);
      try {
        await cancelJob(jobId, token);
        await refresh(false);
      } catch (e: unknown) {
        handleActionError(e);
        // D7-AW: 409 — строку уже отменили или её держит чужая транзакция.
        // Причину показываем, но очередь перечитываем: иначе строка врёт.
        if (e instanceof ZalaApiError && e.status === 409) {
          await refresh(false);
        }
      } finally {
        setPendingJobId(null);
      }
    },
    [token, refresh, handleActionError],
  );

  const onDelete = useCallback(
    async (jobId: string) => {
      if (!window.confirm(`Удалить задачу ${jobId.slice(0, 8)} из очереди? Run и лог останутся.`)) {
        return;
      }
      setPendingJobId(jobId);
      setActionError(null);
      setTokenError(null);
      try {
        await deleteJob(jobId, token);
        await refresh(false);
      } catch (e: unknown) {
        handleActionError(e);
      } finally {
        setPendingJobId(null);
      }
    },
    [token, refresh, handleActionError],
  );

  // B-113: очистка идёт по выбранному статусу. Без фильтра — по pending,
  // как раньше: это очередь, а не история.
  const clearStatus = statusFilter || 'pending';
  const onClearQueue = useCallback(async () => {
    const label = STATUS_LABELS[clearStatus] ?? clearStatus;
    if (!window.confirm(`Удалить ВСЕ задачи со статусом «${label}»? Run и логи останутся.`)) {
      return;
    }
    setActionError(null);
    setTokenError(null);
    try {
      const { deleted } = await clearQueue(clearStatus, token);
      setSubmitNotice(`Удалено (${label}): ${deleted}`);
      await refresh(false);
    } catch (e: unknown) {
      handleActionError(e);
    }
  }, [clearStatus, token, refresh, handleActionError]);

  const onRetry = useCallback(
    async (jobId: string) => {
      setPendingJobId(jobId);
      setActionError(null);
      setTokenError(null);
      try {
        await retryJob(jobId, token);
        await refresh(false);
      } catch (e: unknown) {
        handleActionError(e);
      } finally {
        setPendingJobId(null);
      }
    },
    [token, refresh, handleActionError],
  );

  /** Ф9 §5.4: отметка строки таблицы. */
  const onToggleJob = useCallback((jobId: string, checked: boolean) => {
    setSelectedJobs((prev) => (checked ? [...prev, jobId] : prev.filter((id) => id !== jobId)));
  }, []);

  /**
   * Ф9 §5.3: свернуть/развернуть составной прогон. Текущее состояние — ручное,
   * а без него дефолт из данных (свежая или идущая группа раскрыта); выбор
   * переживает перезагрузку.
   */
  const onToggleGroup = useCallback(
    (groupId: string) => {
      const groupJobs = jobs.filter((job) => job.groupId === groupId);
      const current = groupId in groupOverrides ? groupOverrides[groupId] : isGroupExpandedByDefault(groupJobs);
      const next = { ...groupOverrides, [groupId]: !current };
      setGroupOverrides(next);
      writeGroupOverrides(next);
    },
    [jobs, groupOverrides],
  );

  const onSelectAll = useCallback(
    (checked: boolean) => {
      setSelectedJobs(checked ? jobs.map((job) => job.jobId) : []);
    },
    [jobs],
  );

  /** Ф9 §5.4: массовое действие по выделению (контракт `POST /jobs/bulk`). */
  const onBulk = useCallback(
    async (action: 'cancel' | 'retry' | 'delete') => {
      if (selectedJobs.length === 0) {
        return;
      }
      try {
        const result = await bulkJobs(action, selectedJobs, token);
        setSelectedJobs(result.failed.map((item) => item.id));
        if (result.failed.length > 0) {
          setActionError(
            `${result.failed.length} из ${selectedJobs.length} не выполнено: ${result.failed[0].error}`,
          );
        }
        await refresh(false);
      } catch (e: unknown) {
        setActionError(errorText(e));
      }
    },
    [selectedJobs, token, refresh],
  );

  /** Ф9 §5.3: отмена всей группы (контракт `POST /groups/{id}/cancel`). */
  const onCancelGroup = useCallback(
    async (groupId: string) => {
      try {
        const result = await cancelGroup(groupId, token);
        if (result.failed.length > 0) {
          setActionError(`Отменено ${result.done.length}, не вышло ${result.failed.length}: ${result.failed[0].error}`);
        }
        await refresh(false);
      } catch (e: unknown) {
        setActionError(errorText(e));
        // D7-AW: при 409 часть задач группы уже отменена — перечитываем
        // очередь, чтобы не показывать устаревшие статусы.
        if (e instanceof ZalaApiError && e.status === 409) {
          await refresh(false);
        }
      }
    },
    [token, refresh],
  );

  /**
   * Открыть прогон задачи (Ф9 §5.3): сервер находит run по тегу
   * `zala.job_id`, открываем страницу прогона в MLflow.
   */
  const onOpenRun = useCallback(async (jobId: string) => {
    try {
      const run = await getJobRun(jobId);
      window.open(`#/experiments/${run.experimentId}/runs/${run.runId}`, '_blank');
    } catch (e: unknown) {
      setActionError(`Прогон не найден: ${errorText(e)}`);
    }
  }, []);

  /** E1: сервис недоступен (сетевая ошибка) — отдельный Alert с повтором. */
  const isServiceDown = Boolean(loadError?.offline) || (healthStatus === 'down' && Boolean(healthError));
  const hasToken = token.trim().length > 0;

  const healthColor = useMemo(() => {
    if (healthStatus === 'ok') {
      return 'lime';
    }
    if (healthStatus === 'degraded') {
      return 'lemon';
    }
    if (healthStatus === 'down') {
      return 'coral';
    }
    return 'default';
  }, [healthStatus]);

  return (
    <div css={{ padding: theme.spacing.lg, display: 'flex', flexDirection: 'column', gap: theme.spacing.lg }}>
      {/* Шапка: заголовок, здоровье API, обновление, токен (Ф9 §5.1). */}
      <div css={{ display: 'flex', gap: theme.spacing.md, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div css={{ flex: '1 1 260px' }}>
          <Typography.Title level={2} css={{ marginBottom: theme.spacing.xs }}>
            Планировщик
          </Typography.Title>
          <Typography.Paragraph color="secondary" css={{ marginBottom: 0 }}>
            Очередь прогонов, постановка задач и оценка длительности
          </Typography.Paragraph>
        </div>

        <div css={{ display: 'flex', gap: theme.spacing.sm, alignItems: 'center', flexWrap: 'wrap' }}>
          <Tag componentId="zala.jobs.health" color={healthColor}>
            API: {healthStatus}
          </Tag>
          {/* Активные сессии: сколько сэмплов идёт прямо сейчас по всем
              воркерам. Считаем сессии, а не вызовы модели — один сэмпл в
              react-цикле делает несколько запросов, но занимает одну
              сессию. Держим ниже лимита шлюза, иначе RateLimitError. */}
          <Tag componentId="zala.jobs.live_requests" color={liveRequests > 0 ? 'indigo' : undefined}>
            Активных сессий: {liveRequests}
          </Tag>
          {isRefreshing && <Spinner size="small" />}
          <Button componentId="zala.jobs.refresh" onClick={() => refresh(false)} disabled={isLoading}>
            Обновить
          </Button>
          <Button
            componentId="zala.jobs.header.token"
            onClick={() => setTokenOpen((open) => !open)}
            danger={Boolean(tokenError)}
          >
            {token ? 'Токен задан' : 'Токен не задан'}
          </Button>
        </div>
      </div>

      {tokenOpen && (
        <div css={{ display: 'flex', gap: theme.spacing.sm, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div css={{ flex: '1 1 320px', minWidth: 240 }}>
            <Typography.Text color="secondary">Токен сервиса (только для POST)</Typography.Text>
            <Input
              componentId="zala.jobs.token"
              type="password"
              value={token}
              onChange={(e) => onTokenChange(e.target.value)}
              placeholder="Bearer-токен zalabench-api"
              validationState={tokenError ? 'error' : undefined}
              autoComplete="off"
            />
            {tokenError && (
              <Typography.Text color="error" css={{ display: 'block', marginTop: theme.spacing.xs }}>
                {tokenError}
              </Typography.Text>
            )}
          </div>
          <Button componentId="zala.jobs.header.token_close" onClick={() => setTokenOpen(false)}>
            Готово
          </Button>
        </div>
      )}

      {/* Тулбар: поиск и фильтры (Ф9 §5.2). */}
      <div css={{ display: 'flex', gap: theme.spacing.sm, alignItems: 'center', flexWrap: 'wrap' }}>
        <div css={{ flex: '1 1 280px', minWidth: 200 }}>
          <Input
            componentId="zala.jobs.toolbar.search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(0);
            }}
            placeholder="Поиск по задаче или id"
            aria-label="Поиск по очереди"
          />
        </div>
        <Typography.Text color="secondary">Статус:</Typography.Text>
        <select
          data-component-id="zala.jobs.status_filter"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(0);
          }}
          css={{ padding: '4px 8px', borderRadius: 4 }}
        >
          <option value="">все</option>
          {Object.keys(STATUS_LABELS).map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <select
          data-component-id="zala.jobs.toolbar.sort"
          value={`${sortKey}:${sortOrder}`}
          onChange={(e) => {
            const [key, order] = e.target.value.split(':');
            setSortKey(key as 'created_at' | 'status' | 'model');
            setSortOrder(order as 'asc' | 'desc');
            setPage(0);
          }}
          css={{ padding: '4px 8px', borderRadius: 4 }}
        >
          <option value="created_at:desc">сначала новые</option>
          <option value="created_at:asc">сначала старые</option>
          <option value="status:asc">по статусу</option>
          <option value="model:asc">по модели</option>
        </select>
        {(searchQuery || statusFilter) && (
          <Button
            componentId="zala.jobs.toolbar.reset"
            onClick={() => {
              setSearchQuery('');
              setStatusFilter('');
              setPage(0);
            }}
          >
            Сбросить фильтры
          </Button>
        )}
        {/* Ф5 §8.3: массовая очистка — по выбранному статусу. */}
        <Button
          componentId="zala.jobs.clear_queue"
          onClick={onClearQueue}
          disabled={!hasToken || pendingJobId !== null || jobs.every((job) => job.status !== clearStatus)}
        >
          Очистить {STATUS_LABELS[clearStatus] ?? clearStatus}
        </Button>
      </div>

      {/* E1: сервис недоступен. */}
      {isServiceDown && (
        <Alert
          componentId="zala.jobs.unavailable"
          type="error"
          message="Сервис недоступен"
          description={loadError?.message || healthError || `Проверьте, что zalabench-api запущен (${getApiBase()}).`}
          actions={[
            { componentId: 'zala.jobs.unavailable_retry', children: 'Повторить', onClick: () => refresh(true) },
          ]}
        />
      )}

      {/* Прочие ошибки загрузки очереди. */}
      {loadError && !isServiceDown && (
        <Alert
          componentId="zala.jobs.load_error"
          type="error"
          message="Не удалось загрузить очередь"
          description={loadError.message}
          actions={[{ componentId: 'zala.jobs.load_retry', children: 'Повторить', onClick: () => refresh(true) }]}
        />
      )}

      <div css={{ display: 'flex', gap: theme.spacing.lg, alignItems: 'flex-start' }}>
        {/* Очередь. */}
        <div css={{ flex: '1 1 0', minWidth: 0 }}>
          <div css={{ display: 'flex', gap: theme.spacing.sm, alignItems: 'center' }}>
            <Typography.Title level={4} css={{ marginBottom: 0 }}>
              Очередь
            </Typography.Title>
            <Typography.Text color="secondary">
              {jobs.length} из {total}
            </Typography.Text>
          </div>

          <JobsTable
            jobs={jobs}
            total={total}
            page={page}
            pageSize={pageSize}
            selection={selectedJobs}
            expandedGroups={expandedGroups}
            collapsedGroups={collapsedGroups}
            loading={isLoading}
            loadError={loadError?.message ?? null}
            offline={Boolean(loadError?.offline)}
            hasToken={hasToken}
            onToggle={onToggleJob}
            onToggleGroup={onToggleGroup}
            onSelectAll={onSelectAll}
            onPage={setPage}
            onSize={(size) => {
              setPageSize(size);
              setPage(0);
            }}
            onCancel={onCancel}
            onRetry={onRetry}
            onDelete={onDelete}
            onBulk={onBulk}
            onCancelGroup={onCancelGroup}
            onRefresh={() => refresh(false)}
            onOpenRun={onOpenRun}
            filtersActive={Boolean(searchQuery || statusFilter)}
            onResetFilters={() => {
              setSearchQuery('');
              setStatusFilter('');
              setPage(0);
            }}
            actionError={actionError}
            onDismissActionError={() => setActionError(null)}
            onRequestToken={() => setTokenOpen(true)}
          />

        </div>

        {/* Постановка задачи. */}
        <JobComposer
          selection={selection}
          onSelectionToggle={onSelectionToggle}
          model={model}
          setModel={setModel}
          modelOptions={modelOptions}
          experiment={experiment}
          setExperiment={setExperiment}
          experimentOptions={experimentOptions}
          newExperiment={newExperiment}
          setNewExperiment={setNewExperiment}
          runName={runName}
          setRunName={setRunName}
          seed={seed}
          setSeed={setSeed}
          epochs={epochs}
          setEpochs={setEpochs}
          maxSamples={maxSamples}
          setMaxSamples={setMaxSamples}
          ctxMin={ctxMin}
          setCtxMin={setCtxMin}
          ctxMax={ctxMax}
          setCtxMax={setCtxMax}
          turnMin={turnMin}
          setTurnMin={setTurnMin}
          turnMax={turnMax}
          setTurnMax={setTurnMax}
          durationMin={durationMin}
          setDurationMin={setDurationMin}
          scheduledAt={scheduledAt}
          setScheduledAt={setScheduledAt}
          priority={priority}
          setPriority={setPriority}
          timeLimitMinutes={timeLimitMinutes}
          setTimeLimitMinutes={setTimeLimitMinutes}
          modelRoles={modelRoles}
          setModelRoles={setModelRoles}
          availableRoles={availableRoles}
          temperature={temperature}
          setTemperature={setTemperature}
          maxTokens={maxTokens}
          setMaxTokens={setMaxTokens}
          sampleLimit={sampleLimit}
          setSampleLimit={setSampleLimit}
          shuffle={shuffle}
          setShuffle={setShuffle}
          allowSelfJudge={allowSelfJudge}
          setAllowSelfJudge={setAllowSelfJudge}
          reasoningEffort={reasoningEffort}
          setReasoningEffort={setReasoningEffort}
          sandbox={sandbox}
          setSandbox={setSandbox}
          systemPrompt={systemPrompt}
          setSystemPrompt={setSystemPrompt}
          topP={topP}
          setTopP={setTopP}
          topK={topK}
          setTopK={setTopK}
          advancedOpen={advancedOpen}
          setAdvancedOpen={setAdvancedOpen}
          token={token}
          hasToken={hasToken}
          errors={errors}
          estimate={estimate}
          estimateError={estimateError}
          isSubmitting={isSubmitting}
          submitError={submitError}
          submitNotice={submitNotice}
          setSubmitNotice={setSubmitNotice}
          onSubmit={onSubmit}
          externalDatasets={externalDatasets}
          localTaskDatasets={localTaskDatasets}
          serviceTasks={serviceTasks}
          localDataset={localDataset}
        />
      </div>
    </div>
  );
};

export default JobsPage;
