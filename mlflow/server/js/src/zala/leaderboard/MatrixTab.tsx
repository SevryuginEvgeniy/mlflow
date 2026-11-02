/**
 * T8 (#39) — матрица «кандидат × датасет» (спека §3.7, §3.9, §3.11, E5–E6).
 *
 * Свёрнутый блок: строки — видимые кандидаты (скрытые сюда не попадают),
 * порядок — ручной топ, иначе авторанг. Колонки — датасеты выборки,
 * метрика выбирается селектором (остальные метрики остаются в матрице,
 * §3.9). Ячейка — значение самого свежего прогона кандидата на датасете:
 * при `n<5` значение приглушено и несёт плашку `n=<n>` (FR-015), нет
 * значения — прочерк, а не `0` (GOTCHAS 88).
 *
 * Порядок строк, порог `n`, разбор и формат числа берутся из
 * `leaderboardApi` — своей копии не заводим. Кастомная вёрстка — только
 * приглушение через `css` с токенами темы, остальное — компоненты DuBois.
 */
import { useMemo, useState } from 'react';
import {
  Button,
  SimpleSelect,
  SimpleSelectOption,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { normalizeModelName, type ZalaRunSummary } from '../api';
import { MIN_N, formatNumber, orderRows, toNumber, type Candidate } from './leaderboardApi';

/** Префикс метрик в ране (`zala.metric.<имя>`). */
export const METRIC_PREFIX = 'zala.metric.';

/** Метрика матрицы: значение и достаточность данных. */
export interface MatrixCell {
  value?: number;
  n?: number;
  insufficient: boolean;
}

export interface MatrixTabProps {
  /** Видимые кандидаты (скрытых сервер уже отсеял). */
  candidates: Candidate[];
  /** Сколько кандидатов скрыто — для пустого состояния. */
  hiddenCount: number;
  /** Ручной топ: id по порядку. */
  manualOrder: string[];
  /** Авторанг: id по убыванию рейтинга. */
  ratingOrder: string[];
  /** Прогоны выборки (эксперимент и период уже отфильтрованы страницей). */
  runs: ZalaRunSummary[];
  /** Показать блок скрытых из пустого состояния. */
  onShowHidden: () => void;
}

/** Конфиг прогона из параметра `metadata` (для сопоставления с кандидатом). */
const runConfig = (run: ZalaRunSummary): Record<string, unknown> => {
  const raw = run.params?.['metadata'];
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as { zala_run_config?: Record<string, unknown> };
    return parsed.zala_run_config ?? {};
  } catch {
    return {};
  }
};

const shortModel = (raw: string | undefined | null): string =>
  normalizeModelName(raw).split('/').pop()?.toLowerCase() ?? '';

/**
 * Прогон относится к кандидату: совпали модель и квантизация.
 *
 * `runMatchesCandidate` в `leaderboardApi` не экспортирован, поэтому
 * сопоставление повторено здесь — остальное (порог, формат, порядок)
 * переиспользуется.
 */
export const runMatchesCandidate = (run: ZalaRunSummary, candidate: Candidate): boolean => {
  const config = runConfig(run);
  const model = shortModel(String(config['model'] ?? run.model));
  const candidateModel = shortModel(String(candidate.config['model'] ?? ''));
  if (!model || !candidateModel || model !== candidateModel) {
    return false;
  }
  return String(config['quantization'] ?? 'none') === String(candidate.config['quantization'] ?? 'none');
};

/** Метрики, встречающиеся в прогонах выборки (без разбивок и CI). */
export const matrixMetrics = (runs: ZalaRunSummary[]): string[] => {
  const names = new Set<string>();
  runs.forEach((run) => {
    Object.keys(run.metrics).forEach((key) => {
      if (!key.startsWith(METRIC_PREFIX)) {
        return;
      }
      const name = key.slice(METRIC_PREFIX.length);
      if (name && !name.includes('.')) {
        names.add(name);
      }
    });
  });
  return [...names].sort();
};

/** Самый свежий прогон кандидата на датасете. */
export const latestRun = (runs: ZalaRunSummary[], candidate: Candidate, dataset: string): ZalaRunSummary | undefined =>
  runs
    .filter((run) => run.dataset === dataset && runMatchesCandidate(run, candidate))
    .sort((left, right) => right.startTime - left.startTime)[0];

/** Ячейка матрицы: значение, `n`, признак «данных мало». */
export const matrixCell = (run: ZalaRunSummary | undefined, metric: string): MatrixCell => {
  if (!run) {
    return { insufficient: true };
  }
  const key = `${METRIC_PREFIX}${metric}`;
  const value = toNumber(run.metrics[key]);
  const n = toNumber(run.tags[`${key}.n`]);
  const status = run.tags[`${key}.status`] ?? 'ok';
  return {
    value,
    n,
    insufficient: status === 'insufficient_data' || n === undefined || n < MIN_N,
  };
};

/** Порядок строк: ручной топ, затем авторанг, затем неоценённые. */
export const orderMatrixCandidates = (
  candidates: Candidate[],
  manualOrder: string[],
  ratingOrder: string[],
): Candidate[] => {
  const weight = new Map(ratingOrder.map((id, index) => [id, ratingOrder.length - index]));
  const rows = candidates.map((candidate) => ({
    candidateId: candidate.id,
    value: weight.get(candidate.id) ?? 0,
    candidate,
  }));
  return orderRows(rows, manualOrder).map((row) => row.candidate);
};

const CellView = ({ cell }: { cell: MatrixCell }) => {
  const { theme } = useDesignSystemTheme();
  if (cell.value === undefined) {
    return <span css={{ color: theme.colors.textSecondary }}>—</span>;
  }
  return (
    <span
      css={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: theme.spacing.xs,
        opacity: cell.insufficient ? 0.55 : 1,
      }}
    >
      {formatNumber(cell.value)}
      {cell.n !== undefined && <Tag componentId="zala.leaderboard.matrix.n">{`n=${cell.n}`}</Tag>}
    </span>
  );
};

export const MatrixTab = ({
  candidates,
  hiddenCount,
  manualOrder,
  ratingOrder,
  runs,
  onShowHidden,
}: MatrixTabProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const [open, setOpen] = useState(false);
  const [metric, setMetric] = useState('');

  const datasets = useMemo(() => [...new Set(runs.map((run) => run.dataset).filter(Boolean))].sort(), [runs]);
  const metrics = useMemo(() => matrixMetrics(runs), [runs]);
  const activeMetric = metric && metrics.includes(metric) ? metric : (metrics[0] ?? '');
  const ordered = useMemo(
    () => orderMatrixCandidates(candidates, manualOrder, ratingOrder),
    [candidates, manualOrder, ratingOrder],
  );

  const renderEmpty = (): JSX.Element => {
    if (candidates.length === 0) {
      return (
        <div
          css={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: theme.spacing.sm,
            minHeight: 200,
          }}
        >
          <Typography.Text css={{ color: theme.colors.textSecondary }}>
            {hiddenCount > 0 ? 'Все кандидаты скрыты' : 'Кандидатов в реестре нет'}
          </Typography.Text>
          {hiddenCount > 0 && (
            <Button componentId="zala.leaderboard.matrix.show_hidden" onClick={onShowHidden}>
              {`Показать скрытых (${hiddenCount})`}
            </Button>
          )}
        </div>
      );
    }
    return (
      <Typography.Text css={{ color: theme.colors.textSecondary }}>
        Прогонов в выборке нет — матрице нечего показать.
      </Typography.Text>
    );
  };

  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
        <Button componentId="zala.leaderboard.matrix.toggle" onClick={() => setOpen((value) => !value)}>
          {`Кандидат × датасет (${candidates.length} × ${datasets.length})`}
        </Button>
        <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
          {open ? 'свернуть' : 'развернуть'}
        </Typography.Text>
      </div>

      {open && (
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
          <div
            css={{
              padding: theme.spacing.sm,
              borderRadius: theme.borders.borderRadiusMd,
              background: theme.colors.backgroundSecondary,
              color: theme.colors.textSecondary,
            }}
          >
            Абсолютные метрики по датасетам. Порядок строк — ручной топ, иначе авторанг. Приглушённое значение — меньше{' '}
            {MIN_N} сэмплов (FR-015), прочерк — значения нет.
          </div>

          {metrics.length > 1 && (
            <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm }}>
              <Typography.Text size="sm">Метрика</Typography.Text>
              <SimpleSelect
                id="zala-leaderboard-matrix-metric"
                componentId="zala.leaderboard.matrix.metric"
                value={activeMetric}
                onChange={({ target }) => setMetric(target.value ?? '')}
              >
                {metrics.map((name) => (
                  <SimpleSelectOption key={name} value={name}>
                    {name}
                  </SimpleSelectOption>
                ))}
              </SimpleSelect>
            </div>
          )}

          {candidates.length === 0 || datasets.length === 0 || !activeMetric ? (
            renderEmpty()
          ) : (
            <Table scrollable noMinHeight>
              <TableRow isHeader>
                <TableHeader componentId="zala.leaderboard.matrix.candidate_header" css={{ flex: 2.4 }}>
                  Кандидат
                </TableHeader>
                {datasets.map((dataset) => (
                  <TableHeader
                    key={dataset}
                    componentId="zala.leaderboard.matrix.dataset_header"
                    css={{ flex: 1, justifyContent: 'flex-end' }}
                  >
                    {dataset}
                  </TableHeader>
                ))}
              </TableRow>
              {ordered.map((candidate) => (
                <TableRow key={candidate.id}>
                  <TableCell css={{ flex: 2.4 }} title={JSON.stringify(candidate.config, null, 2)}>
                    {candidate.displayName || candidate.id}
                  </TableCell>
                  {datasets.map((dataset) => (
                    <TableCell
                      key={dataset}
                      css={{ flex: 1, justifyContent: 'flex-end', fontVariantNumeric: 'tabular-nums' }}
                    >
                      <CellView cell={matrixCell(latestRun(runs, candidate, dataset), activeMetric)} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </Table>
          )}
        </div>
      )}
    </div>
  );
};

export default MatrixTab;
