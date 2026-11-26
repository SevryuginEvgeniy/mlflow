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
  Input,
  Modal,
  SimpleSelect,
  SimpleSelectOption,
  Spinner,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { normalizeModelName, searchZalaRuns, type ZalaRunSummary } from './api';
import { ZalaApiError, getApiBase, listExperiments } from './jobsApi';
import HiddenBlock, { fetchHiddenDetailed, type HiddenCandidate } from './leaderboard/HiddenBlock';
import JudgesMatrixTab from './leaderboard/JudgesMatrixTab';
import ManualRankTab from './leaderboard/ManualRankTab';
import MatrixTab from './leaderboard/MatrixTab';
import RecalcForm from './leaderboard/RecalcForm';
import RatingTable, { type RatingTableRow } from './leaderboard/RatingTable';
import {
  buildLabel,
  buildRatingRows,
  fetchDatasetNames,
  fetchAbsoluteMetrics,
  fetchCandidates,
  fetchCurrentJudgeStamp,
  fetchManualOrder,
  fetchRatingRuns,
  findRatingExperimentId,
  formatNumber,
  hasJudgeArtifacts,
  hasSelfPreference,
  isCeilingSaturated,
  isComparable,
  isDatasetAvailable,
  orderRows,
  parseRatingRows,
  parseSelfPreference,
  pickRatingRun,
  toNumber,
  type Candidate,
  type RatingDiagnostic,
  type RatingRun,
} from './leaderboard/leaderboardApi';

/** Ключ токена API в localStorage (как в JobsPage). */
const TOKEN_STORAGE_KEY = 'zala.apiToken';

type Screen = 'rating' | 'manual' | 'matrix' | 'judges';

/** Матрица судей N×N: `cell[кандидат][судья]` — медиана оценок судьи. */
interface JudgeMatrix {
  judges: string[];
  models: string[];
  cell: Record<string, Record<string, number>>;
}

/**
 * Кеш артефактов судей по `run_id` в пределах сессии.
 *
 * Запросов столько же, сколько кандидатов; при пустом корне артефактов это
 * N×404 на каждое открытие вкладки. Кешируем промис, а не текст: повторное
 * открытие не ходит в сеть, а неудача тоже запоминается.
 */
const judgeArtifactCache = new Map<string, Promise<string | null>>();

/** Текст `judge_calls.jsonl` прогона (null — артефакта нет). */
const fetchJudgeCalls = (runId: string): Promise<string | null> => {
  const cached = judgeArtifactCache.get(runId);
  if (cached) {
    return cached;
  }
  const request = fetch(`/get-artifact?run_uuid=${encodeURIComponent(runId)}&path=judge_calls.jsonl`)
    .then((response) => (response.ok ? response.text() : null))
    .catch(() => null);
  judgeArtifactCache.set(runId, request);
  return request;
};

/** Медиана набора (пустой набор — `undefined`). */
const median = (values: number[]): number | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
};

/**
 * Матрица судей из артефактов `judge_calls.jsonl` прогонов расчёта.
 *
 * Ячейки в метрики не публикуются — они лежат в артефакте прогона каждого
 * кандидата (так же читала прежняя страница). `model` в вызове — это
 * СУДЬЯ, кандидат берётся из прогона, чей артефакт читается; значение —
 * медиана по сэмплам.
 */
const loadJudgeMatrix = async (run: RatingRun): Promise<JudgeMatrix> => {
  const runByModel = new Map<string, string>();
  Object.entries(run.tags).forEach(([key, value]) => {
    if (key.startsWith('zala.matrix.run.')) {
      runByModel.set(key.slice('zala.matrix.run.'.length), value);
    }
  });
  const judges = (run.tags['zala.matrix.judges'] ?? '').split(',').filter(Boolean);
  if (runByModel.size === 0 || judges.length === 0) {
    return { judges: [], models: [], cell: {} };
  }
  const cell: Record<string, Record<string, number>> = {};
  await Promise.all(
    [...runByModel.entries()].map(async ([candidate, runId]) => {
      // Артефакты отдаёт MLflow (тот же origin), а не zalabench-api.
      const text = await fetchJudgeCalls(runId);
      if (text === null) {
        return;
      }
      const scores = new Map<string, number[]>();
      text.split(String.fromCharCode(10)).forEach((line) => {
        if (!line.trim()) {
          return;
        }
        try {
          const call = JSON.parse(line) as {
            kind?: string;
            model?: string;
            verdict?: { score?: unknown };
          };
          if (call.kind !== 'single') {
            return;
          }
          const judge = normalizeModelName(call.model);
          const score = toNumber(call.verdict?.score);
          if (!judge || score === undefined) {
            return;
          }
          const bucket = scores.get(judge) ?? [];
          bucket.push(score);
          scores.set(judge, bucket);
        } catch {
          // битая строка аудита не ломает матрицу
        }
      });
      scores.forEach((values, judge) => {
        const value = median(values);
        if (value !== undefined) {
          cell[candidate] = cell[candidate] ?? {};
          cell[candidate][judge] = value;
        }
      });
    }),
  );
  const models = (run.tags['zala.matrix.models'] ?? '').split(',').filter(Boolean);
  // Столбцы — только судьи, у которых есть вызовы (иначе пустые колонки).
  const used = new Set(Object.values(cell).flatMap((row) => Object.keys(row)));
  return { judges: judges.filter((judge) => used.has(judge)), models, cell };
};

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
  const [experiment, setExperiment] = useState('');
  const [periodDays, setPeriodDays] = useState('all');
  const [experiments, setExperiments] = useState<Array<{ name: string; experimentId: string }>>([]);
  const [workRuns, setWorkRuns] = useState<ZalaRunSummary[]>([]);
  const [judgesAvailable, setJudgesAvailable] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addModel, setAddModel] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [addSaving, setAddSaving] = useState(false);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [hiddenCandidates, setHiddenCandidates] = useState<HiddenCandidate[]>([]);
  const [manualOrder, setManualOrder] = useState<string[]>([]);
  const [ratingRun, setRatingRun] = useState<RatingRun | null>(null);
  const [rows, setRows] = useState<RatingTableRow[]>([]);
  const [diagnostics, setDiagnostics] = useState<RatingDiagnostic[]>([]);
  const [comparable, setComparable] = useState(true);
  const [ceiling, setCeiling] = useState(false);
  const [dataset, setDataset] = useState('');
  const [datasetMissing, setDatasetMissing] = useState(false);
  const [selfPreference, setSelfPreference] = useState<Map<string, number>>(new Map());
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
        fetchHiddenDetailed(token).catch(() => []),
        fetchManualOrder(token),
        listExperiments().catch(() => []),
      ]);
      setCandidates(candidateList);
      setHiddenCandidates(hiddenList);
      setManualOrder(manual);
      setExperiments(experiments);

      // Фильтры страницы действуют на прогоны и матрицу, но не на выбор
      // рана рейтинга (§3.5): ран рейтинга лежит в своём эксперименте.
      // Матрица — основной контент и без валидного расчёта (§3.11), поэтому
      // прогоны выборки грузятся до выхода по «нет рана».
      const experimentIds = experiments.map((item) => item.experimentId);
      const since = periodDays === 'all' ? 0 : Date.now() - Number(periodDays) * 86_400_000;
      const filteredIds = experiment ? [experiment] : experimentIds;
      const page = filteredIds.length > 0 ? await searchZalaRuns(filteredIds, { limit: 200 }) : { runs: [] };
      const filteredRuns = page.runs.filter((run) => run.startTime >= since);
      setWorkRuns(filteredRuns);

      const ratingExperimentId =
        experiments.find((item) => item.name === 'zala-rating')?.experimentId ?? (await findRatingExperimentId());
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
      const selfPreferenceMap = parseSelfPreference(picked.run.metrics, picked.run.tags);
      setSelfPreference(selfPreferenceMap);
      const knownDatasets = await fetchDatasetNames(token).catch(() => []);
      setDatasetMissing(!isDatasetAvailable(runDataset, knownDatasets));

      const [currentStamp, absolute, judgeArtifacts] = await Promise.all([
        fetchCurrentJudgeStamp(experimentIds, ratingExperimentId).catch(() => ''),
        fetchAbsoluteMetrics(experimentIds, candidateList, runDataset, filteredRuns).catch(() => new Map()),
        hasJudgeArtifacts(picked.run).catch(() => false),
      ]);
      setJudgesAvailable(judgeArtifacts);
      setComparable(isComparable(picked.run.tags['zala.judge.stamp'] ?? '', currentStamp));

      const parsed = parseRatingRows(picked.run.metrics, picked.run.tags);
      const built = buildRatingRows(parsed, candidateList, picked.run, absolute).map((row) => ({
        ...row,
        rank: 0,
        dataset: runDataset,
        selfPreference: selfPreferenceMap.get(row.candidateId),
      }));
      const ordered = orderRows(built, manual).map((row, index) => ({ ...row, rank: index + 1 }));
      setRows(ordered);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [experiment, periodDays, token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (screen === 'judges' && !judgesAvailable) {
      setScreen('rating');
    }
  }, [judgesAvailable, screen]);


  const ratedIds = useMemo(() => new Set(rows.map((row) => row.candidateId)), [rows]);
  const unevaluated = useMemo(
    () => candidates.filter((candidate) => !ratedIds.has(candidate.id)),
    [candidates, ratedIds],
  );

  // Форма пересчёта по умолчанию отмечает только оценённых (§3.10, B-172).
  const evaluated = useMemo(
    () => candidates.filter((candidate) => ratedIds.has(candidate.id)),
    [candidates, ratedIds],
  );

  const submitCandidate = async () => {
    setAddError(null);
    if (!addName.trim() || !addModel.trim()) {
      setAddError('Нужны имя и модель');
      return;
    }
    setAddSaving(true);
    try {
      const response = await fetch(`${getApiBase()}/candidates`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'X-Zala-Token': token } : {}),
        },
        body: JSON.stringify({
          display_name: addName.trim(),
          config: { model: addModel.trim(), knobs: {}, quantization: 'none' },
        }),
      });
      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const payload = await response.json();
          if (typeof payload?.detail === 'string') {
            detail = payload.detail;
          }
        } catch {
          // тело не JSON — оставляем код
        }
        throw new ZalaApiError(detail, response.status);
      }
      setAddOpen(false);
      setAddName('');
      setAddModel('');
      await load();
    } catch (caught) {
      setAddError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setAddSaving(false);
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
        Сила Брэдли–Терри, 0…1, сумма по кандидатам = 1. Это доля вероятности выиграть у среднего соперника, не процент
        побед. Пример: 0.27 против 0.20 — это ≈57% на победу в паре. В колонке CI — 95% бутстрэп-интервал: чем он шире,
        тем меньше данных.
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
    return <HiddenBlock token={token} onChanged={() => void load()} />;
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
              <TableCell css={{ flex: 2, color: theme.colors.textSecondary }}>
                {dataset ? `нет прогонов на ${dataset}` : 'нет прогонов'}
              </TableCell>
              <TableCell css={{ flex: 1, justifyContent: 'flex-end' }}>
                <Button
                  componentId="zala.leaderboard.unevaluated.run"
                  onClick={() => {
                    const model = encodeURIComponent(String(candidate.config['model'] ?? ''));
                    window.location.hash = `#/zala?model=${model}&dataset=${encodeURIComponent(dataset)}`;
                  }}
                >
                  Поставить прогон
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </Table>
      </div>
    );
  };

  const renderRecalc = (): JSX.Element | null => {
    if (!recalcOpen) {
      return null;
    }
    return (
      <RecalcForm
        token={token}
        candidates={evaluated}
        defaultDataset={dataset}
        onStarted={() => void load()}
        onClose={() => setRecalcOpen(false)}
      />
    );
  };

  const renderMatrix = (): JSX.Element => (
    <MatrixTab
      candidates={candidates}
      hiddenCount={hiddenCandidates.length}
      manualOrder={manualOrder}
      ratingOrder={rows.map((row) => row.candidateId)}
      runs={workRuns}
      onShowHidden={() => setShowHidden(true)}
    />
  );

  const renderRating = (): JSX.Element => {
    if (loading) {
      return <Spinner />;
    }
    // Легенда объясняет число и нужна в любом состоянии, включая пустое (B-174, B-175).
    return (
      <>
        {renderLegend()}
        {renderRatingBody()}
      </>
    );
  };

  const renderRatingBody = (): JSX.Element => {
    if (rows.length === 0 && candidates.length === 0 && hiddenCandidates.length > 0) {
      // Скрыты все кандидаты — пустое состояние с выходом в блок скрытых (§3.7, E6).
      return (
        <CenteredEmpty
          title="Все кандидаты скрыты"
          description={
            <Button componentId="zala.leaderboard.empty.show_hidden" onClick={() => setShowHidden(true)}>
              Показать скрытых
            </Button>
          }
        />
      );
    }
    if (rows.length === 0) {
      // Матрица — основной контент и без расчёта, поэтому идёт ниже (§3.11, B-170).
      return (
        <>
          <CenteredEmpty
            title="Рейтинг не рассчитан"
            description={
              // PREPROD-P6: тот же гейт, что у кнопки в шапке — иначе пустое
              // состояние остаётся вторым входом в пересчёт без кандидатов.
              <Button
                componentId="zala.leaderboard.empty.recalc"
                onClick={() => setRecalcOpen(true)}
                disabled={candidates.length === 0}
              >
                Пересчитать рейтинг
              </Button>
            }
          />
          {renderMatrix()}
        </>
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
            showSelfPreference={hasSelfPreference(selfPreference)}
          />
        </>
      );
    }
    return (
      <>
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
          showSelfPreference={hasSelfPreference(selfPreference)}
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


  return (
    <div css={{ padding: theme.spacing.lg, display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}>
      <div
        css={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: theme.spacing.md,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <Typography.Title level={2} css={{ marginBottom: 0 }}>
            Лидерборд
          </Typography.Title>
          <Typography.Text css={{ color: theme.colors.textSecondary }}>
            {ratingRun
              ? `Кого брать под задачу и насколько верить числу. Расчёт от ${formatDate(ratingRun.startTime)}, датасет ${dataset}${datasetMissing ? ' (датасет недоступен)' : ''}, судей ${(ratingRun.tags['zala.matrix.judges'] ?? '').split(',').filter(Boolean).length}.`
              : 'Кого брать под задачу и насколько верить числу.'}
          </Typography.Text>
        </div>
        <div css={{ display: 'flex', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
          <Button componentId="zala.leaderboard.add" onClick={() => setAddOpen(true)}>
            + Добавить кандидата
          </Button>
          <Button
            componentId="zala.leaderboard.export"
            onClick={() => {
              window.location.href = `${getApiBase()}/candidates/export.yaml`;
            }}
          >
            Экспорт YAML
          </Button>
          <Button componentId="zala.leaderboard.hidden_toggle" onClick={() => setShowHidden((value) => !value)}>
            {`Скрытые (${hiddenCandidates.length})`}
          </Button>
          {/* P6: пересчёт без кандидатов — тупик: форма открывается, но
              запускать нечего. Блокируем кнопку и говорим, что делать. */}
          <Button
            componentId="zala.leaderboard.recalc"
            type="primary"
            disabled={candidates.length === 0}
            onClick={() => setRecalcOpen((value) => !value)}
          >
            Пересчитать рейтинг
          </Button>
          {candidates.length === 0 ? (
            <div data-component-id="zala.leaderboard.recalc_hint">
              <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
                нет оценённых кандидатов — сначала прогоните судью
              </Typography.Text>
            </div>
          ) : null}
        </div>
      </div>

      {renderRecalc()}

      <div css={{ display: 'flex', gap: theme.spacing.sm, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <Typography.Text size="sm">Эксперимент</Typography.Text>
          <SimpleSelect
            id="zala-leaderboard-experiment"
            componentId="zala.leaderboard.filter.experiment"
            value={experiment}
            onChange={({ target }) => setExperiment(target.value ?? '')}
          >
            <SimpleSelectOption value="">Все</SimpleSelectOption>
            {experiments.map((item) => (
              <SimpleSelectOption key={item.experimentId} value={item.experimentId}>
                {item.name}
              </SimpleSelectOption>
            ))}
          </SimpleSelect>
        </div>
        <div>
          <Typography.Text size="sm">Период</Typography.Text>
          <SimpleSelect
            id="zala-leaderboard-period"
            componentId="zala.leaderboard.filter.period"
            value={periodDays}
            onChange={({ target }) => setPeriodDays(target.value ?? 'all')}
          >
            <SimpleSelectOption value="all">Весь период</SimpleSelectOption>
            <SimpleSelectOption value="7">7 дней</SimpleSelectOption>
            <SimpleSelectOption value="30">30 дней</SimpleSelectOption>
          </SimpleSelect>
        </div>
        <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
          {`прогонов в выборке: ${workRuns.length}`}
        </Typography.Text>
        <Button componentId="zala.leaderboard.reload" onClick={() => void load()}>
          Обновить
        </Button>
      </div>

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
        {judgesAvailable && (
          <Button
            componentId="zala.leaderboard.tab.judges"
            type={screen === 'judges' ? 'primary' : 'tertiary'}
            onClick={() => setScreen('judges')}
          >
            Матрица судей
          </Button>
        )}
      </div>

      {error && <Alert type="error" componentId="zala.leaderboard.error" message={error} />}

      {screen === 'rating' && renderRating()}
      {screen === 'manual' && (
        <ManualRankTab
          token={token}
          autoRows={rows.map((row) => ({ candidateId: row.candidateId, label: row.label, rank: row.rank }))}
          onChanged={() => void load()}
        />
      )}
      {screen === 'matrix' && renderMatrix()}
      {screen === 'judges' && judgesAvailable && ratingRun && <JudgesMatrixTab run={ratingRun} />}

      {renderHidden()}
      {renderUnevaluated()}
      {renderDiagnostics()}

      <Modal
        componentId="zala.leaderboard.add.modal"
        title="Новый кандидат"
        visible={addOpen}
        onCancel={() => setAddOpen(false)}
        onOk={() => void submitCandidate()}
        okText="Добавить"
        okButtonProps={{ loading: addSaving }}
        cancelText="Отмена"
      >
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
          <Typography.Text>Имя кандидата</Typography.Text>
          <Input
            componentId="zala.leaderboard.add.name"
            value={addName}
            onChange={(event) => setAddName(event.target.value)}
          />
          <Typography.Text>Модель (алиас кластера)</Typography.Text>
          <Input
            componentId="zala.leaderboard.add.model"
            value={addModel}
            onChange={(event) => setAddModel(event.target.value)}
          />
          {addError && <Alert type="error" componentId="zala.leaderboard.add.error" message={addError} />}
        </div>
      </Modal>
    </div>
  );
};

export default LeaderboardPage;
