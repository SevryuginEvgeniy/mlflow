/**
 * ZALABench — лоток сравнения (§3.7, E12–E13, T5).
 *
 * Липнет к низу пояса списка (`position: sticky; bottom: 0`). Держит до трёх
 * прогонов, подписывает их чипами `A · <модель> <id>`, «Сравнить» активна с
 * двух прогонов, «Очистить» сбрасывает лоток и `a`/`b` в URL.
 *
 * Политика переполнения (четвёртый вытесняет самый старый, E13) живёт в
 * `compare.ts::addToTray` — компонент только показывает то, что ему дали.
 * Тип элемента структурный: `RunRowData` из `runsApi.ts` подходит как есть,
 * `CompareRun` — тоже.
 */

import { Button, Tag, Typography, useDesignSystemTheme } from '@databricks/design-system';

import { MAX_TRAY_RUNS, trayLabel } from './compare';

/** Минимум, который нужен лотку от прогона. */
export interface TrayItem {
  runId: string;
  model: string;
  runName?: string;
}

export interface CompareTrayProps {
  runs: TrayItem[];
  onRemove: (runId: string) => void;
  onCompare: () => void;
  onClear: () => void;
  /** Сколько прогонов помещается; по умолчанию 3 (§3.7). */
  maxRuns?: number;
}

/** Подпись чипа: `A · GLM 2GfJXnjN`. */
export const trayChipLabel = (run: TrayItem, index: number): string =>
  `${trayLabel(index)} · ${run.model} ${run.runId.slice(0, 8)}`;

/** Лоток сравнения: чипы A/B/C, «Сравнить», «Очистить». */
export const CompareTray = ({ runs, onRemove, onCompare, onClear, maxRuns = MAX_TRAY_RUNS }: CompareTrayProps) => {
  const { theme } = useDesignSystemTheme();
  const visible = runs.slice(0, maxRuns);
  const canCompare = visible.length >= 2;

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
      {visible.length === 0 ? (
        <Typography.Text color="secondary" size="sm">
          Отметьте два прогона, чтобы сравнить
        </Typography.Text>
      ) : (
        <>
          {visible.map((run, index) => (
            <Tag
              key={run.runId}
              componentId="zala.runs.tray.chip"
              color="indigo"
              closable
              onClose={() => onRemove(run.runId)}
              title={run.runName ?? run.runId}
            >
              {trayChipLabel(run, index)}
            </Tag>
          ))}
          {!canCompare && (
            <Typography.Text color="secondary" size="sm">
              Отметьте второй прогон, чтобы сравнить
            </Typography.Text>
          )}
          <Button
            componentId="zala.runs.tray.compare"
            size="small"
            type="primary"
            disabled={!canCompare}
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

export default CompareTray;
