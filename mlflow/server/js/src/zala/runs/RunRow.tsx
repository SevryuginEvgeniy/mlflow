/**
 * ZALABench — строка списка прогонов (§3.5).
 *
 * Одна строка высотой 44 px: чекбокс сравнения, точка статуса, модель,
 * короткий id, ключевая метрика с дельтой к базе, причина несравнимости,
 * тег группы и относительное время. Бейджа типа прогона нет — типа не
 * существует (§3.1).
 */

import { Checkbox, Tag, Typography, useDesignSystemTheme } from '@databricks/design-system';

import type { NXStamp, RunRowData } from './runsApi';
import { directionOf } from './compare';
import type { MetricDirection } from './compare';

/** Поля штампа в порядке §3.2; `judge_stamp` — штамп судьи. */
export const STAMP_FIELDS: Array<{ key: keyof NXStamp; label: string }> = [
  { key: 'dataset', label: 'dataset' },
  { key: 'scoring', label: 'scoring' },
  { key: 'judge', label: 'judge' },
  { key: 'ground_truth', label: 'ground_truth' },
  { key: 'prompts', label: 'prompts' },
  { key: 'judge_stamp', label: 'judge_stamp' },
];

/** Разошедшиеся поля штампа: пустой список — условия совпадают (§3.5, §3.9). */
export const stampDiffFields = (base: NXStamp | null | undefined, other: NXStamp | null | undefined): string[] => {
  if (!base || !other) {
    return [];
  }
  return STAMP_FIELDS.filter((field) => (base[field.key] ?? null) !== (other[field.key] ?? null)).map(
    (field) => field.label,
  );
};

/**
 * Подпись чипа несравнимости (§3.5): длинный перечень полей сокращается до
 * `≠ N полей`, иначе чип выдавливает метрику и время за пояс списка. Полный
 * перечень всегда уходит в `title`.
 */
export const stampDiffChip = (fields: string[]): { label: string; title: string } => ({
  label: fields.length > 2 ? `≠ ${fields.length} полей` : `≠ ${fields.join(', ')}`,
  title: fields.join(', '),
});

/** Ключевая метрика строки: `null` — метрики нет, прочерк не рисуем (§3.1). */
export const formatMetric = (value: number | null): string | null => {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  return value.toFixed(3);
};

/** Дельта к базе: `Δ = прогон − база`, со знаком. */
export const formatDelta = (delta: number): string => `${delta > 0 ? '+' : ''}${delta.toFixed(3)}`;

/** Относительное время строки: `14:12`, `вчера`, `03.11` (§3.5). */
export const relativeTime = (startTimeMs: number, now: Date = new Date()): string => {
  if (!startTimeMs) {
    return '—';
  }
  const date = new Date(startTimeMs);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return 'вчера';
  }
  return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
};

/** Тон дельты строки по направлению метрики (§3.8), а не по знаку. */
export const rowDeltaTone = (direction: MetricDirection, value: number | null): 'better' | 'worse' | 'equal' => {
  if (value === null || value === 0 || direction === 'none') {
    return 'equal';
  }
  return (direction === 'up') === value > 0 ? 'better' : 'worse';
};

/** Цвет точки статуса: `FINISHED` — зелёный, `FAILED` — красный, `RUNNING` — синий. */
const statusColor = (status: string, theme: ReturnType<typeof useDesignSystemTheme>['theme']): string => {
  if (status === 'FINISHED') {
    return theme.colors.textValidationSuccess;
  }
  if (status === 'FAILED' || status === 'KILLED') {
    return theme.colors.textValidationDanger;
  }
  return theme.colors.actionPrimaryBackgroundDefault;
};

/** Пропсы строки. */
export interface RunRowProps {
  run: RunRowData;
  /** База сравнения (`a` в URL) — для дельты и чипа несравнимости. */
  base: RunRowData | null;
  /** Строка лежит в лотке сравнения. */
  isInTray: boolean;
  /** Лоток непуст — чекбоксы видны всегда, а не только на hover (§3.5). */
  trayNonEmpty: boolean;
  /** Прогон догружен точечно и выпал из текущего фильтра (§3.3, E14). */
  isOutOfFilter: boolean;
  /** Узкая раскладка: в строке появляется кнопка «Детали» (§3.4, E23). */
  narrow: boolean;
  onOpen: (run: RunRowData) => void;
  onOpenDetails: (run: RunRowData) => void;
  onToggleTray: (run: RunRowData) => void;
}

export const RunRow = ({
  run,
  base,
  isInTray,
  trayNonEmpty,
  isOutOfFilter,
  narrow,
  onOpen,
  onOpenDetails,
  onToggleTray,
}: RunRowProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const metric = formatMetric(run.key_metric);
  const delta =
    base && base.key_metric !== null && run.key_metric !== null && base.key_metric_name === run.key_metric_name
      ? run.key_metric - base.key_metric
      : null;
  // §3.8: цвет дельты — по направлению метрики, а не по знаку. Для `down`
  // (латентность, стоимость) рост — хуже, и зелёным он быть не должен.
  const deltaTone = rowDeltaTone(directionOf(run.key_metric_name ?? ''), delta);
  const diffFields = base && base.run_id !== run.run_id ? stampDiffFields(base.stamp, run.stamp) : [];
  const diffChip = stampDiffChip(diffFields);
  const isSelected = isInTray || base?.run_id === run.run_id;

  return (
    <div
      role="row"
      aria-selected={isSelected}
      tabIndex={0}
      data-component-id="zala.runs.row"
      data-run-id={run.run_id}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey) {
          onToggleTray(run);
          return;
        }
        onOpen(run);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(run);
        }
      }}
      css={{
        display: 'flex',
        alignItems: 'center',
        gap: theme.spacing.sm,
        height: 44,
        padding: `0 ${theme.spacing.sm}px`,
        cursor: 'pointer',
        borderBottom: `1px solid ${theme.colors.border}`,
        backgroundColor: isSelected ? theme.colors.actionDefaultBackgroundHover : 'transparent',
        '&:hover': { backgroundColor: theme.colors.actionDefaultBackgroundHover },
        '&:hover [data-component-id="zala.runs.row.compare"]': { opacity: 1 },
        '&:focus-visible': { outline: `2px solid ${theme.colors.actionPrimaryBackgroundDefault}`, outlineOffset: -2 },
      }}
    >
      <div
        data-component-id="zala.runs.row.compare"
        css={{ display: 'flex', alignItems: 'center', flex: '0 0 20px', opacity: trayNonEmpty || isInTray ? 1 : 0 }}
        onClick={(event) => event.stopPropagation()}
      >
        <Checkbox
          componentId="zala.runs.row.compare"
          isChecked={isInTray}
          aria-label={`Сравнить ${run.run_name}`}
          onChange={() => onToggleTray(run)}
        />
      </div>

      <span
        aria-label={run.status}
        css={{
          width: 8,
          height: 8,
          flex: '0 0 8px',
          borderRadius: '50%',
          backgroundColor: statusColor(run.status, theme),
          ...(run.status === 'RUNNING'
            ? {
                '@keyframes zalaRunPulse': {
                  '0%, 100%': { opacity: 1 },
                  '50%': { opacity: 0.3 },
                },
                animation: 'zalaRunPulse 1.4s ease-in-out infinite',
              }
            : {}),
        }}
      />

      <div css={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden' }}>
        <div css={{ display: 'flex', alignItems: 'baseline', gap: theme.spacing.xs, minWidth: 0 }}>
          <span
            css={{ fontSize: 12, fontWeight: 600, color: theme.colors.textPrimary }}
            style={{
              flex: '0 1 auto',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={run.run_name}
          >
            {run.model}
          </span>
          <span css={{ fontSize: 10, color: theme.colors.textSecondary, flex: '0 0 auto' }}>
            {run.run_id.slice(0, 8)}
          </span>
        </div>
        <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, minWidth: 0 }}>
          <Typography.Text
            color="secondary"
            size="sm"
            style={{
              flex: '0 1 auto',
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {run.run_name}
          </Typography.Text>
          {isOutOfFilter && (
            <Tag componentId="zala.runs.row.out_of_filter" color="lemon">
              вне фильтра
            </Tag>
          )}
        </div>
      </div>

      {metric !== null && (
        <div css={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flex: '0 0 auto' }}>
          <span
            css={{ fontSize: 12, fontWeight: 600, color: theme.colors.textPrimary }}
            title={run.key_metric_name ?? undefined}
          >
            {metric}
          </span>
          {delta !== null && (
            <span
              css={{
                fontSize: 10,
                color:
                  deltaTone === 'better'
                    ? theme.colors.textValidationSuccess
                    : deltaTone === 'worse'
                      ? theme.colors.textValidationDanger
                      : theme.colors.textSecondary,
              }}
            >
              {formatDelta(delta)}
            </span>
          )}
        </div>
      )}

      {diffFields.length > 0 && (
        <Tag componentId="zala.runs.row.incomparable" color="lemon" title={diffChip.title} style={{ flex: '0 0 auto' }}>
          {diffChip.label}
        </Tag>
      )}

      {run.group_id && (
        <Tag componentId="zala.runs.row.group" color="indigo" style={{ flex: '0 0 auto' }}>
          группа
        </Tag>
      )}

      {narrow && (
        <button
          type="button"
          data-component-id="zala.runs.row.details"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDetails(run);
          }}
          css={{
            flex: '0 0 auto',
            border: 'none',
            background: 'none',
            padding: 0,
            cursor: 'pointer',
            fontSize: 12,
            color: theme.colors.actionPrimaryBackgroundDefault,
          }}
        >
          Детали
        </button>
      )}

      <span css={{ fontSize: 11, color: theme.colors.textSecondary, flex: '0 0 auto' }}>
        {relativeTime(run.start_time)}
      </span>
    </div>
  );
};
