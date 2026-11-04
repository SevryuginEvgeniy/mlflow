/**
 * ZALABench — страница прогонов `/#/zala` (фаза 10, T3).
 *
 * Два пояса (§3.4): список фиксированной ширины со своей прокруткой и
 * инспектор, который занимает остаток и никогда не уезжает под список.
 * Контейнер — `display:flex` без `flex-wrap`: именно `flex-wrap: wrap`
 * старой страницы (`ZalaPage.tsx:1482`) и был причиной переноса инспектора.
 *
 * Состояние фильтров живёт только в URL (§3.3): локального `useState` для
 * них нет, `limit` меняет размер страницы и не сбрасывает `a`/`b`.
 *
 * Инспектор (T4) и лист сравнения (T5) здесь — заглушки-контейнеры: T3
 * даёт им место в раскладке, наполняют их отдельные тикеты.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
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

import { useSearchParams } from '../../common/utils/RoutingUtils';
import { ZalaApiError } from '../jobsApi';
import type { FacetItem, RunRowData, RunsDays, RunsFilters, RunsLimit, RunsPageData } from './runsApi';
import {
  ANY_VALUE,
  DEFAULT_FILTERS,
  RUNS_PAGE_LIMITS,
  applyFilters,
  fetchRun,
  fetchRuns,
  filtersFromParams,
  hasActiveFilters,
  isAbortError,
} from './runsApi';
import { RunList } from './RunList';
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

/** Варианты селекта: фасет + текущее значение, даже если оно выпало из фасета. */
const facetOptions = (items: FacetItem[] | undefined, current: string): string[] => {
  const names = (items ?? []).map((item) => item.name);
  if (current !== ANY_VALUE && !names.includes(current)) {
    names.unshift(current);
  }
  return names;
};

/** Заглушка пояса инспектора: место под T4. */
const InspectorPlaceholder = ({ run }: { run: RunRowData | null }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div
      data-component-id="zala.runs.inspector"
      css={{
        height: '100%',
        padding: theme.spacing.lg,
        backgroundColor: theme.colors.backgroundSecondary,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: 4,
      }}
    >
      <Typography.Title level={4} css={{ marginBottom: theme.spacing.xs }}>
        Инспектор
      </Typography.Title>
      {run ? (
        <>
          <Typography.Text css={{ display: 'block', fontWeight: 600 }}>{run.run_name}</Typography.Text>
          <Typography.Text color="secondary" css={{ display: 'block' }}>
            {run.model} · {run.dataset} · {run.status}
          </Typography.Text>
        </>
      ) : (
        <Typography.Text color="secondary">Выберите прогон в списке — детали появятся здесь.</Typography.Text>
      )}
      <Typography.Paragraph color="secondary" css={{ marginTop: theme.spacing.md }}>
        T4 наполняет этот пояс: шапка прогона, вердикт-полоса, вкладки и секции по фактическим метрикам (§3.6).
      </Typography.Paragraph>
    </div>
  );
};

/** Заглушка листа сравнения: место под T5, ширина пояса инспектора (§3.7). */
const CompareSheetPlaceholder = ({
  base,
  other,
  onClose,
}: {
  base: RunRowData;
  other: RunRowData;
  onClose: () => void;
}) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div
      data-component-id="zala.runs.compare_sheet"
      css={{
        position: 'absolute',
        inset: 0,
        overflowY: 'auto',
        padding: theme.spacing.lg,
        backgroundColor: theme.colors.backgroundPrimary,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: 4,
      }}
    >
      <div css={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing.sm }}>
        <Typography.Title level={4} css={{ marginBottom: 0 }}>
          Сравнение прогонов
        </Typography.Title>
        <Button componentId="zala.runs.compare_sheet.close" size="small" onClick={onClose}>
          Закрыть
        </Button>
      </div>
      <Typography.Paragraph color="secondary" css={{ marginTop: theme.spacing.sm }}>
        {base.run_name} → {other.run_name}
      </Typography.Paragraph>
      <Typography.Paragraph color="secondary">
        T5 наполняет лист: вердикт-заголовок, панель условий, таблица метрик с дельтой и значимостью (§3.7–§3.8).
      </Typography.Paragraph>
    </div>
  );
};

/** Заглушка лотка сравнения: место под T5, `sticky` внизу пояса списка (§3.7). */
const TrayPlaceholder = ({
  runs,
  onCompare,
  onClear,
  onRemove,
}: {
  runs: RunRowData[];
  onCompare: () => void;
  onClear: () => void;
  onRemove: (runId: string) => void;
}) => {
  const { theme } = useDesignSystemTheme();
  const labels = ['A', 'B', 'C'];
  return (
    <div
      data-component-id="zala.runs.tray"
      css={{
        position: 'sticky',
        bottom: 0,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: theme.spacing.xs,
        padding: theme.spacing.sm,
        borderTop: `1px solid ${theme.colors.border}`,
        backgroundColor: theme.colors.backgroundSecondary,
      }}
    >
      {runs.length === 0 ? (
        <Typography.Text color="secondary" size="sm">
          Отметьте два прогона, чтобы сравнить
        </Typography.Text>
      ) : (
        <>
          {runs.map((run, index) => (
            <Tag
              key={run.run_id}
              componentId="zala.runs.tray.chip"
              color="indigo"
              closable
              onClose={() => onRemove(run.run_id)}
            >
              {labels[index] ?? index + 1} · {run.model} {run.run_id.slice(0, 8)}
            </Tag>
          ))}
          <Button
            componentId="zala.runs.tray.compare"
            size="small"
            type="primary"
            disabled={runs.length < 2}
            onClick={onCompare}
          >
            Сравнить
          </Button>
          <Button componentId="zala.runs.tray.clear" size="small" onClick={onClear}>
            Очистить
          </Button>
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
              Прогонов: {total}
              {page?.total_is_lower_bound ? '+' : ''}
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
          <TrayPlaceholder
            runs={trayRuns}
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
            {compareOpen && baseRun && otherRun ? (
              <CompareSheetPlaceholder base={baseRun} other={otherRun} onClose={() => setCompareIds(null, null)} />
            ) : (
              <InspectorPlaceholder run={selectedRun} />
            )}
          </div>
        )}
      </div>

      {narrow && (
        <NarrowInspectorOverlay open={selectedRunId !== null} onClose={() => setSelectedRunId(null)}>
          <InspectorPlaceholder run={selectedRun} />
        </NarrowInspectorOverlay>
      )}
    </div>
  );
};

export default RunsPage;
