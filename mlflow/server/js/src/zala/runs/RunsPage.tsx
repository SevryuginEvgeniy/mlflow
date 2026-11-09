/**
 * ZALABench — страница прогонов `/#/zala` (фаза 10, T3 + сборка T6).
 *
 * Два пояса (§3.4): список фиксированной ширины со своей прокруткой и
 * инспектор, который занимает остаток и никогда не уезжает под список.
 * Контейнер — `display:flex` без `flex-wrap`: именно `flex-wrap: wrap`
 * старой страницы (`ZalaPage.tsx:1482`) и был причиной переноса инспектора.
 *
 * Состояние фильтров живёт только в URL (§3.3): локального `useState` для
 * них нет, `limit` меняет размер страницы и не сбрасывает `a`/`b`.
 *
 * Сборка T6: пояс инспектора — настоящий `RunInspector` (T4), низ пояса
 * списка — `CompareTray` (T5), поверх инспектора — `CompareSheet` (T5),
 * вторичный вид пояса списка — `RunsMatrix` (§3.11).
 *
 * Метрики для листа сравнения и матрицы догружаются отдельно: `GET /runs`
 * отдаёт строку без метрик (§3.2), а листу нужны value/CI/status. Источник —
 * MLflow REST `runs/get` (метрики + теги прогона), разбор — `toCompareRun`
 * из `compare.ts`, тот же адаптер, что у T5.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Input,
  SimpleSelect,
  SimpleSelectOption,
  Spinner,
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { getAjaxUrl } from '../../common/utils/FetchUtils';
import { useSearchParams } from '../../common/utils/RoutingUtils';
import { ZalaApiError, listExperiments } from '../jobsApi';
import type { FacetItem, RunRowData, RunsDays, RunsFilters, RunsLimit, RunsPageData } from './runsApi';
import {
  ANY_VALUE,
  DEFAULT_FILTERS,
  EXPERIMENT_ALL,
  RUNS_PAGE_LIMITS,
  applyFilters,
  fetchRun,
  fetchRuns,
  filtersFromParams,
  hasActiveFilters,
  isAbortError,
} from './runsApi';
import { RunList } from './RunList';
import { RunInspector } from './RunInspector';
import { CompareTray } from './CompareTray';
import type { TrayItem } from './CompareTray';
import { CompareSheet } from './CompareSheet';
import { RunsMatrix } from './RunsMatrix';
import type { MatrixRun } from './RunsMatrix';
import type { CompareRun, RawRunLike } from './compare';
import { toCompareRun } from './compare';
import {
  NarrowInspectorOverlay,
  RunsEmptyState,
  RunsNoMatchState,
  RunsUnavailableState,
  noMatchHint,
  useNarrowLayout,
} from './states';

/** Высота шапки страницы (заголовок + тулбар) для `calc(100vh - …)` §3.4. */
const BELT_HEIGHT = 'calc(100vh - 148px)';

/** Ширина пояса списка (§3.4). */
const LIST_BELT_WIDTH = 400;

/**
 * Сколько строк матрица догружает метриками.
 *
 * Матрице нужны метрики КАЖДОЙ строки, а `GET /runs` их не отдаёт — это
 * отдельный запрос на прогон. 50 строк — предел, за которым открытие
 * матрицы превращается в 200 запросов к MLflow; остальное видно в списке.
 */
const MATRIX_ROW_LIMIT = 50;

/** Ключ sessionStorage с Bearer-токеном сервиса (как в `JobsPage.tsx:40`). */
const TOKEN_STORAGE_KEY = 'zala.apiToken';

/** Окна `days` с подписями. */
const DAYS_OPTIONS: Array<{ value: RunsDays; label: string }> = [
  { value: '1', label: 'за сутки' },
  { value: '7', label: 'за неделю' },
  { value: '30', label: 'за месяц' },
  { value: 'all', label: 'за всё время' },
];

interface LoadError {
  status: number;
  message: string;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const toLoadError = (error: unknown): LoadError => ({
  status: error instanceof ZalaApiError ? error.status : 0,
  message: errorText(error),
});

/** Варианты селекта: список + текущее значение, даже если оно выпало из списка. */
const withCurrent = (names: string[], current: string, anyValue: string): string[] => {
  if (current !== anyValue && !names.includes(current)) {
    return [current, ...names];
  }
  return names;
};

/** Варианты селекта: фасет + текущее значение, даже если оно выпало из фасета. */
const facetOptions = (items: FacetItem[] | undefined, current: string): string[] =>
  withCurrent(
    (items ?? []).map((item) => item.name),
    current,
    ANY_VALUE,
  );

/**
 * Читает токен из sessionStorage — тот же ключ, что у планировщика.
 *
 * Прямой доступ к хранилищу ловится `@databricks/no-direct-storage`;
 * `useSessionStorage` в форке нет, а `JobsPage` свой `readToken` не
 * экспортирует, поэтому здесь тот же приём, что в `LeaderboardPage.tsx:178`:
 * точечный `eslint-disable` с объяснением (правило не защищённое —
 * GOTCHAS п.202 касается только `no-dynamic-property-value`).
 */
const readToken = (): string => {
  try {
    // eslint-disable-next-line @databricks/no-direct-storage -- токен вне React, как в JobsPage
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

/** MLflow REST: прогон целиком (метрики + теги) — источник для `toCompareRun`. */
const MLFLOW_RUN_GET = 'ajax-api/2.0/mlflow/runs/get';

/** Ответ `runs/get` — только используемые поля. */
interface MlflowRunPayload {
  run?: {
    info?: { run_id?: string; run_name?: string; status?: string };
    data?: {
      /** `value` — число, но `NaN`/`Infinity` сервер отдаёт строкой (GOTCHAS п.107). */
      metrics?: Array<{ key: string; value: number | string }>;
      tags?: Array<{ key: string; value: string }>;
    };
  };
}

/** Приводит значение метрики к числу; `NaN` остаётся `NaN`, мусор — `undefined`. */
const toMetricNumber = (value: unknown): number | undefined => {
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

/**
 * Метрики и теги прогона из MLflow REST, приведённые к `CompareRun` (§3.7).
 *
 * `searchZalaRuns` (`api.ts`) здесь не подходит: он ищет по `experiment_ids`,
 * а `GET /runs/{id}` id эксперимента не отдаёт. `runs/get` — тот же MLflow
 * REST и тот же набор полей (`data.metrics` + `data.tags`), но по одному
 * прогону и без лишнего поиска.
 */
const fetchRawRun = async (run: RunRowData): Promise<CompareRun> => {
  const response = await fetch(`${getAjaxUrl(MLFLOW_RUN_GET)}?run_id=${encodeURIComponent(run.run_id)}`);
  if (!response.ok) {
    throw new Error(`MLflow вернул ${response.status} на runs/get`);
  }
  const payload = (await response.json()) as MlflowRunPayload;
  const metrics: Record<string, number> = {};
  (payload.run?.data?.metrics ?? []).forEach(({ key, value }) => {
    const parsed = toMetricNumber(value);
    if (parsed !== undefined) {
      metrics[key] = parsed;
    }
  });
  const tags: Record<string, string> = {};
  (payload.run?.data?.tags ?? []).forEach(({ key, value }) => {
    tags[key] = value;
  });
  const raw: RawRunLike = {
    runId: run.run_id,
    runName: payload.run?.info?.run_name || run.run_name,
    model: run.model,
    dataset: run.dataset,
    status: payload.run?.info?.status || run.status,
    metrics,
    tags,
  };
  return toCompareRun(raw);
};

/** Пустой пояс инспектора: прогон ещё не выбран. */
const InspectorEmpty = () => {
  const { theme } = useDesignSystemTheme();
  return (
    <div
      data-component-id="zala.runs.inspector.empty"
      css={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.xs,
        padding: theme.spacing.lg,
        textAlign: 'center',
        backgroundColor: theme.colors.backgroundSecondary,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
      }}
    >
      <Typography.Text css={{ fontWeight: 600 }}>Выберите прогон в списке</Typography.Text>
      <Typography.Text color="secondary" size="sm">
        Детали, метрики и сэмплы появятся здесь.
      </Typography.Text>
    </div>
  );
};

/** Пояс инспектора, пока метрики сравнения грузятся (или не загрузились). */
const CompareLoading = ({ failed, onRetry }: { failed: boolean; onRetry: () => void }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div
      data-component-id="zala.runs.compare_loading"
      css={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.sm,
        padding: theme.spacing.lg,
        textAlign: 'center',
        backgroundColor: theme.colors.backgroundSecondary,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
      }}
    >
      {failed ? (
        <>
          <Typography.Text css={{ fontWeight: 600 }}>Не удалось загрузить метрики прогонов</Typography.Text>
          <Typography.Text color="secondary" size="sm">
            Лист сравнения строится по метрикам из MLflow; без них сравнивать нечего.
          </Typography.Text>
          <Button componentId="zala.runs.compare_loading.retry" onClick={onRetry}>
            Повторить
          </Button>
        </>
      ) : (
        <>
          <Spinner size="small" />
          <Typography.Text color="secondary">Загружаем метрики для сравнения…</Typography.Text>
        </>
      )}
    </div>
  );
};

export const RunsPage = (): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const narrow = useNarrowLayout();

  const filters = useMemo(() => filtersFromParams(searchParams), [searchParams]);
  const baseId = searchParams.get('a');
  const otherId = searchParams.get('b');

  const [items, setItems] = useState<RunRowData[]>([]);
  const [page, setPage] = useState<RunsPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<Date | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [extraRuns, setExtraRuns] = useState<Record<string, RunRowData>>({});
  const [missingIds, setMissingIds] = useState<string[]>([]);
  const [tray, setTray] = useState<string[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const [apiToken] = useState<string>(() => readToken());
  const [experiments, setExperiments] = useState<string[]>([]);

  /**
   * Список экспериментов для селекта — публичный `GET /experiments` (§3.2).
   *
   * Недоступный сервис страницу не роняет: в селекте остаются «все» и
   * текущее значение, а список прогонов показывает свою ошибку.
   */
  useEffect(() => {
    let alive = true;
    listExperiments()
      .then((list) => {
        if (alive) {
          setExperiments(list.map((item) => item.name));
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Метрики прогонов для листа сравнения и матрицы (§3.7, §3.11).
  const [rawRuns, setRawRuns] = useState<Record<string, CompareRun>>({});
  const [rawFailed, setRawFailed] = useState<string[]>([]);
  const loadedRaw = useRef<Set<string>>(new Set());
  const inFlightRaw = useRef<Set<string>>(new Set());

  /** Запись фильтров в URL: `a`/`b` сохраняются (§3.3). */
  const updateFilters = useCallback(
    (patch: Partial<RunsFilters>) => {
      setSearchParams(applyFilters(searchParams, { ...filters, ...patch }), { replace: true });
    },
    [filters, searchParams, setSearchParams],
  );

  const resetFilters = useCallback(() => {
    setSearchParams(applyFilters(searchParams, DEFAULT_FILTERS), { replace: true });
  }, [searchParams, setSearchParams]);

  /** Запись `a`/`b` в URL: лист сравнения открыт только при обоих (§3.3). */
  const setCompareIds = useCallback(
    (nextBase: string | null, nextOther: string | null) => {
      const params = new URLSearchParams(searchParams);
      if (nextBase) {
        params.set('a', nextBase);
      } else {
        params.delete('a');
      }
      if (nextOther) {
        params.set('b', nextOther);
      } else {
        params.delete('b');
      }
      setSearchParams(params, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Список: серверная фильтрация, поиск с коротким debounce.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const timer = setTimeout(
      () => {
        fetchRuns({ ...filters }, controller.signal)
          .then((data) => {
            if (controller.signal.aborted) {
              return;
            }
            setPage(data);
            setItems(data.items);
            setLastLoadedAt(new Date());
          })
          .catch((loadError: unknown) => {
            if (isAbortError(loadError)) {
              return;
            }
            setError(toLoadError(loadError));
          })
          .finally(() => {
            if (!controller.signal.aborted) {
              setLoading(false);
            }
          });
      },
      filters.q ? 250 : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [filters, reloadToken]);

  // E14: `a`/`b` вне текущего фильтра догружаются точечно (§3.3).
  useEffect(() => {
    const known = new Set(items.map((run) => run.run_id));
    [baseId, otherId].forEach((runId) => {
      if (!runId || known.has(runId) || extraRuns[runId] || missingIds.includes(runId)) {
        return;
      }
      fetchRun(runId)
        .then((run) => setExtraRuns((current) => ({ ...current, [run.run_id]: run })))
        .catch((loadError: unknown) => {
          if (loadError instanceof ZalaApiError && loadError.status === 404) {
            setMissingIds((current) => (current.includes(runId) ? current : [...current, runId]));
          }
        });
    });
  }, [baseId, otherId, items, extraRuns, missingIds]);

  const byId = useMemo(() => {
    const map = new Map<string, RunRowData>();
    items.forEach((run) => map.set(run.run_id, run));
    // Догруженный прогон не перетирает свежую строку из текущей выборки.
    Object.keys(extraRuns).forEach((runId) => {
      if (!map.has(runId)) {
        map.set(runId, extraRuns[runId]);
      }
    });
    return map;
  }, [items, extraRuns]);

  const baseRun = baseId ? (byId.get(baseId) ?? null) : null;
  const otherRun = otherId ? (byId.get(otherId) ?? null) : null;
  const compareOpen = Boolean(baseRun && otherRun);
  const outOfFilterIds = useMemo(() => Object.keys(extraRuns), [extraRuns]);
  // E15: предупреждение только про прогоны, которые всё ещё в сравнении.
  const missingInCompare = missingIds.filter((runId) => runId === baseId || runId === otherId);
  const selectedRun = selectedRunId ? (byId.get(selectedRunId) ?? null) : (baseRun ?? items[0] ?? null);
  const trayRuns = useMemo(
    () => tray.map((runId) => byId.get(runId)).filter((run): run is RunRowData => Boolean(run)),
    [tray, byId],
  );
  const trayItems: TrayItem[] = useMemo(
    () => trayRuns.map((run) => ({ runId: run.run_id, model: run.model, runName: run.run_name })),
    [trayRuns],
  );

  /**
   * Догрузка метрик прогона (value/CI/status) — один запрос на прогон.
   *
   * Кеш — `loadedRaw`, а не состояние: эффекты ниже зависят от объектов
   * строк, которые пересоздаются при каждом обновлении списка, и без кеша
   * один и тот же прогон запрашивался бы заново.
   */
  const loadRawRun = useCallback((run: RunRowData) => {
    if (loadedRaw.current.has(run.run_id) || inFlightRaw.current.has(run.run_id)) {
      return;
    }
    inFlightRaw.current.add(run.run_id);
    fetchRawRun(run)
      .then((raw) => {
        loadedRaw.current.add(run.run_id);
        setRawRuns((current) => ({ ...current, [run.run_id]: raw }));
      })
      .catch(() => {
        setRawFailed((current) => (current.includes(run.run_id) ? current : [...current, run.run_id]));
      })
      .finally(() => {
        inFlightRaw.current.delete(run.run_id);
      });
  }, []);

  // Метрики для листа сравнения: `GET /runs` их не отдаёт (§3.2, T5).
  useEffect(() => {
    if (baseRun) {
      loadRawRun(baseRun);
    }
    if (otherRun) {
      loadRawRun(otherRun);
    }
  }, [baseRun, otherRun, loadRawRun]);

  const matrixItems = useMemo(() => items.slice(0, MATRIX_ROW_LIMIT), [items]);
  const activeView = filters.dataset === ANY_VALUE ? 'list' : view;

  // Матрица: колонки — пересечение фактических метрик датасета (§3.11).
  useEffect(() => {
    if (activeView !== 'matrix') {
      return;
    }
    matrixItems.forEach((run) => loadRawRun(run));
  }, [activeView, matrixItems, loadRawRun]);

  const matrixRuns: MatrixRun[] = useMemo(
    () =>
      matrixItems
        .filter((run) => !rawFailed.includes(run.run_id))
        .map((run) => ({
          runId: run.run_id,
          runName: run.run_name,
          model: run.model,
          metrics: rawRuns[run.run_id]?.metrics ?? null,
        })),
    [matrixItems, rawRuns, rawFailed],
  );

  const toggleTray = useCallback((run: RunRowData) => {
    setTray((current) => {
      if (current.includes(run.run_id)) {
        return current.filter((runId) => runId !== run.run_id);
      }
      const next = [...current, run.run_id];
      // Лоток — до трёх прогонов, самый старый вытесняется (§3.7).
      return next.length > 3 ? next.slice(next.length - 3) : next;
    });
  }, []);

  const openRun = useCallback((run: RunRowData) => {
    setSelectedRunId(run.run_id);
  }, []);

  const loadMore = useCallback(() => {
    if (!page?.next_cursor || loadingMore) {
      return;
    }
    setLoadingMore(true);
    fetchRuns({ ...filters, cursor: page.next_cursor })
      .then((data) => {
        setItems((current) => [...current, ...data.items]);
        setPage(data);
      })
      .catch((loadError: unknown) => setError(toLoadError(loadError)))
      .finally(() => setLoadingMore(false));
  }, [filters, loadingMore, page]);

  const copyLink = useCallback(async () => {
    const url = typeof window === 'undefined' ? '' : window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Ссылка скопирована');
    } catch {
      setNotice('Не удалось скопировать ссылку');
    }
  }, []);

  const clearTray = useCallback(() => {
    setTray([]);
    setCompareIds(null, null);
  }, [setCompareIds]);

  const compareTray = useCallback(() => {
    if (tray.length >= 2) {
      setCompareIds(tray[0], tray[1]);
    }
  }, [setCompareIds, tray]);

  /** Клик по строке матрицы: прогон становится базой, `b` не перетирается. */
  const selectBase = useCallback(
    (runId: string) => {
      setSelectedRunId(runId);
      setCompareIds(runId, otherId && otherId !== runId ? otherId : null);
    },
    [otherId, setCompareIds],
  );

  const toggleTrayById = useCallback(
    (runId: string) => {
      const run = byId.get(runId);
      if (run) {
        toggleTray(run);
      }
    },
    [byId, toggleTray],
  );

  /** Переименование в инспекторе: строка списка обновляется на месте. */
  const handleRenamed = useCallback((runId: string, runName: string) => {
    setItems((current) => current.map((run) => (run.run_id === runId ? { ...run, run_name: runName } : run)));
    setExtraRuns((current) => {
      const existing = current[runId];
      return existing ? { ...current, [runId]: { ...existing, run_name: runName } } : current;
    });
  }, []);

  /** Действия инспектора, которым нужен планировщик (судейство, группы, прогресс). */
  const openPlanner = useCallback(() => {
    window.location.hash = '#/zala/jobs';
  }, []);

  /** Планировщик с предзаполненным датасетом (E5 «Выровнять», E7 «Дозапустить»). */
  const openPlannerForDataset = useCallback((dataset: string) => {
    window.location.hash = `#/zala/jobs?dataset=${encodeURIComponent(dataset)}`;
  }, []);

  /** Повтор после неудачной догрузки метрик сравнения. */
  const retryRawRuns = useCallback(() => {
    setRawFailed([]);
    [baseRun, otherRun].forEach((run) => {
      if (run) {
        loadedRaw.current.delete(run.run_id);
        loadRawRun(run);
      }
    });
  }, [baseRun, otherRun, loadRawRun]);

  const compareA = baseRun ? (rawRuns[baseRun.run_id] ?? null) : null;
  const compareB = otherRun ? (rawRuns[otherRun.run_id] ?? null) : null;
  const compareFailed = Boolean(
    (baseRun && rawFailed.includes(baseRun.run_id)) || (otherRun && rawFailed.includes(otherRun.run_id)),
  );

  const total = page?.total ?? 0;
  const hasMore = Boolean(page?.next_cursor);
  const noMatch = !loading && !error && items.length === 0 && hasActiveFilters(filters);
  const empty = !loading && !error && items.length === 0 && !hasActiveFilters(filters);

  return (
    <div
      css={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        overflow: 'hidden',
        backgroundColor: theme.colors.backgroundPrimary,
      }}
    >
      {/* Шапка: заголовок, подзаголовок, статус-теги и действия (§3.4). */}
      <header
        css={{
          flex: '0 0 auto',
          padding: `${theme.spacing.md}px ${theme.spacing.lg}px ${theme.spacing.sm}px`,
          borderBottom: `1px solid ${theme.colors.border}`,
        }}
      >
        <div css={{ display: 'flex', alignItems: 'flex-start', gap: theme.spacing.md }}>
          <div css={{ flex: '1 1 auto', minWidth: 0 }}>
            <Typography.Title level={2} css={{ marginBottom: theme.spacing.xs }}>
              Прогоны
            </Typography.Title>
            <Typography.Paragraph color="secondary" css={{ marginBottom: 0 }}>
              Список прогонов, детали и сравнение по штампу N-X
            </Typography.Paragraph>
          </div>
          <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
            <Tag componentId="zala.runs.total" color="indigo">
              {/* E11: до первого ответа числа нет — «—», а не ложный ноль. */}
              Прогонов: {page ? `${total}${page.total_is_lower_bound ? '+' : ''}` : '—'}
            </Tag>
            {loading && <Spinner size="small" />}
            <Button
              componentId="zala.runs.refresh"
              onClick={() => setReloadToken((value) => value + 1)}
              disabled={loading}
            >
              Обновить
            </Button>
            <Button componentId="zala.runs.copy_link" onClick={copyLink}>
              Ссылка
            </Button>
          </div>
        </div>

        {/* Тулбар фильтров: состояние — только в URL (§3.3). */}
        <div
          css={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: theme.spacing.sm,
            flexWrap: 'wrap',
            marginTop: theme.spacing.sm,
          }}
        >
          <div>
            <Typography.Text color="secondary" size="sm" css={{ display: 'block' }}>
              Эксперимент
            </Typography.Text>
            <SimpleSelect
              id="zala-runs-experiment"
              componentId="zala.runs.toolbar.experiment"
              value={filters.experiment}
              onChange={({ target }) => updateFilters({ experiment: target.value })}
            >
              <SimpleSelectOption value={EXPERIMENT_ALL}>все</SimpleSelectOption>
              {withCurrent(experiments, filters.experiment, EXPERIMENT_ALL).map((name) => (
                <SimpleSelectOption key={name} value={name}>
                  {name}
                </SimpleSelectOption>
              ))}
            </SimpleSelect>
          </div>
          <div css={{ flex: '1 1 220px', minWidth: 160 }}>
            <Input
              componentId="zala.runs.toolbar.search"
              value={filters.q}
              onChange={(event) => updateFilters({ q: event.target.value })}
              placeholder="Поиск по имени прогона"
              aria-label="Поиск по имени прогона"
            />
          </div>
          <div>
            <Typography.Text color="secondary" size="sm" css={{ display: 'block' }}>
              Датасет
            </Typography.Text>
            <SimpleSelect
              id="zala-runs-dataset"
              componentId="zala.runs.toolbar.dataset"
              value={filters.dataset}
              onChange={({ target }) => updateFilters({ dataset: target.value })}
            >
              <SimpleSelectOption value={ANY_VALUE}>все</SimpleSelectOption>
              {facetOptions(page?.facets.datasets, filters.dataset).map((name) => (
                <SimpleSelectOption key={name} value={name}>
                  {name}
                </SimpleSelectOption>
              ))}
            </SimpleSelect>
          </div>
          <div>
            <Typography.Text color="secondary" size="sm" css={{ display: 'block' }}>
              Модель
            </Typography.Text>
            <SimpleSelect
              id="zala-runs-model"
              componentId="zala.runs.toolbar.model"
              value={filters.model}
              onChange={({ target }) => updateFilters({ model: target.value })}
            >
              <SimpleSelectOption value={ANY_VALUE}>все</SimpleSelectOption>
              {facetOptions(page?.facets.models, filters.model).map((name) => (
                <SimpleSelectOption key={name} value={name}>
                  {name}
                </SimpleSelectOption>
              ))}
            </SimpleSelect>
          </div>
          <div>
            <Typography.Text color="secondary" size="sm" css={{ display: 'block' }}>
              Статус
            </Typography.Text>
            <SimpleSelect
              id="zala-runs-status"
              componentId="zala.runs.toolbar.status"
              value={filters.status}
              onChange={({ target }) => updateFilters({ status: target.value })}
            >
              <SimpleSelectOption value={ANY_VALUE}>все</SimpleSelectOption>
              {facetOptions(page?.facets.statuses, filters.status).map((name) => (
                <SimpleSelectOption key={name} value={name}>
                  {name}
                </SimpleSelectOption>
              ))}
            </SimpleSelect>
          </div>
          <div>
            <Typography.Text color="secondary" size="sm" css={{ display: 'block' }}>
              Период
            </Typography.Text>
            <SimpleSelect
              id="zala-runs-days"
              componentId="zala.runs.toolbar.days"
              value={filters.days}
              onChange={({ target }) => updateFilters({ days: target.value as RunsDays })}
            >
              {DAYS_OPTIONS.map((option) => (
                <SimpleSelectOption key={option.value} value={option.value}>
                  {option.label}
                </SimpleSelectOption>
              ))}
            </SimpleSelect>
          </div>
          <div>
            <Typography.Text color="secondary" size="sm" css={{ display: 'block' }}>
              На странице
            </Typography.Text>
            <SimpleSelect
              id="zala-runs-limit"
              componentId="zala.runs.toolbar.limit"
              value={String(filters.limit)}
              onChange={({ target }) => updateFilters({ limit: Number(target.value) as RunsLimit })}
            >
              {RUNS_PAGE_LIMITS.map((limit) => (
                <SimpleSelectOption key={limit} value={String(limit)}>
                  {limit}
                </SimpleSelectOption>
              ))}
            </SimpleSelect>
          </div>
          {hasActiveFilters(filters) && (
            <Button componentId="zala.runs.toolbar.reset" onClick={resetFilters}>
              Сбросить фильтры
            </Button>
          )}
        </div>

        {notice && (
          <Alert
            componentId="zala.runs.notice"
            type="success"
            message={notice}
            closable
            onClose={() => setNotice(null)}
            css={{ marginTop: theme.spacing.sm }}
          />
        )}
      </header>

      {missingInCompare.length > 0 && (
        <Alert
          componentId="zala.runs.missing_run"
          type="warning"
          message="Прогон не найден"
          description={`В сравнении указан прогон, которого нет в MLflow: ${missingInCompare.join(', ')}`}
          actions={[
            { componentId: 'zala.runs.missing_run.clear', children: 'Убрать из сравнения', onClick: clearTray },
          ]}
          css={{ margin: `0 ${theme.spacing.lg}px` }}
        />
      )}

      {/* Два пояса: flex без wrap (§3.4). */}
      <div
        css={{
          display: 'flex',
          alignItems: 'stretch',
          gap: theme.spacing.lg,
          flex: '1 1 auto',
          minHeight: 0,
          padding: `0 ${theme.spacing.lg}px ${theme.spacing.md}px`,
        }}
      >
        <div
          data-component-id="zala.runs.belt.list"
          css={{
            flex: narrow ? '1 1 0' : `0 0 ${LIST_BELT_WIDTH}px`,
            minWidth: 0,
            height: BELT_HEIGHT,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            display: 'flex',
            flexDirection: 'column',
            borderRight: narrow ? 'none' : `1px solid ${theme.colors.border}`,
          }}
        >
          {/* Переключатель вида — только на одном датасете (§3.11). */}
          {filters.dataset !== ANY_VALUE && (
            <div
              data-component-id="zala.runs.view_switch"
              css={{
                display: 'flex',
                alignItems: 'center',
                gap: theme.spacing.xs,
                padding: `${theme.spacing.xs}px 0`,
                borderBottom: `1px solid ${theme.colors.border}`,
              }}
            >
              <Button
                componentId="zala.runs.view_switch.list"
                size="small"
                type={activeView === 'list' ? 'primary' : 'tertiary'}
                onClick={() => setView('list')}
              >
                Список
              </Button>
              <Button
                componentId="zala.runs.view_switch.matrix"
                size="small"
                type={activeView === 'matrix' ? 'primary' : 'tertiary'}
                onClick={() => setView('matrix')}
              >
                Матрица
              </Button>
              {activeView === 'matrix' && items.length > MATRIX_ROW_LIMIT && (
                <Typography.Text color="secondary" size="sm">
                  {`первые ${MATRIX_ROW_LIMIT}`}
                </Typography.Text>
              )}
            </div>
          )}

          <div css={{ flex: '1 1 auto' }}>
            {error ? (
              <RunsUnavailableState
                message={error.message}
                lastLoadedAt={lastLoadedAt}
                onRetry={() => setReloadToken((value) => value + 1)}
              />
            ) : empty ? (
              <RunsEmptyState onOpenPlanner={() => (window.location.hash = '#/zala/jobs')} />
            ) : noMatch ? (
              <RunsNoMatchState hint={noMatchHint(filters, page?.facets ?? null)} onReset={resetFilters} />
            ) : activeView === 'matrix' ? (
              <RunsMatrix
                runs={matrixRuns}
                baseId={baseId}
                trayIds={tray}
                onSelectBase={selectBase}
                onToggleTray={toggleTrayById}
              />
            ) : (
              <RunList
                runs={items}
                total={total}
                totalIsLowerBound={Boolean(page?.total_is_lower_bound)}
                loading={loading}
                loadingMore={loadingMore}
                hasMore={hasMore}
                base={baseRun}
                trayIds={tray}
                outOfFilterIds={outOfFilterIds}
                narrow={narrow}
                onOpen={openRun}
                onOpenDetails={openRun}
                onToggleTray={toggleTray}
                onLoadMore={loadMore}
                onCancelLoad={() => setReloadToken((value) => value + 1)}
              />
            )}
          </div>
          <CompareTray
            runs={trayItems}
            onCompare={compareTray}
            onClear={clearTray}
            onRemove={(runId) => setTray((current) => current.filter((id) => id !== runId))}
          />
        </div>

        {!narrow && (
          <div
            data-component-id="zala.runs.belt.inspector"
            css={{
              flex: '1 1 0',
              minWidth: 0,
              height: BELT_HEIGHT,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              position: 'relative',
            }}
          >
            {compareOpen ? (
              compareA && compareB ? (
                <CompareSheet
                  a={compareA}
                  b={compareB}
                  onClose={() => setCompareIds(null, null)}
                  onCopyLink={copyLink}
                  linkCopied={notice === 'Ссылка скопирована'}
                  onShowSamples={(side) => {
                    const target = side === 'a' ? baseRun : otherRun;
                    if (target) {
                      setSelectedRunId(target.run_id);
                    }
                    setCompareIds(null, null);
                  }}
                  onAlignConditions={() => {
                    const dataset = baseRun?.dataset ?? '';
                    window.location.hash = `#/zala/jobs?dataset=${encodeURIComponent(dataset)}`;
                  }}
                />
              ) : (
                <CompareLoading failed={compareFailed} onRetry={retryRawRuns} />
              )
            ) : selectedRun ? (
              <RunInspector
                run={selectedRun}
                apiToken={apiToken}
                onCompare={toggleTrayById}
                onOpenProgress={openPlanner}
                onOpenGroup={openPlanner}
                onRestartSamples={(runId) => openPlannerForDataset(byId.get(runId)?.dataset ?? selectedRun.dataset)}
                onRenamed={handleRenamed}
              />
            ) : (
              <InspectorEmpty />
            )}
          </div>
        )}
      </div>

      {narrow && (
        <NarrowInspectorOverlay open={selectedRunId !== null} onClose={() => setSelectedRunId(null)}>
          {selectedRun ? (
            <RunInspector
              run={selectedRun}
              apiToken={apiToken}
              onCompare={toggleTrayById}
              onOpenProgress={openPlanner}
              onOpenGroup={openPlanner}
              onRestartSamples={(runId) => openPlannerForDataset(byId.get(runId)?.dataset ?? selectedRun.dataset)}
              onRenamed={handleRenamed}
            />
          ) : (
            <InspectorEmpty />
          )}
        </NarrowInspectorOverlay>
      )}
    </div>
  );
};

export default RunsPage;
