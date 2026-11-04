/**
 * ZALABench — матрица прогонов (§3.11, T6).
 *
 * Вторичный вид пояса списка: переключатель «Список / Матрица» показывается,
 * только когда выбран один датасет (§3.11). Строки — прогоны датасета,
 * колонки — метрики, которые есть у ВСЕХ строк (пересечение), в порядке
 * секций §3.1 и порядке реестра внутри секции. Метрики, которой нет хотя бы
 * у одного прогона, в матрице нет вовсе — прочерков и «н/д» не бывает.
 *
 * Заливка ячейки — тепло относительно базы: 5 ступеней, направление берётся
 * из `METRIC_DIRECTION` (`compare.ts`), поэтому «меньше — лучше» красится
 * так же, как «больше — лучше», только в другую сторону. Метрика без
 * направления не красится (как и в листе сравнения, E19).
 *
 * Клик по строке делает прогон новой базой (`a` в URL), `Ctrl/Cmd+клик` —
 * кладёт его в лоток. Матрица не заменяет инспектор: он остаётся справа.
 *
 * Данные приходят готовыми: `GET /runs` метрик не отдаёт (§3.2), поэтому
 * страница догружает их через MLflow REST и `toCompareRun` (`compare.ts`),
 * а сюда передаёт `CompareMetric[]`. `metrics: null` — ещё грузится.
 */

import { useMemo } from 'react';
import { Spinner, Tag, Typography, useDesignSystemTheme } from '@databricks/design-system';
import type { ThemeType } from '@databricks/design-system';

import type { CompareMetric, MetricDirection } from './compare';
import { SECTION_ORDER, directionOf, formatMetricValue, sectionOfMetric } from './compare';
import { REGISTRY_ORDER } from './RunInspector';

/** Строка матрицы: прогон и его метрики (`null` — ещё не загружены). */
export interface MatrixRun {
  runId: string;
  runName: string;
  model: string;
  metrics: CompareMetric[] | null;
}

export interface RunsMatrixProps {
  runs: MatrixRun[];
  /** База (`a` в URL); `null` — тепла нет, все ячейки нейтральные. */
  baseId: string | null;
  trayIds: string[];
  onSelectBase: (runId: string) => void;
  onToggleTray: (runId: string) => void;
}

/** Сколько ступеней тепла (§3.11). */
export const HEAT_LEVELS = 5;

/**
 * Границы ступеней по относительному отклонению от базы.
 *
 * Относительное, а не абсолютное: `pass_at_k` живёт в 0…1, `tokens_total` —
 * в тысячах, и общая шкала сделала бы вторую метрику всегда «пятой ступенью».
 */
const HEAT_THRESHOLDS: readonly number[] = [0.02, 0.05, 0.1, 0.25];

/** Тепло ячейки: ступень 0…5 и сторона относительно базы. */
export interface HeatCell {
  level: number;
  tone: 'better' | 'worse' | 'none';
}

/**
 * Тепло значения относительно базы.
 *
 * `none` — метрика без направления (§3.8): сторону не определить, красим
 * нейтрально. Равенство — тоже нейтрально (ступень 0).
 */
export const heatCell = (
  value: number | null | undefined,
  base: number | null | undefined,
  direction: MetricDirection,
): HeatCell => {
  if (direction === 'none' || value === null || value === undefined || base === null || base === undefined) {
    return { level: 0, tone: 'none' };
  }
  if (value === base) {
    return { level: 0, tone: 'none' };
  }
  const relative = Math.abs(value - base) / Math.max(Math.abs(base), Number.EPSILON);
  const level = HEAT_THRESHOLDS.filter((threshold) => relative > threshold).length + 1;
  const better = direction === 'down' ? value < base : value > base;
  return { level: Math.min(level, HEAT_LEVELS), tone: better ? 'better' : 'worse' };
};

/** Порядок метрики: секция §3.1, затем реестр, затем имя. */
const metricRank = (name: string): number => {
  const sectionIndex = (SECTION_ORDER as readonly string[]).indexOf(sectionOfMetric(name));
  const registryIndex = REGISTRY_ORDER.indexOf(name);
  return sectionIndex * 1000 + (registryIndex === -1 ? REGISTRY_ORDER.length : registryIndex);
};

/** Сортировка имён метрик по §3.1 (секции, внутри — реестр, незнакомые в конце). */
export const sortMetricNames = (names: readonly string[]): string[] =>
  [...names].sort((left, right) => {
    const byRank = metricRank(left) - metricRank(right);
    return byRank !== 0 ? byRank : left.localeCompare(right);
  });

/**
 * Колонки матрицы — пересечение фактических метрик строк (E24).
 *
 * «Есть метрика» = есть числовое значение: метрика со статусом
 * `insufficient_data` без значения не рисуется ни в инспекторе, ни здесь
 * (§3.1: «никаких прочерков»). Незагруженные строки (`metrics === null`) в
 * пересечении не участвуют — иначе колонки прыгали бы по мере догрузки.
 */
export const matrixColumns = (runs: readonly MatrixRun[]): string[] => {
  const loaded = runs.filter((run): run is MatrixRun & { metrics: CompareMetric[] } => run.metrics !== null);
  if (loaded.length === 0) {
    return [];
  }
  const present = loaded.map(
    (run) => new Set(run.metrics.filter((metric) => metric.value !== null).map((metric) => metric.name)),
  );
  const common = Array.from(present[0]).filter((name) => present.every((names) => names.has(name)));
  return sortMetricNames(common);
};

/** Метрика строки по имени (или `null`). */
const metricOf = (run: MatrixRun, name: string): CompareMetric | null =>
  run.metrics?.find((metric) => metric.name === name) ?? null;

/**
 * Полупрозрачный вариант токена темы.
 *
 * Hex в компоненте запрещён (§3.12), а ступени тепла требуют разной
 * насыщенности одного и того же токена — поэтому альфа накладывается на
 * цвет из `theme.colors`, а не задаётся своим значением.
 */
export const withAlpha = (color: string, alpha: number): string => {
  const hex = color.trim().replace('#', '');
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((char) => char + char)
          .join('')
      : hex;
  if (full.length !== 6) {
    return color;
  }
  const red = Number.parseInt(full.slice(0, 2), 16);
  const green = Number.parseInt(full.slice(2, 4), 16);
  const blue = Number.parseInt(full.slice(4, 6), 16);
  if ([red, green, blue].some((channel) => Number.isNaN(channel))) {
    return color;
  }
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
};

/** Фон ячейки по теплу: успех — «лучше базы», ошибка — «хуже». */
const heatBackground = (cell: HeatCell, theme: ThemeType): string => {
  if (cell.level === 0 || cell.tone === 'none') {
    return 'transparent';
  }
  const color = cell.tone === 'better' ? theme.colors.textValidationSuccess : theme.colors.textValidationDanger;
  // 0.10…0.42: даже пятая ступень оставляет текст читаемым в обеих темах.
  return withAlpha(color, 0.1 + ((cell.level - 1) / Math.max(HEAT_LEVELS - 1, 1)) * 0.32);
};

/** Матрица прогонов датасета (§3.11). */
export const RunsMatrix = ({ runs, baseId, trayIds, onSelectBase, onToggleTray }: RunsMatrixProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const columns = useMemo(() => matrixColumns(runs), [runs]);
  const loading = runs.some((run) => run.metrics === null);
  const base = runs.find((run) => run.runId === baseId) ?? null;
  const baseValues = useMemo(() => {
    const map = new Map<string, number | null>();
    columns.forEach((name) => map.set(name, base ? (metricOf(base, name)?.value ?? null) : null));
    return map;
  }, [base, columns]);

  const cellStyle = {
    padding: `${theme.spacing.xs}px ${theme.spacing.sm}px`,
    fontSize: 12,
    textAlign: 'right' as const,
  };

  return (
    <div data-component-id="zala.runs.matrix" css={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: theme.spacing.sm,
          padding: `${theme.spacing.xs}px ${theme.spacing.sm}px`,
          borderBottom: `1px solid ${theme.colors.border}`,
        }}
      >
        <Typography.Text size="sm" color="secondary">
          {`${runs.length} прогонов · ${columns.length} метрик`}
        </Typography.Text>
        {loading && <Spinner size="small" />}
        <Typography.Text size="sm" color="secondary" css={{ marginLeft: 'auto' }}>
          Клик — новая база, Ctrl+клик — в лоток
        </Typography.Text>
      </div>

      {columns.length === 0 ? (
        <div
          data-component-id="zala.runs.matrix.empty"
          css={{ padding: theme.spacing.lg, display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}
        >
          <Typography.Text css={{ fontWeight: 600 }}>
            {loading ? 'Загружаем метрики прогонов…' : 'Общих метрик у прогонов датасета нет'}
          </Typography.Text>
          <Typography.Text size="sm" color="secondary">
            Матрица показывает только те метрики, которые есть у каждого прогона датасета. Откройте прогон в инспекторе,
            чтобы увидеть его собственный набор.
          </Typography.Text>
        </div>
      ) : (
        <div css={{ overflow: 'auto', overscrollBehavior: 'contain', flex: '1 1 auto' }}>
          <div role="table" aria-label="Матрица прогонов" css={{ minWidth: '100%' }}>
            <div
              role="row"
              css={{
                display: 'flex',
                position: 'sticky',
                top: 0,
                zIndex: 2,
                backgroundColor: theme.colors.backgroundSecondary,
                borderBottom: `1px solid ${theme.colors.border}`,
              }}
            >
              <div
                role="columnheader"
                css={{
                  ...cellStyle,
                  position: 'sticky',
                  left: 0,
                  zIndex: 3,
                  flex: '0 0 180px',
                  textAlign: 'left',
                  backgroundColor: theme.colors.backgroundSecondary,
                  color: theme.colors.textSecondary,
                }}
              >
                Прогон
              </div>
              {columns.map((name) => (
                <div
                  key={name}
                  role="columnheader"
                  title={sectionOfMetric(name)}
                  css={{
                    ...cellStyle,
                    flex: '0 0 96px',
                    color: theme.colors.textSecondary,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {name}
                </div>
              ))}
            </div>

            {runs.map((run) => {
              const isBase = run.runId === baseId;
              const isInTray = trayIds.includes(run.runId);
              return (
                <div
                  key={run.runId}
                  role="row"
                  tabIndex={0}
                  aria-selected={isBase || isInTray}
                  data-component-id="zala.runs.matrix.row"
                  data-run-id={run.runId}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey) {
                      onToggleTray(run.runId);
                      return;
                    }
                    onSelectBase(run.runId);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onSelectBase(run.runId);
                    }
                  }}
                  css={{
                    display: 'flex',
                    cursor: 'pointer',
                    borderBottom: `1px solid ${theme.colors.border}`,
                    backgroundColor: isBase ? theme.colors.actionDefaultBackgroundHover : 'transparent',
                    '&:hover': { backgroundColor: theme.colors.actionDefaultBackgroundHover },
                    '&:focus-visible': {
                      outline: `2px solid ${theme.colors.actionPrimaryBackgroundDefault}`,
                      outlineOffset: -2,
                    },
                  }}
                >
                  <div
                    css={{
                      ...cellStyle,
                      position: 'sticky',
                      left: 0,
                      zIndex: 1,
                      flex: '0 0 180px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: theme.spacing.xs,
                      textAlign: 'left',
                      backgroundColor: isBase
                        ? theme.colors.actionDefaultBackgroundHover
                        : theme.colors.backgroundPrimary,
                      overflow: 'hidden',
                    }}
                  >
                    <span
                      css={{
                        fontWeight: 600,
                        color: theme.colors.textPrimary,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={run.runName}
                    >
                      {run.model}
                    </span>
                    <span css={{ color: theme.colors.textSecondary, flex: '0 0 auto' }}>{run.runId.slice(0, 8)}</span>
                    {isBase && (
                      <Tag componentId="zala.runs.matrix.base" color="indigo">
                        база
                      </Tag>
                    )}
                  </div>
                  {columns.map((name) => {
                    const metric = metricOf(run, name);
                    const value = metric?.value ?? null;
                    const heat = heatCell(value, baseValues.get(name) ?? null, directionOf(name));
                    return (
                      <div
                        key={name}
                        role="cell"
                        data-component-id="zala.runs.matrix.cell"
                        data-heat={heat.level}
                        css={{
                          ...cellStyle,
                          flex: '0 0 96px',
                          color: theme.colors.textPrimary,
                          backgroundColor: heatBackground(heat, theme),
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatMetricValue(value)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default RunsMatrix;
