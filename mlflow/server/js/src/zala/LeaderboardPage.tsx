/**
 * ZALABench — вкладка лидерборда (Ф7, T6/#37).
 *
 * Каркас страницы: шапка, легенда шкалы, вкладки, таблица рейтинга,
 * баннеры сравнимости и потолка шкалы, пустые состояния. Числа рейтинга —
 * из валидного рана эксперимента `zala-rating` (спека §3.3–§3.4), строки —
 * кандидаты из `zalabench-api`, абсолютные метрики — из прогонов на
 * датасете расчёта (§3.9).
 *
 * Страница ничего не считает: рейтинг считается matrix-job'ом, здесь
 * только показ и навигация. Вкладки «Ручной топ» (T7) и «Кандидат ×
 * датасет» (T8) подключаются сюда же.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Empty,
  Spinner,
  Table,
  TableCell,
  TableRow,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { listExperiments } from './jobsApi';
import RatingTable, { type RatingTableRow } from './leaderboard/RatingTable';
import {
  buildLabel,
  collapseDuplicates,
  fetchAbsoluteMetrics,
  fetchCandidates,
  fetchCurrentJudgeStamp,
  fetchHiddenCandidates,
  fetchManualOrder,
  fetchRatingRuns,
  findRatingExperimentId,
  isCeilingSaturated,
  isComparable,
  orderRows,
  parseRatingRows,
  pickRatingRun,
  unhideCandidate,
  type Candidate,
  type RatingDiagnostic,
  type RatingRun,
} from './leaderboard/leaderboardApi';

/** Ключ токена API в localStorage (как в JobsPage). */
const TOKEN_STORAGE_KEY = 'zala.apiToken';

type Screen = 'rating' | 'manual' | 'matrix';

const readToken = (): string => {
  try {
    // eslint-disable-next-line @databricks/no-direct-storage -- токен вне React, как в JobsPage
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
};

/** Дата расчёта для шапки и раскрытия (справка, §3.8). */
const formatDate = (milliseconds: number): string => {
  if (!milliseconds) {
    return '—';
  }
  const date = new Date(milliseconds);
  return `${date.toLocaleDateString('ru-RU')} ${date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
};

/** Центрированное пустое состояние по правилу форка (CLAUDE.md). */
const CenteredEmpty = ({ title, description }: { title: string; description?: JSX.Element }) => (
  <div
    css={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100%',
      minHeight: 320,
      width: '100%',
      '& > div': {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
      },
    }}
  >
    <Empty title={title} description={description} />
  </div>
);

export const LeaderboardPage = (): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const token = useMemo(readToken, []);

  const [screen, setScreen] = useState<Screen>('rating');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [hiddenCandidates, setHiddenCandidates] = useState<Candidate[]>([]);
  const [manualOrder, setManualOrder] = useState<string[]>([]);
  const [ratingRun, setRatingRun] = useState<RatingRun | null>(null);
  const [rows, setRows] = useState<RatingTableRow[]>([]);
  const [diagnostics, setDiagnostics] = useState<RatingDiagnostic[]>([]);
  const [comparable, setComparable] = useState(true);
  const [ceiling, setCeiling] = useState(false);
  const [dataset, setDataset] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [showUnevaluated, setShowUnevaluated] = useState(false);
  const [recalcOpen, setRecalcOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [candidateList, hiddenList, manual, experiments] = await Promise.all([
        fetchCandidates(token),
        fetchHiddenCandidates(token).catch(() => []),
        fetchManualOrder(token),
        listExperiments().catch(() => []),
      ]);
      setCandidates(candidateList);
      setHiddenCandidates(hiddenList);
      setManualOrder(manual);

      const ratingExperimentId =
        experiments.find((item) => item.name === 'zala-rating')?.experimentId ??
        (await findRatingExperimentId());
      if (!ratingExperimentId) {
        setRatingRun(null);
        setRows([]);
        return;
      }

      const runs = await fetchRatingRuns(ratingExperimentId);
      const picked = pickRatingRun(runs);
      setDiagnostics(picked.diagnostics);
      if (!picked.run) {
        setRatingRun(null);
        setRows([]);
        return;
      }
      setRatingRun(picked.run);

      const runDataset = picked.run.tags['zala.rating.dataset'] ?? '';
      setDataset(runDataset);
      setCeiling(isCeilingSaturated(picked.run.metrics, picked.run.tags));

      const experimentIds = experiments.map((item) => item.experimentId);
      const [currentStamp, absolute] = await Promise.all([
        fetchCurrentJudgeStamp(experimentIds, ratingExperimentId).catch(() => ''),
        fetchAbsoluteMetrics(experimentIds, candidateList, runDataset).catch(() => new Map()),
      ]);
      setComparable(isComparable(picked.run.tags['zala.judge.stamp'] ?? '', currentStamp));

      // Строки — кандидаты реестра; метрика может прийти и именем модели
      // (старые раны), поэтому есть запасное сопоставление по модели.
      const collapsed = collapseDuplicates(candidateList);
      const byId = new Map(collapsed.map((item) => [item.candidate.id, item]));
      const byModel = new Map<string, (typeof collapsed)[number]>();
      collapsed.forEach((item) => {
        const model = String(item.candidate.config['model'] ?? '').split('/').pop()?.toLowerCase();
        if (model && !byModel.has(model)) {
          byModel.set(model, item);
        }
      });

      const parsed = parseRatingRows(picked.run.metrics, picked.run.tags).flatMap((rating) => {
        const key = rating.candidateId.toLowerCase();
        const collapsedRow = byId.get(rating.candidateId) ?? byModel.get(key);
        if (!collapsedRow) {
          return [];
        }
        const candidate = collapsedRow.candidate;
        // Ключ тега — id кандидата; старые раны кладут туда имя модели,
        // поэтому вторым заходом пробуем ключ метрики.
        const runIds = [...collapsedRow.ids, rating.candidateId]
          .map((key) => picked.run?.tags[`zala.matrix.run.${key}`])
          .filter((value): value is string => Boolean(value));
        const runsForCandidate = [...new Set(runIds)].map((runId) => ({ runId }));
        return [
          {
            candidateId: candidate.id,
            label: buildLabel(candidate, candidateList),
            records: collapsedRow.records,
            ids: collapsedRow.ids,
            rank: 0,
            rating: rating.value,
            ciLower: rating.ciLower,
            ciUpper: rating.ciUpper,
            absolute: absolute.get(candidate.id),
            runs: runsForCandidate,
            config: candidate.config,
            model: String(candidate.config['model'] ?? ''),
            dataset: runDataset,
          },
        ];
      });

      const ordered = orderRows(parsed, manual).map((row, index) => ({ ...row, rank: index + 1 }));
      setRows(ordered);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const ratedIds = useMemo(() => new Set(rows.map((row) => row.candidateId)), [rows]);
  const unevaluated = useMemo(
    () => candidates.filter((candidate) => !ratedIds.has(candidate.id)),
    [candidates, ratedIds],
  );

  const handleUnhide = async (candidateId: string) => {
    try {
      await unhideCandidate(candidateId, token);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const renderLegend = (): JSX.Element => (
    <div
      css={{
        padding: theme.spacing.sm,
        borderRadius: theme.borders.borderRadiusMd,
        background: theme.colors.backgroundSecondary,
        color: theme.colors.textSecondary,
      }}
    >
      <Typography.Text bold>Что за число.</Typography.Text>{' '}
      <Typography.Text>
        Сила Брэдли–Терри, 0…1, сумма по кандидатам = 1. Это доля вероятности выиграть у среднего
        соперника, не процент побед. Пример: 0.27 против 0.20 — это ≈57% на победу в паре. В
        колонке CI — 95% бутстрэп-интервал: чем он шире, тем меньше данных.
      </Typography.Text>
    </div>
  );

  const renderDiagnostics = (): JSX.Element | null => {
    if (diagnostics.length === 0) {
      return null;
    }
    return (
      <details>
        <summary css={{ cursor: 'pointer', color: theme.colors.textSecondary }}>
          {`Диагностика: ${diagnostics.length} ран эксперимента zala-rating не прошли проверку схемы`}
        </summary>
        <ul css={{ margin: `${theme.spacing.xs} 0 0 0`, color: theme.colors.textSecondary }}>
          {diagnostics.map((item) => (
            <li key={item.runId}>
              <span css={{ fontVariantNumeric: 'tabular-nums' }}>{item.runId.slice(0, 12)}</span>
              {` — ${item.reason}`}
            </li>
          ))}
        </ul>
      </details>
    );
  };

  const renderHidden = (): JSX.Element | null => {
    if (!showHidden) {
      return null;
    }
    return (
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
        <Typography.Title level={4} css={{ marginBottom: 0 }}>
          {`Скрытые кандидаты (${hiddenCandidates.length})`}
        </Typography.Title>
        {hiddenCandidates.length === 0 ? (
          <Typography.Text css={{ color: theme.colors.textSecondary }}>Скрытых нет.</Typography.Text>
        ) : (
          <Table noMinHeight>
            {hiddenCandidates.map((candidate) => (
              <TableRow key={candidate.id}>
                <TableCell css={{ flex: 3 }}>{candidate.displayName || candidate.id}</TableCell>
                <TableCell css={{ flex: 1, justifyContent: 'flex-end' }}>
                  <Button
                    componentId="zala.leaderboard.unhide"
                    onClick={() => void handleUnhide(candidate.id)}
                  >
                    Показать снова
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
      </div>
    );
  };

  const renderUnevaluated = (): JSX.Element | null => {
    if (!showUnevaluated) {
      return null;
    }
    return (
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
        <Typography.Title level={4} css={{ marginBottom: 0 }}>
          {`Не оценены (${unevaluated.length})`}
        </Typography.Title>
        <Typography.Text css={{ color: theme.colors.textSecondary }}>
          Нет прогонов в расчёте: кандидат заведён, но в матрицу не попал.
        </Typography.Text>
        <Table noMinHeight>
          {unevaluated.map((candidate) => (
            <TableRow key={candidate.id}>
              <TableCell css={{ flex: 3 }}>{buildLabel(candidate, candidates)}</TableCell>
            </TableRow>
          ))}
        </Table>
      </div>
    );
  };

  const renderRecalcPlaceholder = (): JSX.Element | null => {
    if (!recalcOpen) {
      return null;
    }
    return (
      <Alert
        type="info"
        componentId="zala.leaderboard.recalc.placeholder"
        message="Пересчёт рейтинга"
        description="Форма с выбором датасета, кандидатов, судей и оценкой вызовов подключается отдельным тикетом (T9)."
      />
    );
  };

  const renderRating = (): JSX.Element => {
    if (loading) {
      return <Spinner />;
    }
    if (rows.length === 0) {
      return (
        <CenteredEmpty
          title="Рейтинг не рассчитан"
          description={
            <Button componentId="zala.leaderboard.empty.recalc" onClick={() => setRecalcOpen(true)}>
              Пересчитать рейтинг
            </Button>
          }
        />
      );
    }
    if (rows.length < 2) {
      return (
        <>
          <Alert
            type="info"
            componentId="zala.leaderboard.empty.pair"
            message="Нужно ≥2 кандидата для сравнения"
            description="Пока рассчитан один кандидат: сила Брэдли–Терри не определена, абсолютные метрики показаны."
          />
          <RatingTable
            rows={rows}
            expandedId={expandedId}
            onToggle={(id) => setExpandedId((current) => (current === id ? null : id))}
            comparable={comparable}
            calculatedAt={formatDate(ratingRun?.startTime ?? 0)}
          />
        </>
      );
    }
    return (
      <>
        {renderLegend()}
        {!comparable && (
          <Alert
            type="warning"
            componentId="zala.leaderboard.incomparable_banner"
            message="Судья сменился — относительные метрики несравнимы с текущим судейством"
            description="Числа верны для своего судьи и остаются видимыми. Абсолютные метрики от смены судьи не зависят."
            action={
              <Button componentId="zala.leaderboard.incomparable_recalc" onClick={() => setRecalcOpen(true)}>
                Пересчитать
              </Button>
            }
          />
        )}
        {ceiling && (
          <Alert
            type="info"
            componentId="zala.leaderboard.ceiling_banner"
            message="Судья упёрся в потолок шкалы (медианы = 10, Δ самопредпочтения = 0)"
            description="Порядок держится только на попарных исходах — абсолютные метрики надёжнее."
          />
        )}
        <RatingTable
          rows={rows}
          expandedId={expandedId}
          onToggle={(id) => setExpandedId((current) => (current === id ? null : id))}
          comparable={comparable}
          calculatedAt={formatDate(ratingRun?.startTime ?? 0)}
        />
        <div css={{ display: 'flex', gap: theme.spacing.sm, alignItems: 'center' }}>
          <Button
            componentId="zala.leaderboard.unevaluated_toggle"
            onClick={() => setShowUnevaluated((value) => !value)}
          >
            {showUnevaluated ? 'Скрыть неоценённых' : `Показать неоценённых (${unevaluated.length})`}
          </Button>
          <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
            топ-5 выделен фоном, остальные — по порядку рейтинга
          </Typography.Text>
        </div>
      </>
    );
  };

  const renderPlaceholderTab = (title: string, ticket: string): JSX.Element => (
    <CenteredEmpty
      title={title}
      description={<Typography.Text>{`Вкладка подключается тикетом ${ticket}.`}</Typography.Text>}
    />
  );

  return (
    <div css={{ padding: theme.spacing.lg, display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}>
      <div css={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: theme.spacing.md, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={2} css={{ marginBottom: 0 }}>
            Лидерборд
          </Typography.Title>
          <Typography.Text css={{ color: theme.colors.textSecondary }}>
            {ratingRun
              ? `Кого брать под задачу и насколько верить числу. Расчёт от ${formatDate(ratingRun.startTime)}, датасет ${dataset}, судей ${(ratingRun.tags['zala.matrix.judges'] ?? '').split(',').filter(Boolean).length}.`
              : 'Кого брать под задачу и насколько верить числу.'}
          </Typography.Text>
        </div>
        <div css={{ display: 'flex', gap: theme.spacing.sm }}>
          <Button componentId="zala.leaderboard.hidden_toggle" onClick={() => setShowHidden((value) => !value)}>
            {`Скрытые (${hiddenCandidates.length})`}
          </Button>
          <Button componentId="zala.leaderboard.recalc" type="primary" onClick={() => setRecalcOpen((value) => !value)}>
            Пересчитать рейтинг
          </Button>
        </div>
      </div>

      {renderRecalcPlaceholder()}

      <div css={{ display: 'flex', gap: theme.spacing.xs }}>
        <Button
          componentId="zala.leaderboard.tab.rating"
          type={screen === 'rating' ? 'primary' : 'tertiary'}
          onClick={() => setScreen('rating')}
        >
          Рейтинг
        </Button>
        <Button
          componentId="zala.leaderboard.tab.manual"
          type={screen === 'manual' ? 'primary' : 'tertiary'}
          onClick={() => setScreen('manual')}
        >
          Ручной топ
        </Button>
        <Button
          componentId="zala.leaderboard.tab.matrix"
          type={screen === 'matrix' ? 'primary' : 'tertiary'}
          onClick={() => setScreen('matrix')}
        >
          Кандидат × датасет
        </Button>
      </div>

      {error && <Alert type="error" componentId="zala.leaderboard.error" message={error} />}

      {screen === 'rating' && renderRating()}
      {screen === 'manual' && renderPlaceholderTab('Ручной топ', 'T7')}
      {screen === 'matrix' && renderPlaceholderTab('Кандидат × датасет', 'T8')}

      {renderHidden()}
      {renderUnevaluated()}
      {renderDiagnostics()}
    </div>
  );
};

export default LeaderboardPage;
