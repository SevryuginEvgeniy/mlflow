/**
 * T6 (#37) — таблица рейтинга (спека §3.5, §3.9, §3.11).
 *
 * Строка — кандидат: место, подпись с суффиксом конфигурации, сила BT,
 * полоса CI, две абсолютные метрики с `n` и приглушением при `n<5`,
 * число прогонов. Топ-5 выделен фоном. Раскрытие строки показывает
 * конфигурацию и прогоны расчёта.
 *
 * Кастомная вёрстка — только полосы (CI и рейтинга) через `css` с токенами
 * темы; всё остальное — компоненты DuBois.
 */
import { Fragment } from 'react';
import {
  Button,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { ABSOLUTE_LABELS, ABSOLUTE_METRICS, formatNumber, type AbsoluteCell, type AbsoluteMetric } from './leaderboardApi';

/** Один прогон кандидата в раскрытии строки. */
export interface RatingRunRef {
  runId: string;
  experimentId?: string;
}

/** Строка таблицы рейтинга. */
export interface RatingTableRow {
  candidateId: string;
  label: string;
  records: number;
  ids: string[];
  rank: number;
  rating: number;
  ciLower?: number;
  ciUpper?: number;
  absolute?: Record<AbsoluteMetric, AbsoluteCell>;
  runs: RatingRunRef[];
  config: Record<string, unknown>;
  model: string;
  dataset: string;
  /** Кандидата из рана нет в реестре (E4). */
  missing?: boolean;
  /** Δ самопредпочтения кандидата (§3.11). */
  selfPreference?: number;
}

export interface RatingTableProps {
  rows: RatingTableRow[];
  expandedId: string | null;
  onToggle: (candidateId: string) => void;
  /** Судья сменился — плашки на строках относительных метрик (§3.8). */
  comparable: boolean;
  /** Дата расчёта для раскрытия (справка, §3.8). */
  calculatedAt: string;
  /** Колонка Δ: скрыта, когда Δ ноль у всех (§3.11). */
  showSelfPreference: boolean;
}

const COLUMNS = {
  rank: 0.4,
  candidate: 2.6,
  rating: 0.9,
  ci: 1.6,
  exact: 1,
  cost: 1.1,
  runs: 0.7,
  selfPreference: 1,
} as const;

/** Полоса CI: границы и точка значения (проценты, не пиксели). */
const CiBar = ({ low, high, value }: { low?: number; high?: number; value: number }) => {
  const { theme } = useDesignSystemTheme();
  if (low === undefined || high === undefined) {
    return <span css={{ color: theme.colors.textSecondary }}>—</span>;
  }
  const left = Math.max(0, Math.min(1, low)) * 100;
  const right = Math.max(0, Math.min(1, high)) * 100;
  const dot = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs }}>
      <span css={{ color: theme.colors.textSecondary, fontVariantNumeric: 'tabular-nums' }}>{formatNumber(low)}</span>
      <span
        css={{
          position: 'relative',
          flex: 1,
          height: theme.spacing.xs,
          borderRadius: theme.borders.borderRadiusMd,
          background: theme.colors.backgroundSecondary,
        }}
      >
        <span
          css={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${left}%`,
            right: `${100 - right}%`,
            borderRadius: theme.borders.borderRadiusMd,
            background: theme.colors.actionTertiaryBackgroundHover,
          }}
        />
        <span
          css={{
            position: 'absolute',
            top: `calc(-1 * ${theme.spacing.xs}px)`,
            bottom: `calc(-1 * ${theme.spacing.xs}px)`,
            left: `${dot}%`,
            width: theme.spacing.xs,
            background: theme.colors.textPrimary,
          }}
        />
      </span>
      <span css={{ color: theme.colors.textSecondary, fontVariantNumeric: 'tabular-nums' }}>{formatNumber(high)}</span>
    </div>
  );
};

/** Полоса рейтинга: доля от максимума в таблице. */
const RatingMeter = ({ value, max }: { value: number; max: number }) => {
  const { theme } = useDesignSystemTheme();
  const width = max > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div css={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: theme.spacing.xs }}>
      <Typography.Text bold css={{ fontVariantNumeric: 'tabular-nums' }}>
        {formatNumber(value)}
      </Typography.Text>
      <span
        css={{
          width: '100%',
          height: theme.spacing.xs,
          borderRadius: theme.borders.borderRadiusMd,
          background: theme.colors.backgroundSecondary,
        }}
      >
        <span
          css={{
            display: 'block',
            width: `${width}%`,
            height: '100%',
            borderRadius: theme.borders.borderRadiusMd,
            background: theme.colors.actionPrimaryBackgroundDefault,
          }}
        />
      </span>
    </div>
  );
};

/** Ячейка абсолютной метрики: значение, `n`, приглушение при `n<5`. */
const AbsoluteCellView = ({ cell }: { cell?: AbsoluteCell }) => {
  const { theme } = useDesignSystemTheme();
  if (!cell || cell.value === undefined) {
    return <span css={{ color: theme.colors.textSecondary }}>—</span>;
  }
  return (
    <span
      title={cell.ci ? `CI ${cell.ci}${cell.n !== undefined ? ` · n=${cell.n}` : ''}` : undefined}
      css={{ opacity: cell.insufficient ? 0.55 : 1, display: 'inline-flex', alignItems: 'center', gap: theme.spacing.xs }}
    >
      {formatNumber(cell.value)}
      {cell.n !== undefined && <Tag componentId="zala.leaderboard.absolute.n">{`n=${cell.n}`}</Tag>}
    </span>
  );
};

export const RatingTable = ({
  rows,
  expandedId,
  onToggle,
  comparable,
  calculatedAt,
  showSelfPreference,
}: RatingTableProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const maxRating = rows.reduce((max, row) => Math.max(max, row.rating), 0);

  return (
    <Table scrollable noMinHeight data-rating-table="1">
      <TableRow isHeader>
        <TableHeader componentId="zala.leaderboard.rank_header" css={{ flex: COLUMNS.rank }}>
          #
        </TableHeader>
        <TableHeader componentId="zala.leaderboard.candidate_header" css={{ flex: COLUMNS.candidate }}>
          Кандидат
        </TableHeader>
        <TableHeader componentId="zala.leaderboard.rating_header" css={{ flex: COLUMNS.rating }}>
          Рейтинг
        </TableHeader>
        <TableHeader componentId="zala.leaderboard.ci_header" css={{ flex: COLUMNS.ci }}>
          95% CI
        </TableHeader>
        <TableHeader
          componentId="zala.leaderboard.exact_match_header"
          css={{ flex: COLUMNS.exact, justifyContent: 'flex-end' }}
        >
          {ABSOLUTE_LABELS.exact_match}
        </TableHeader>
        <TableHeader
          componentId="zala.leaderboard.cost_per_solved_task_header"
          css={{ flex: COLUMNS.cost, justifyContent: 'flex-end' }}
        >
          {ABSOLUTE_LABELS.cost_per_solved_task}
        </TableHeader>
        {showSelfPreference && (
          <TableHeader
            componentId="zala.leaderboard.self_preference_header"
            css={{ flex: COLUMNS.selfPreference, justifyContent: 'flex-end' }}
          >
            Δ самопредпочтения
          </TableHeader>
        )}
        <TableHeader componentId="zala.leaderboard.runs_header" css={{ flex: COLUMNS.runs, justifyContent: 'flex-end' }}>
          Прогонов
        </TableHeader>
      </TableRow>

      {rows.map((row) => {
        const expanded = expandedId === row.candidateId;
        const top = row.rank <= 5;
        return (
          <Fragment key={row.candidateId}>
            <TableRow
              data-rating-row="1"
              css={{
                cursor: 'pointer',
                ...(top ? { background: theme.colors.backgroundSecondary } : {}),
              }}
              onClick={() => onToggle(row.candidateId)}
            >
              <TableCell css={{ flex: COLUMNS.rank }}>{row.rank}</TableCell>
              <TableCell css={{ flex: COLUMNS.candidate }}>
                <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, flexWrap: 'wrap' }}>
                  <span title={JSON.stringify(row.config, null, 2)}>{row.label}</span>
                  {row.records > 1 && (
                    <Tag componentId="zala.leaderboard.duplicates">{`${row.records} записи`}</Tag>
                  )}
                  {!comparable && (
                    <Tag componentId="zala.leaderboard.incomparable" color="lemon">
                      судья сменился
                    </Tag>
                  )}
                  {row.missing && (
                    <Tag componentId="zala.leaderboard.missing" color="coral">
                      нет в реестре
                    </Tag>
                  )}
                </div>
              </TableCell>
              <TableCell css={{ flex: COLUMNS.rating }}>
                <RatingMeter value={row.rating} max={maxRating} />
              </TableCell>
              <TableCell css={{ flex: COLUMNS.ci }}>
                <CiBar low={row.ciLower} high={row.ciUpper} value={row.rating} />
              </TableCell>
              {ABSOLUTE_METRICS.map((metric) => (
                <TableCell
                  key={metric}
                  css={{ flex: metric === 'exact_match' ? COLUMNS.exact : COLUMNS.cost, justifyContent: 'flex-end' }}
                >
                  <AbsoluteCellView cell={row.absolute?.[metric]} />
                </TableCell>
              ))}
              {showSelfPreference && (
                <TableCell css={{ flex: COLUMNS.selfPreference, justifyContent: 'flex-end' }}>
                  {formatNumber(row.selfPreference)}
                </TableCell>
              )}
              <TableCell css={{ flex: COLUMNS.runs, justifyContent: 'flex-end' }}>{row.runs.length}</TableCell>
            </TableRow>

            {expanded && (
              <TableRow>
                <TableCell css={{ flex: 1 }}>
                  <div
                    css={{
                      display: 'flex',
                      gap: theme.spacing.lg,
                      padding: theme.spacing.sm,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div css={{ flex: 1, minWidth: theme.spacing.xl * 3 }}>
                      <Typography.Text bold>Конфигурация</Typography.Text>
                      <pre
                        css={{
                          margin: 0,
                          marginTop: theme.spacing.xs,
                          fontSize: theme.typography.fontSizeSm,
                          color: theme.colors.textSecondary,
                          whiteSpace: 'pre-wrap',
                        }}
                      >
                        {JSON.stringify(row.config, null, 2)}
                      </pre>
                      <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
                        {`записей: ${row.records} · ${row.ids.join(', ')}`}
                      </Typography.Text>
                    </div>
                    <div css={{ flex: 1, minWidth: theme.spacing.xl * 3 }}>
                      <Typography.Text bold>{`Прогоны в расчёте (${row.runs.length})`}</Typography.Text>
                      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs, marginTop: theme.spacing.xs }}>
                        {row.runs.map((run) => (
                          <div key={run.runId} css={{ display: 'flex', gap: theme.spacing.sm, alignItems: 'center' }}>
                            <span css={{ fontVariantNumeric: 'tabular-nums' }}>{run.runId.slice(0, 12)}</span>
                            <Button
                              componentId="zala.leaderboard.run_link"
                              type="tertiary"
                              onClick={(event) => {
                                event.stopPropagation();
                                window.location.hash = `#/zala?exp=${encodeURIComponent(run.experimentId ?? '')}&model=${encodeURIComponent(row.model)}&dataset=${encodeURIComponent(row.dataset)}`;
                              }}
                            >
                              Результаты
                            </Button>
                          </div>
                        ))}
                      </div>
                      <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
                        {`Расчёт от ${calculatedAt} · датасет ${row.dataset}`}
                      </Typography.Text>
                    </div>
                  </div>
                </TableCell>
              </TableRow>
            )}
          </Fragment>
        );
      })}
    </Table>
  );
};

export default RatingTable;
