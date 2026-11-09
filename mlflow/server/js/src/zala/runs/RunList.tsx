/**
 * ZALABench — пояс списка прогонов (§3.9).
 *
 * Список — одна плоская лента: ни секций по датасетам, ни кластеров по
 * штампу, ни отдельного блока «Без метрик», ничего не свёрнуто. Порядок —
 * ровно `items` от `GET /runs` (`start_time DESC`). Датасет и расхождение
 * штампа остаются в самой строке (`RunRow`).
 */

import { Button, Spinner, Typography, useDesignSystemTheme } from '@databricks/design-system';

import type { RunRowData } from './runsApi';
import { RunRow } from './RunRow';
import { RunsLoadingState } from './states';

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
  const trayNonEmpty = trayIds.length > 0;

  if (loading && runs.length === 0) {
    return <RunsLoadingState onCancel={onCancelLoad} />;
  }
  if (runs.length === 0) {
    return null;
  }

  return (
    <div data-component-id="zala.runs.list">
      <div role="rowgroup">
        {runs.map((run) => (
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
