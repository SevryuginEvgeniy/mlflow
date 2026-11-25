/**
 * T9 (#40) — форма пересчёта рейтинга (спека §3.10, Q27, Q39).
 *
 * Одна форма, всё на виду: датасет → кандидаты → судьи → сэмплы → оценка
 * вызовов и времени → «Запустить». Оценка считается на клиенте по формуле
 * §3.10 (`кандидаты × судьи × сэмплы + кандидаты × сэмплы`) и пересчитывается
 * при смене любого поля. Время — только из истории (`GET /estimate`,
 * `source === 'history'`); истории нет — честно «неизвестно», а не выдуманное
 * число. Больше 200 вызовов — запуск требует явной галочки (Q39).
 *
 * Запуск ставит matrix-job (`POST /rating/recalc`), прогресс читается по
 * `GET /rating/recalc/{job_id}` («этап k из N» и счётчик вызовов), отмена —
 * `POST .../cancel` (каскад на сервере). Пока расчёт идёт, кнопка disabled;
 * 409 показывается текстом и подхватывает идущий job — в том числе после
 * перезагрузки страницы, поэтому идущий расчёт ищется ещё и в очереди.
 *
 * Вёрстка — компоненты DuBois; кастом (полоса прогресса) — только через
 * `css`-проп с токенами темы, без пикселей.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Progress,
  SimpleSelect,
  SimpleSelectOption,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import { listDatasets, type ZalaDatasetSummary } from '../datasetsApi';
import { ZalaApiError, formatValidationDetail, getApiBase, listJobs, listModels } from '../jobsApi';
import { computeCalls, type Candidate } from './leaderboardApi';

/** Минимум кандидатов для сравнения (E20). */
export const MIN_CANDIDATES = 2;
/** Минимум сэмплов на вызов (E21). */
export const MIN_SAMPLES = 5;
/** Сэмплов по умолчанию (§3.10). */
export const DEFAULT_SAMPLES = 40;
/** Порог, после которого запуск требует подтверждения (Q39). */
export const CONFIRM_THRESHOLD = 200;
/** Период опроса прогресса, мс. */
export const POLL_INTERVAL_MS = 2000;
/** Задержка запроса оценки, мс (не дёргаем сервис на каждый символ). */
export const ESTIMATE_DEBOUNCE_MS = 500;
/** Таск генераций матрицы (контракт T5, §3.10). */
export const MATRIX_TASK = 'math_notools';
/** Имя служебного job'а расчёта в очереди. */
export const MATRIX_JOB_TASK_NAME = 'matrix';

/** Статусы, после которых опрос прогресса прекращается. */
const TERMINAL_STATUSES = ['done', 'failed', 'cancelled', 'partial'];

/** Прогресс расчёта (ответ `GET /rating/recalc/{job_id}`). */
export interface RecalcProgress {
  status: string;
  stage: string;
  done: number;
  total: number | null;
  error: string | null;
}

/** Оценка длительности по истории (`GET /estimate`). */
interface RecalcEstimate {
  minutes: number;
  source: 'history' | 'fallback';
}

export interface RecalcFormProps {
  /** Сервисный токен (`X-Zala-Token`). */
  token: string;
  /** Видимые оценённые кандидаты — по умолчанию отмечены все (§3.10). */
  candidates: Candidate[];
  /** Датасет последнего расчёта — значение по умолчанию (§3.10). */
  defaultDataset?: string;
  /** Job поставлен — страница может запомнить его для своих нужд. */
  onStarted?: (jobId: string) => void;
  /** Закрыть форму. */
  onClose?: () => void;
}

const authHeaders = (token: string): Record<string, string> => (token ? { 'X-Zala-Token': token } : {});

/** Текст ошибки из `detail` ответа (FastAPI) или HTTP-статус. */
const errorText = async (response: Response): Promise<string> => {
  try {
    const payload = (await response.json()) as { detail?: unknown };
    if (typeof payload.detail === 'string') {
      return payload.detail;
    }
    if (Array.isArray(payload.detail)) {
      // D7-AW: 422 — loc + msg, как в jobsApi, а не JSON.stringify.
      return formatValidationDetail(payload.detail);
    }
    if (payload.detail !== undefined) {
      return JSON.stringify(payload.detail);
    }
  } catch {
    // Тело не JSON — остаётся статус.
  }
  return `HTTP ${response.status}`;
};

/** Постановка расчёта; 409 несёт текст «расчёт уже идёт: <job_id>». */
const startRecalc = async (
  token: string,
  body: { dataset: string; candidate_ids: string[]; judge_models: string[]; samples: number },
): Promise<string> => {
  const response = await fetch(`${getApiBase()}/rating/recalc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new ZalaApiError(await errorText(response), response.status);
  }
  const payload = (await response.json()) as { job_id?: string };
  return String(payload.job_id ?? '');
};

/** Прогресс расчёта. */
const fetchProgress = async (token: string, jobId: string): Promise<RecalcProgress> => {
  const response = await fetch(`${getApiBase()}/rating/recalc/${encodeURIComponent(jobId)}`, {
    headers: authHeaders(token),
  });
  if (!response.ok) {
    throw new ZalaApiError(await errorText(response), response.status);
  }
  const payload = (await response.json()) as Partial<RecalcProgress>;
  return {
    status: String(payload.status ?? ''),
    stage: String(payload.stage ?? ''),
    done: Number(payload.done ?? 0),
    total: payload.total === null || payload.total === undefined ? null : Number(payload.total),
    error: payload.error ?? null,
  };
};

/** Отмена расчёта (каскад — на сервере). */
const cancelRecalc = async (token: string, jobId: string): Promise<void> => {
  const response = await fetch(`${getApiBase()}/rating/recalc/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  if (!response.ok) {
    throw new ZalaApiError(await errorText(response), response.status);
  }
};

/** Оценка длительности по истории; `source === 'fallback'` — истории нет. */
const estimateRecalc = async (
  task: string,
  model: string,
  samples: number,
  dataset: string,
): Promise<RecalcEstimate> => {
  const params = new URLSearchParams({ task, model, samples: String(samples), dataset });
  const response = await fetch(`${getApiBase()}/estimate?${params.toString()}`);
  if (!response.ok) {
    throw new ZalaApiError(await errorText(response), response.status);
  }
  const payload = (await response.json()) as Partial<RecalcEstimate>;
  return {
    minutes: Number(payload.minutes ?? 0),
    source: payload.source === 'history' ? 'history' : 'fallback',
  };
};

/** Минуты в «1 ч 25 мин» / «12 мин». */
const formatMinutes = (minutes: number): string => {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) {
    return `${whole} мин`;
  }
  return `${Math.floor(whole / 60)} ч ${whole % 60} мин`;
};

export const RecalcForm = ({ token, candidates, defaultDataset, onStarted, onClose }: RecalcFormProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();

  const [datasets, setDatasets] = useState<ZalaDatasetSummary[]>([]);
  const [judges, setJudges] = useState<string[]>([]);
  const [dataset, setDataset] = useState(defaultDataset ?? '');
  const [selectedCandidates, setSelectedCandidates] = useState<string[]>(() =>
    candidates.map((candidate) => candidate.id),
  );
  const [selectedJudges, setSelectedJudges] = useState<string[]>([]);
  const [samples, setSamples] = useState(String(DEFAULT_SAMPLES));
  const [confirmed, setConfirmed] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<RecalcProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Заголовок ошибки: «Запуск не удался» — только для постановки; у отмены
  // по 409 он нейтральный (D7-AW).
  const [errorTitle, setErrorTitle] = useState('Запуск не удался');
  const [submitting, setSubmitting] = useState(false);
  const [estimate, setEstimate] = useState<RecalcEstimate | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);
  const [estimateError, setEstimateError] = useState<string | null>(null);

  // Кандидаты могут прийти позже открытия формы (страница ещё грузится):
  // доотмечаем новых, ручной выбор не трогаем (B-172).
  useEffect(() => {
    setSelectedCandidates((current) => {
      const known = new Set(current);
      const added = candidates.map((candidate) => candidate.id).filter((id) => !known.has(id));
      return added.length === 0 ? current : [...current, ...added];
    });
  }, [candidates]);

  // Справочники: датасеты реестра и текущий набор судей (`GET /models`).
  useEffect(() => {
    let cancelled = false;
    Promise.all([listDatasets(), listModels()])
      .then(([datasetList, models]) => {
        if (cancelled) {
          return;
        }
        setDatasets(datasetList);
        setJudges(models);
        setSelectedJudges(models);
        setDataset((current) => current || datasetList[0]?.name || '');
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Готовые componentId: линтер принимает в JSX только `param.componentId`,
  // а не шаблон с id (значение всё равно статично по смыслу — id из реестра).
  const candidateOptions = useMemo(
    () =>
      candidates.map((candidate) => ({
        ...candidate,
        componentId: `zala.leaderboard.recalc.candidate.${candidate.id}`,
      })),
    [candidates],
  );
  const judgeOptions = useMemo(
    () => judges.map((judge) => ({ judge, componentId: `zala.leaderboard.recalc.judge.${judge}` })),
    [judges],
  );

  const samplesValue = Number(samples);
  const samplesValid = Number.isInteger(samplesValue) && samplesValue >= MIN_SAMPLES;

  // Оценка вызовов — производная от полей, поэтому пересчитывается на каждом
  // рендере и не может «застыть» от прошлого выбора.
  const calls = useMemo(
    () => computeCalls(selectedCandidates.length, selectedJudges.length, samplesValid ? samplesValue : 0),
    [selectedCandidates.length, selectedJudges.length, samplesValid, samplesValue],
  );

  // Время — только по истории. Смена любого поля перезапускает запрос.
  useEffect(() => {
    let cancelled = false;
    setEstimate(null);
    setEstimateError(null);
    if (!dataset || !samplesValid || selectedCandidates.length === 0) {
      setEstimateLoading(false);
      return undefined;
    }
    const summary = datasets.find((item) => item.name === dataset);
    // Внешний датасет оценивается своим таском (task == dataset), локальный —
    // таском матрицы: иначе /estimate отвечает 422 и время «неизвестно».
    const task = summary?.kind === 'external' ? dataset : MATRIX_TASK;
    setEstimateLoading(true);
    const timer = window.setTimeout(() => {
      estimateRecalc(task, selectedCandidates[0], samplesValue, dataset)
        .then((result) => {
          if (!cancelled) {
            setEstimate(result);
          }
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            setEstimateError(e instanceof Error ? e.message : String(e));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setEstimateLoading(false);
          }
        });
    }, ESTIMATE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [dataset, datasets, selectedCandidates, selectedJudges, samplesValid, samplesValue]);

  /**
   * Подхватить идущий расчёт из очереди (после перезагрузки или 409).
   * Возвращает найденный job_id или `null`, если очередь его уже не видит.
   */
  const refreshActive = useCallback(async (): Promise<string | null> => {
    try {
      const [running, pending] = await Promise.all([
        listJobs({ status: 'running', limit: 50 }),
        listJobs({ status: 'pending', limit: 50 }),
      ]);
      const found = [...running.jobs, ...pending.jobs].find((job) => job.taskName === MATRIX_JOB_TASK_NAME);
      if (found) {
        setJobId(found.jobId);
        return found.jobId;
      }
    } catch {
      // Очередь недоступна — не блокируем форму, 409 покажет сервис.
    }
    return null;
  }, []);

  useEffect(() => {
    void refreshActive();
  }, [refreshActive]);

  // Опрос прогресса, пока job не терминален.
  useEffect(() => {
    if (!jobId) {
      return undefined;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const next = await fetchProgress(token, jobId);
        if (cancelled) {
          return;
        }
        setProgress(next);
        if (TERMINAL_STATUSES.includes(next.status)) {
          window.clearInterval(timer);
        }
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    };
    const timer = window.setInterval(() => void tick(), POLL_INTERVAL_MS);
    void tick();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [jobId, token]);

  const toggleCandidate = (candidateId: string, checked: boolean) => {
    setSelectedCandidates((current) =>
      checked ? [...current, candidateId] : current.filter((id) => id !== candidateId),
    );
  };

  const toggleJudge = (judge: string, checked: boolean) => {
    setSelectedJudges((current) => (checked ? [...current, judge] : current.filter((item) => item !== judge)));
  };

  const needsConfirm = calls > CONFIRM_THRESHOLD;
  // Терминальный расчёт больше не блокирует запуск: прогресс остаётся на
  // экране, но кнопка «Запустить» снова доступна.
  const finished = progress !== null && TERMINAL_STATUSES.includes(progress.status);
  const active = jobId !== null && !finished;
  const canStart =
    !active &&
    !submitting &&
    dataset !== '' &&
    selectedCandidates.length >= MIN_CANDIDATES &&
    selectedJudges.length > 0 &&
    samplesValid &&
    (!needsConfirm || confirmed);

  const onSubmit = useCallback(async () => {
    if (!canStart) {
      return;
    }
    setSubmitting(true);
    setError(null);
    setErrorTitle('Запуск не удался');
    try {
      const created = await startRecalc(token, {
        dataset,
        candidate_ids: selectedCandidates,
        judge_models: selectedJudges,
        samples: samplesValue,
      });
      setJobId(created);
      setProgress(null);
      onStarted?.(created);
    } catch (e: unknown) {
      if (e instanceof ZalaApiError && e.status === 409) {
        setError(e.message);
        await refreshActive();
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSubmitting(false);
    }
  }, [canStart, dataset, onStarted, refreshActive, samplesValue, selectedCandidates, selectedJudges, token]);

  const onCancel = useCallback(async () => {
    if (!jobId) {
      return;
    }
    setError(null);
    setErrorTitle('Запуск не удался');
    try {
      await cancelRecalc(token, jobId);
      setProgress(await fetchProgress(token, jobId));
    } catch (e: unknown) {
      if (e instanceof ZalaApiError && e.status === 409) {
        // D7-AW: 409 — расчёт уже завершён/отменён или строку держит чужая
        // транзакция. Это не сбой запуска: нейтральный текст и перечитать
        // состояние, иначе форма залипает на устаревшем job.
        setErrorTitle('Состояние расчёта изменилось');
        setError('Расчёт уже завершён или его состояние изменилось — обновили данные очереди.');
        const activeJobId = await refreshActive();
        if (!activeJobId) {
          // Очередь расчёт уже не показывает — читаем прогресс напрямую,
          // чтобы кнопка «Запустить» разблокировалась.
          try {
            setProgress(await fetchProgress(token, jobId));
          } catch {
            // D7-AW: job уже не читается — снимаем его, иначе форма
            // залипнет на устаревшем jobId и «Запустить» останется disabled.
            setJobId(null);
            setProgress(null);
          }
        }
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    }
  }, [jobId, token, refreshActive]);

  const estimateText = (): string => {
    if (estimateLoading) {
      return 'считаем по истории…';
    }
    if (estimateError) {
      return 'неизвестно (оценка недоступна)';
    }
    if (!estimate) {
      return 'неизвестно';
    }
    if (estimate.source !== 'history') {
      return 'неизвестно (нет истории)';
    }
    return `≈ ${formatMinutes(estimate.minutes)}`;
  };

  const estimateSource = (): string => {
    if (estimateLoading) {
      return 'источник: история расчётов';
    }
    if (estimate?.source === 'history') {
      return 'источник: история прошлых расчётов';
    }
    return 'источник: истории нет — время не выдумываем';
  };

  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  return (
    <div
      data-component-id="zala.leaderboard.recalc.form"
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.borders.borderRadiusMd,
        backgroundColor: theme.colors.backgroundSecondary,
      }}
    >
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: theme.spacing.sm,
        }}
      >
        <Typography.Title level={4} css={{ marginBottom: 0 }}>
          Пересчёт рейтинга
        </Typography.Title>
        {onClose && (
          <Button componentId="zala.leaderboard.recalc.close" onClick={onClose}>
            Закрыть
          </Button>
        )}
      </div>

      <div
        css={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: theme.spacing.md,
        }}
      >
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">Датасет</Typography.Text>
          <SimpleSelect
            id="zala-recalc-dataset"
            componentId="zala.leaderboard.recalc.dataset"
            value={dataset}
            onChange={({ target }) => setDataset(target.value ?? '')}
          >
            {datasets.map((item) => (
              <SimpleSelectOption key={item.name} value={item.name}>
                {item.name}
              </SimpleSelectOption>
            ))}
          </SimpleSelect>
        </div>
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">{`Сэмплов на пару (мин. ${MIN_SAMPLES})`}</Typography.Text>
          <Input
            id="zala-recalc-samples"
            componentId="zala.leaderboard.recalc.samples"
            type="number"
            min={MIN_SAMPLES}
            value={samples}
            onChange={(event) => setSamples(event.target.value)}
          />
          {!samplesValid && (
            <Typography.Text size="sm" css={{ color: theme.colors.textValidationDanger }}>
              {`нужно целое ≥ ${MIN_SAMPLES}`}
            </Typography.Text>
          )}
        </div>
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">{`Кандидаты (${selectedCandidates.length} из ${candidates.length})`}</Typography.Text>
          <div
            css={{
              display: 'flex',
              flexDirection: 'column',
              gap: theme.spacing.xs,
              maxHeight: 240,
              overflowY: 'auto',
            }}
          >
            {candidateOptions.map((candidate) => (
              <Checkbox
                key={candidate.id}
                componentId={candidate.componentId}
                isChecked={selectedCandidates.includes(candidate.id)}
                onChange={(checked) => toggleCandidate(candidate.id, checked)}
              >
                {candidate.displayName || candidate.id}
              </Checkbox>
            ))}
          </div>
          {selectedCandidates.length < MIN_CANDIDATES && (
            <Typography.Text size="sm" css={{ color: theme.colors.textValidationDanger }}>
              {`нужно ≥ ${MIN_CANDIDATES} кандидата`}
            </Typography.Text>
          )}
        </div>
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          <Typography.Text size="sm">{`Судьи (${selectedJudges.length})`}</Typography.Text>
          <div
            css={{
              display: 'flex',
              flexDirection: 'column',
              gap: theme.spacing.xs,
              maxHeight: 240,
              overflowY: 'auto',
            }}
          >
            {judgeOptions.map((option) => (
              <Checkbox
                key={option.judge}
                componentId={option.componentId}
                isChecked={selectedJudges.includes(option.judge)}
                onChange={(checked) => toggleJudge(option.judge, checked)}
              >
                {option.judge}
              </Checkbox>
            ))}
          </div>
          {selectedJudges.length === 0 && (
            <Typography.Text size="sm" css={{ color: theme.colors.textValidationDanger }}>
              нужен хотя бы один судья
            </Typography.Text>
          )}
        </div>
      </div>

      <div
        data-component-id="zala.leaderboard.recalc.estimate"
        css={{
          display: 'flex',
          flexDirection: 'column',
          gap: theme.spacing.xs,
          padding: theme.spacing.sm,
          borderRadius: theme.borders.borderRadiusSm,
          backgroundColor: theme.colors.actionDisabledBackground,
        }}
      >
        <Typography.Text>
          {`Оценка: ${calls} вызовов модели (${selectedCandidates.length} кандидатов × ${selectedJudges.length} судей × ${samplesValid ? samplesValue : 0} сэмплов + ${selectedCandidates.length} × ${samplesValid ? samplesValue : 0} генераций)`}
        </Typography.Text>
        <Typography.Text>{`Время: ${estimateText()} · ${estimateSource()}`}</Typography.Text>
        {needsConfirm && (
          <Checkbox
            componentId="zala.leaderboard.recalc.confirm"
            isChecked={confirmed}
            onChange={(checked) => setConfirmed(checked)}
          >
            {`Больше ${CONFIRM_THRESHOLD} вызовов — подтверждаю стоимость`}
          </Checkbox>
        )}
      </div>

      {error && (
        <Alert componentId="zala.leaderboard.recalc.error" type="error" message={errorTitle} description={error} />
      )}

      <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm }}>
        <Button
          componentId="zala.leaderboard.recalc.start"
          type="primary"
          disabled={!canStart}
          onClick={() => void onSubmit()}
        >
          {submitting ? 'Запускаем…' : 'Запустить'}
        </Button>
        {active && (
          <Button componentId="zala.leaderboard.recalc.cancel" onClick={() => void onCancel()}>
            Отменить расчёт
          </Button>
        )}
        {active && (
          <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
            расчёт уже идёт — повторный запуск недоступен
          </Typography.Text>
        )}
      </div>

      {jobId && (
        <div
          data-component-id="zala.leaderboard.recalc.progress"
          css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}
        >
          <Typography.Text>{progress ? progress.stage : 'получаем состояние расчёта…'}</Typography.Text>
          <Progress.Root
            value={percent}
            css={{
              height: theme.spacing.sm,
              backgroundColor: theme.colors.border,
              borderRadius: theme.borders.borderRadiusSm,
              overflow: 'hidden',
            }}
          >
            <Progress.Indicator
              css={{ height: '100%', backgroundColor: theme.colors.actionPrimaryBackgroundDefault }}
            />
          </Progress.Root>
          <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
            {`готово вызовов: ${progress?.done ?? 0} из ${progress?.total ?? '—'}`}
          </Typography.Text>
          {progress?.error && (
            <Typography.Text size="sm" css={{ color: theme.colors.textValidationDanger }}>
              {progress.error}
            </Typography.Text>
          )}
        </div>
      )}

      {finished && progress && (
        <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
          {`расчёт завершён: ${progress.status}`}
        </Typography.Text>
      )}

      {!active && !submitting && (
        <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
          Запуск создаёт matrix-job: генерации кандидатов, затем судейство.
        </Typography.Text>
      )}
    </div>
  );
};

export default RecalcForm;
