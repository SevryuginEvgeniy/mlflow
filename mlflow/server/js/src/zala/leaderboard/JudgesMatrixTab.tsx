/**
 * T13 (#45) — вкладка «Матрица судей» (спека §3.5).
 *
 * Таблица «кандидат × судья» по артефактам `judge_calls.jsonl`: ячейка —
 * медиана оценок судьи по сэмплам кандидата, диагональ (самооценка)
 * подсвечена, справа — консенсус по судьям.
 *
 * Артефакт берётся по прогону КАНДИДАТА из тегов `zala.matrix.run.<кандидат>`
 * рана расчёта — у самого рана расчёта таких тегов нет. Ответы кешируются
 * по `run_id` в пределах сессии: запросов столько же, сколько кандидатов, а
 * при пустом корне артефактов это N×404 на каждое открытие вкладки.
 *
 * Вкладка видна только когда артефакты есть (проверка в каркасе,
 * `hasJudgeArtifacts`); здесь — ещё и честное пустое состояние.
 */
import { useEffect, useState } from 'react';
import {
  Spinner,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { normalizeModelName } from '../api';
import { formatNumber, toNumber, type RatingRun } from './leaderboardApi';

/** Матрица судей: `cell[кандидат][судья]` — медиана оценок. */
interface JudgeMatrix {
  judges: string[];
  models: string[];
  cell: Record<string, Record<string, number>>;
}

/** Кеш артефактов по `run_id` в пределах сессии (промис, а не текст). */
const artifactCache = new Map<string, Promise<string | null>>();

/** Текст `judge_calls.jsonl` прогона (null — артефакта нет). */
const fetchJudgeCalls = (runId: string): Promise<string | null> => {
  const cached = artifactCache.get(runId);
  if (cached) {
    return cached;
  }
  const request = fetch(`/get-artifact?run_uuid=${encodeURIComponent(runId)}&path=judge_calls.jsonl`)
    .then((response) => (response.ok ? response.text() : null))
    .catch(() => null);
  artifactCache.set(runId, request);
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
 * Матрица из артефактов: `model` в вызове — это СУДЬЯ, кандидат берётся из
 * прогона, чей артефакт читается.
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

export interface JudgesMatrixTabProps {
  /** Валидный ран расчёта: из него берутся кандидаты, судьи и прогоны. */
  run: RatingRun;
}

export const JudgesMatrixTab = ({ run }: JudgesMatrixTabProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const [matrix, setMatrix] = useState<JudgeMatrix>({ judges: [], models: [], cell: {} });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadJudgeMatrix(run)
      .then((loaded) => {
        if (!cancelled) {
          setMatrix(loaded);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMatrix({ judges: [], models: [], cell: {} });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [run]);

  if (loading) {
    return <Spinner />;
  }
  if (matrix.models.length === 0) {
    return (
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
        <Typography.Text css={{ color: theme.colors.textSecondary }}>
          Матрица судей не посчитана: у прогонов расчёта нет артефактов судей.
        </Typography.Text>
      </div>
    );
  }

  return (
    <Table scrollable noMinHeight>
      <TableRow isHeader>
        <TableHeader componentId="zala.leaderboard.judges_header" css={{ flex: 1.8 }}>
          Модель \ Судья
        </TableHeader>
        {matrix.judges.map((judge) => (
          <TableHeader key={judge} componentId="zala.leaderboard.judge_header" css={{ flex: 1 }}>
            {judge}
          </TableHeader>
        ))}
        <TableHeader componentId="zala.leaderboard.consensus_header" css={{ flex: 1 }}>
          Консенсус
        </TableHeader>
      </TableRow>
      {matrix.models.map((model) => {
        const values = matrix.judges
          .map((judge) => matrix.cell[model]?.[judge])
          .filter((value): value is number => value !== undefined);
        return (
          <TableRow key={model}>
            <TableCell css={{ flex: 1.8 }}>{model}</TableCell>
            {matrix.judges.map((judge) => {
              const value = matrix.cell[model]?.[judge];
              const diagonal = normalizeModelName(model) === normalizeModelName(judge);
              return (
                <TableCell
                  key={judge}
                  css={{
                    flex: 1,
                    ...(diagonal
                      ? {
                          background: theme.colors.backgroundSecondary,
                          fontWeight: theme.typography.typographyBoldFontWeight,
                        }
                      : {}),
                  }}
                >
                  {formatNumber(value)}
                </TableCell>
              );
            })}
            <TableCell css={{ flex: 1, fontWeight: theme.typography.typographyBoldFontWeight }}>
              {formatNumber(median(values))}
            </TableCell>
          </TableRow>
        );
      })}
    </Table>
  );
};

export default JudgesMatrixTab;
