/**
 * ZALABench — строка таблицы сравнения (§3.7–§3.8, T5).
 *
 * Колонки: `Метрика | A | Δ | B | Значимость | CI (A) | CI (B)`.
 * `Δ = B − A`; цвет и стрелка — по направлению метрики, а не по знаку:
 * `up` и Δ > 0 — зелёный вверх, `down` и Δ > 0 — красный вниз. Метрика без
 * направления показывает «=» и не подсвечивается (E19). Значимость —
 * непересечение CI (E20); `insufficient_data` — «мало данных» (E7).
 *
 * Строка презентационная: всё считает `compare.ts`, здесь только вывод.
 */

import { TableCell, TableRow, Tag, useDesignSystemTheme } from '@databricks/design-system';

import type { CompareRowData } from './compare';
import { formatDelta, formatMetricValue } from './compare';

/** Колонки таблицы сравнения: подпись и вес по flex (общие с шапкой листа). */
export const COMPARE_COLUMNS = [
  { key: 'metric', label: 'Метрика', flex: 2.4 },
  { key: 'a', label: 'A', flex: 1.2 },
  { key: 'delta', label: 'Δ', flex: 1 },
  { key: 'b', label: 'B', flex: 1.2 },
  { key: 'significance', label: 'Значимость', flex: 1.5 },
  { key: 'ci_a', label: 'CI (A)', flex: 1.7 },
  { key: 'ci_b', label: 'CI (B)', flex: 1.7 },
] as const;

/** Интервал CI текстом: `[0.4, 0.6]`; `—`, если границ нет. */
export const formatCi = (lower: number | null, upper: number | null): string => {
  if (lower === null || upper === null || !Number.isFinite(lower) || !Number.isFinite(upper)) {
    return '—';
  }
  return `[${formatMetricValue(lower)}, ${formatMetricValue(upper)}]`;
};

/** Стрелка дельты по тону: вверх/вниз/равно. */
const deltaArrow = (tone: CompareRowData['tone']): string => {
  if (tone === 'better') {
    return '↑';
  }
  if (tone === 'worse') {
    return '↓';
  }
  return '=';
};

export interface CompareRowProps {
  row: CompareRowData;
}

/** Одна строка метрики в таблице сравнения. */
export const CompareRow = ({ row }: CompareRowProps) => {
  const { theme } = useDesignSystemTheme();
  const toneColor =
    row.tone === 'better'
      ? theme.colors.textValidationSuccess
      : row.tone === 'worse'
        ? theme.colors.textValidationDanger
        : theme.colors.textSecondary;

  const valueColor = row.preliminary ? theme.colors.textSecondary : theme.colors.textPrimary;
  const preliminaryNote = row.preliminary ? ' · предварительно' : '';

  return (
    <TableRow data-component-id="zala.runs.compare.row" data-metric={row.name}>
      <TableCell css={{ flex: COMPARE_COLUMNS[0].flex, minWidth: 0 }}>
        <code css={{ fontSize: theme.typography.fontSizeSm }}>{row.name}</code>
      </TableCell>

      <TableCell css={{ flex: COMPARE_COLUMNS[1].flex }}>
        <span css={{ color: valueColor }} title={row.preliminary ? 'мало данных: значение предварительное' : undefined}>
          {formatMetricValue(row.a?.value ?? null)}
        </span>
      </TableCell>

      <TableCell css={{ flex: COMPARE_COLUMNS[2].flex }}>
        {row.direction === 'none' ? (
          <span css={{ color: theme.colors.textSecondary }} title="направление метрики не задано">
            =
          </span>
        ) : (
          <span css={{ color: toneColor, whiteSpace: 'nowrap' }} title={preliminaryNote || undefined}>
            {deltaArrow(row.tone)} {formatDelta(row.delta)}
          </span>
        )}
      </TableCell>

      <TableCell css={{ flex: COMPARE_COLUMNS[3].flex }}>
        <span css={{ color: valueColor }}>{formatMetricValue(row.b?.value ?? null)}</span>
      </TableCell>

      <TableCell css={{ flex: COMPARE_COLUMNS[4].flex }}>
        {row.preliminary ? (
          <Tag componentId="zala.runs.compare.significance" color="lemon">
            мало данных
          </Tag>
        ) : row.direction === 'none' ? (
          <span css={{ color: theme.colors.textSecondary }}>—</span>
        ) : row.significant ? (
          <Tag componentId="zala.runs.compare.significance" color="lime">
            значимо
          </Tag>
        ) : (
          <span css={{ color: theme.colors.textSecondary }}>не значимо</span>
        )}
      </TableCell>

      <TableCell css={{ flex: COMPARE_COLUMNS[5].flex }}>
        <span css={{ color: theme.colors.textSecondary, whiteSpace: 'nowrap' }}>
          {formatCi(row.a?.ciLower ?? null, row.a?.ciUpper ?? null)}
        </span>
      </TableCell>

      <TableCell css={{ flex: COMPARE_COLUMNS[6].flex }}>
        <span css={{ color: theme.colors.textSecondary, whiteSpace: 'nowrap' }}>
          {formatCi(row.b?.ciLower ?? null, row.b?.ciUpper ?? null)}
        </span>
      </TableCell>
    </TableRow>
  );
};

export default CompareRow;
