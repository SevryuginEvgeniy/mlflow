/**
 * ZALABench — пояс списка прогонов (§3.9).
 *
 * Группировка: датасет → штамп N-X. Заголовок кластера зелёный, если все
 * прогоны датасета делят один штамп («условия совпадают»), и жёлтый со
 * списком разошедшихся полей, если штампов несколько (такой кластер свёрнут
 * по умолчанию). Кластер «Без метрик» — последний и тоже свёрнут.
 */

import { useMemo, useState } from 'react';
import { Button, Spinner, Typography, useDesignSystemTheme } from '@databricks/design-system';

import type { NXStamp, RunRowData } from './runsApi';
import { RunRow, STAMP_FIELDS, stampDiffFields } from './RunRow';
import { RunsLoadingState, Section } from './states';

/** Подпись штампа: короткий детерминированный хеш сигнатуры. */
const hashSignature = (signature: string): string => {
  let hash = 5381;
  for (let index = 0; index < signature.length; index += 1) {
    hash = ((hash << 5) + hash + signature.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
};

/** Сигнатура штампа по всем полям §3.2. */
export const stampSignature = (stamp: NXStamp): string => STAMP_FIELDS.map((field) => stamp[field.key] ?? '').join('|');

/** Кластер списка: один датасет + один штамп. */
export interface RunCluster {
  key: string;
  dataset: string;
  stampKey: string;
  stampLabel: string;
  /** Разошедшиеся с эталоном поля; пусто — условия совпадают. */
  diffFields: string[];
  runs: RunRowData[];
  hasMetrics: boolean;
}

const byMetricDesc = (left: RunRowData, right: RunRowData): number =>
  (right.key_metric ?? Number.NEGATIVE_INFINITY) - (left.key_metric ?? Number.NEGATIVE_INFINITY);

/**
 * Строит кластеры §3.9.
 *
 * Порядок датасетов и штампов — по первому появлению в выборке (она уже
 * отсортирована `start_time DESC`). Внутри кластера — по ключевой метрике.
 * Прогоны без метрик собраны в один последний кластер.
 */
export const buildClusters = (runs: RunRowData[]): RunCluster[] => {
  const byDataset = new Map<string, RunRowData[]>();
  runs.forEach((run) => {
    const list = byDataset.get(run.dataset) ?? [];
    list.push(run);
    byDataset.set(run.dataset, list);
  });

  const clusters: RunCluster[] = [];
  byDataset.forEach((datasetRuns, dataset) => {
    const groups = new Map<string, RunRowData[]>();
    datasetRuns
      .filter((run) => run.key_metric !== null)
      .forEach((run) => {
        const signature = stampSignature(run.stamp);
        const list = groups.get(signature) ?? [];
        list.push(run);
        groups.set(signature, list);
      });

    const signatures = Array.from(groups.keys());
    const reference = signatures.length > 0 ? groups.get(signatures[0])?.[0]?.stamp : undefined;
    groups.forEach((groupRuns, signature) => {
      const diffFields = signatures.length > 1 && reference ? stampDiffFields(reference, groupRuns[0].stamp) : [];
      clusters.push({
        key: `${dataset}::${signature}`,
        dataset,
        stampKey: signature,
        stampLabel: hashSignature(signature).slice(0, 6),
        diffFields,
        runs: [...groupRuns].sort(byMetricDesc),
        hasMetrics: true,
      });
    });
  });

  const withoutMetrics = runs.filter((run) => run.key_metric === null);
  if (withoutMetrics.length > 0) {
    clusters.push({
      key: '__no_metrics__',
      dataset: '',
      stampKey: '',
      stampLabel: '',
      diffFields: [],
      runs: withoutMetrics,
      hasMetrics: false,
    });
  }
  return clusters;
};

/** Пропсы пояса списка. */
export interface RunListProps {
  runs: RunRowData[];
  total: number;
  totalIsLowerBound: boolean;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  base: RunRowData | null;
  trayIds: string[];
  outOfFilterIds: string[];
  narrow: boolean;
  onOpen: (run: RunRowData) => void;
  onOpenDetails: (run: RunRowData) => void;
  onToggleTray: (run: RunRowData) => void;
  onLoadMore: () => void;
  onCancelLoad: () => void;
}

export const RunList = ({
  runs,
  total,
  totalIsLowerBound,
  loading,
  loadingMore,
  hasMore,
  base,
  trayIds,
  outOfFilterIds,
  narrow,
  onOpen,
  onOpenDetails,
  onToggleTray,
  onLoadMore,
  onCancelLoad,
}: RunListProps): JSX.Element | null => {
  const { theme } = useDesignSystemTheme();
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const clusters = useMemo(() => buildClusters(runs), [runs]);
  const trayNonEmpty = trayIds.length > 0;

  if (loading && runs.length === 0) {
    return <RunsLoadingState onCancel={onCancelLoad} />;
  }
  if (runs.length === 0) {
    return null;
  }

  const datasets = new Map<string, RunCluster[]>();
  clusters.forEach((cluster) => {
    if (!cluster.hasMetrics) {
      return;
    }
    const list = datasets.get(cluster.dataset) ?? [];
    list.push(cluster);
    datasets.set(cluster.dataset, list);
  });
  const noMetrics = clusters.find((cluster) => !cluster.hasMetrics);

  const isCollapsed = (cluster: RunCluster): boolean =>
    overrides[cluster.key] ?? (cluster.diffFields.length > 0 || !cluster.hasMetrics);

  const toggle = (cluster: RunCluster) => {
    setOverrides((current) => ({ ...current, [cluster.key]: !isCollapsed(cluster) }));
  };

  const renderCluster = (cluster: RunCluster) => {
    const collapsed = isCollapsed(cluster);
    const title = cluster.hasMetrics
      ? `Штамп ${cluster.stampLabel} · ${cluster.runs.length} прогонов`
      : `Без метрик · ${cluster.runs.length} прогонов`;
    const condition = cluster.hasMetrics
      ? cluster.diffFields.length > 0
        ? `· ${cluster.diffFields.join(', ')} ≠`
        : '· условия совпадают'
      : '';
    return (
      <div key={cluster.key} data-component-id="zala.runs.cluster">
        <button
          type="button"
          aria-expanded={!collapsed}
          data-component-id="zala.runs.cluster.header"
          onClick={() => toggle(cluster)}
          css={{
            display: 'flex',
            alignItems: 'center',
            gap: theme.spacing.xs,
            width: '100%',
            padding: `${theme.spacing.xs}px ${theme.spacing.sm}px`,
            border: 'none',
            borderBottom: `1px solid ${theme.colors.border}`,
            background: 'none',
            cursor: 'pointer',
            textAlign: 'left',
            fontSize: 11,
            color:
              cluster.hasMetrics && cluster.diffFields.length === 0
                ? theme.colors.textValidationSuccess
                : theme.colors.textValidationWarning,
          }}
        >
          <span>{collapsed ? '▸' : '▾'}</span>
          <span>{title}</span>
          {condition && <span>{condition}</span>}
        </button>
        {!collapsed && (
          <div role="rowgroup">
            {cluster.runs.map((run) => (
              <RunRow
                key={run.run_id}
                run={run}
                base={base}
                isInTray={trayIds.includes(run.run_id)}
                trayNonEmpty={trayNonEmpty}
                isOutOfFilter={outOfFilterIds.includes(run.run_id)}
                narrow={narrow}
                onOpen={onOpen}
                onOpenDetails={onOpenDetails}
                onToggleTray={onToggleTray}
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div data-component-id="zala.runs.list">
      {Array.from(datasets.entries()).map(([dataset, datasetClusters]) => (
        <Section
          key={dataset}
          title={dataset}
          count={datasetClusters.reduce((sum, cluster) => sum + cluster.runs.length, 0)}
        >
          {datasetClusters.map(renderCluster)}
        </Section>
      ))}

      {noMetrics && (
        <Section title="Без метрик" count={noMetrics.runs.length}>
          {renderCluster(noMetrics)}
        </Section>
      )}

      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: theme.spacing.sm,
          padding: theme.spacing.sm,
        }}
      >
        <Typography.Text color="secondary" size="sm">
          Показано {runs.length} из {total}
          {totalIsLowerBound ? ' (более 1000)' : ''}
        </Typography.Text>
        {loadingMore ? (
          <Spinner size="small" />
        ) : (
          hasMore && (
            <Button componentId="zala.runs.list.more" size="small" onClick={onLoadMore} disabled={loading}>
              Показать ещё
            </Button>
          )
        )}
      </div>
    </div>
  );
};
