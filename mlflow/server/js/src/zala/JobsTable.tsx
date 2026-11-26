/**
 * ZALABench — таблица очереди (Ф9, тикет T6).
 *
 * Презентационный компонент: данные, выделение, страница и колбэки приходят
 * пропсами, сеть живёт в `JobsPage`. Разметка и стили — на примитивах
 * `jobComposer/ui.tsx` и токенах `useTokens()`; хардкод-цветов нет.
 *
 * Состояния T-S1…T-S12 из спеки §5.6 достижимы из пропсов:
 * пусто/фильтр без результатов (`jobs` пуст + `filtersActive`), загрузка
 * (`loading`), ошибка загрузки (`loadError`), нет токена (`hasToken`),
 * группы (`expandedGroups`), работа/выделение/конец списка — данными и
 * `selection`/`page`/`total`. Ошибка действия — тост `actionError` (T-S11).
 *
 * `componentId` на `div` ставится как `data-component-id` (GOTCHAS п.201);
 * на компонентах дизайн-системы — пропсом. Динамические id собираются
 * заранее в `useMemo` (GOTCHAS п.202, п.209).
 */
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Button,
  Checkbox,
  ChevronDownIcon,
  ChevronRightIcon,
  DangerIcon,
  DropdownMenu,
  GenericSkeleton,
  SimpleSelect,
  SimpleSelectOption,
} from '@databricks/design-system';

import type { ZalaJob, ZalaJobActivity, ZalaJobActivityCall } from './jobsApi';
import { judgeKindsLabel } from './jobsApi';
import type { JobStatus } from './jobComposer/ui';
import { Banner, EmptyState, StatusBadge, useTokens } from './jobComposer/ui';

/** Массовое действие над выделением (контракт `POST /jobs/bulk`). */
export type BulkAction = 'cancel' | 'retry' | 'delete';

export interface JobsTableProps {
  jobs: ZalaJob[];
  total: number;
  page: number;
  pageSize: number;
  /** id выбранных задач. */
  selection: string[];
  /** id групп, раскрытых вручную; перекрывает дефолт из данных (спека §5.3). */
  expandedGroups: string[];
  /** id групп, свёрнутых вручную; перекрывает дефолт из данных (спека §5.3). */
  collapsedGroups: string[];
  loading: boolean;
  loadError: string | null;
  offline: boolean;
  hasToken: boolean;
  onToggle: (jobId: string, checked: boolean) => void;
  onToggleGroup: (groupId: string) => void;
  onSelectAll: (checked: boolean) => void;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  onCancel: (jobId: string) => void;
  onRetry: (jobId: string) => void;
  onDelete: (jobId: string) => void;
  onBulk: (action: BulkAction) => void;
  onCancelGroup: (groupId: string) => void;
  onRefresh: () => void;
  onOpenRun: (jobId: string) => void;
  /** Активны фильтры тулбара — отличает T-S10 от T-S1. */
  filtersActive?: boolean;
  onResetFilters?: () => void;
  /** Причина ошибки последнего действия — тост T-S11. */
  actionError?: string | null;
  onDismissActionError?: () => void;
  /** Открыть поповер токена в шапке (T-S4). */
  onRequestToken?: () => void;
}

/** Высота строки из спеки §5.3. */
const ROW_HEIGHT = 44;

/** Сколько скелетонов показывать при загрузке (T-S2). */
const SKELETON_ROWS = 7;

/** Размеры страницы из спеки §5.5. */
const PAGE_SIZES = [25, 50, 100] as const;

/** Терминальные статусы: задача больше не идёт. */
const TERMINAL_STATUSES = ['done', 'failed', 'cancelled', 'partial'] as const;

/** Статусы, строку которых можно удалить (как в `JobsPage`). */
const DELETABLE_STATUSES = ['pending', 'failed', 'done', 'cancelled', 'partial'] as const;

/** Статусы, которые можно отменить. */
const CANCELLABLE_STATUSES = ['pending', 'running'] as const;

/** Статусы, которые можно повторить. */
const RETRYABLE_STATUSES = ['failed', 'cancelled'] as const;

/** Статусы, известные бейджу. */
const KNOWN_STATUSES = ['done', 'failed', 'running', 'pending', 'cancelled', 'partial', 'retrying'] as const;

const inList = (list: readonly string[], value: string): boolean => list.includes(value);

/** Неизвестный статус показываем как `pending`, а не роняем бейдж. */
const toJobStatus = (status: string): JobStatus => (inList(KNOWN_STATUSES, status) ? (status as JobStatus) : 'pending');

/** Волосяная рамка — законное исключение из правила «никаких пикселей» (GOTCHAS п.199). */
const hairline = (color: string) => `1px solid ${color}`;

/** Короткий id для узких ячеек. */
const shortId = (value: string): string => value.slice(0, 8);

/**
 * Подпись датасета под именем задачи (B-50): у судейского job'а датасета нет,
 * бэкенд оставляет дефолт `Various eval` — показываем `judge_job`.
 */
const jobDatasetLabel = (job: ZalaJob): string => (job.taskName === 'judge' ? 'judge_job' : job.dataset || '—');

/** Вторая строка ячейки «Задача»: `id · описание`. */
const jobDescription = (job: ZalaJob): string => judgeKindsLabel(job.judgeKinds) || job.dataset || '—';

/**
 * Обратный отсчёт до отложенного запуска (Ф9 V4): «через 2 ч 10 мин».
 * Меньше минуты — «меньше минуты», чтобы не мигало секундами.
 */
const formatCountdown = (deltaMs: number): string => {
  const minutes = Math.max(0, Math.round(deltaMs / 60000));
  if (minutes < 1) {
    return 'меньше минуты';
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) {
    return `через ${rest} мин`;
  }
  return rest === 0 ? `через ${hours} ч` : `через ${hours} ч ${rest} мин`;
};

const formatDateParts = (value: string | null): { date: string; time: string } => {
  if (!value) {
    return { date: '—', time: '' };
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { date: '—', time: '' };
  }
  return {
    date: date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    time: date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  };
};

/** Сколько живёт «свежесть» группы: моложе суток — раскрыта по умолчанию (спека §5.3). */
const FRESH_GROUP_MS = 24 * 60 * 60 * 1000;

/**
 * P3: «DD.MM HH:MM» для строки «старт: …» — дата без года и время без секунд.
 *
 * Собирается из `formatDateParts`, чтобы формат даты/времени оставался одним
 * (`ru-RU`, двузначные части) и не расходился с колонкой «создана».
 */
const formatStartParts = (value: string | null): string => {
  const { date, time } = formatDateParts(value);
  if (date === '—' || !time) {
    return '';
  }
  return `${date.slice(0, 5)} ${time.slice(0, 5)}`;
};

/** Статусы, при которых группа раскрыта по умолчанию (спека §5.3). */
const ACTIVE_GROUP_STATUSES = ['pending', 'running'] as const;

/** Уникальные непустые значения в порядке появления. */
const uniqueValues = (values: string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (value && !seen.has(value)) {
      seen.add(value);
      result.push(value);
    }
  }
  return result;
};

/** Самая свежая задача группы — по ней считается время в заголовке. */
const newestJob = (jobs: ZalaJob[]): ZalaJob =>
  jobs.reduce((newest, job) => (job.createdAt > newest.createdAt ? job : newest));

/**
 * Раскрыта ли группа по умолчанию: есть `pending`/`running` задача или
 * последняя задача моложе суток (спека §5.3). Считается из данных, а не
 * хранится в состоянии — иначе свежая группа не раскроется после обновления
 * списка.
 */
export const isGroupExpandedByDefault = (jobs: ZalaJob[], now: number = Date.now()): boolean => {
  if (jobs.some((job) => inList(ACTIVE_GROUP_STATUSES, job.status))) {
    return true;
  }
  if (jobs.length === 0) {
    return false;
  }
  const created = new Date(newestJob(jobs).createdAt).getTime();
  return Number.isFinite(created) && now - created < FRESH_GROUP_MS;
};

/**
 * Части заголовка группы (спека §5.3): модель, датасеты и время самой свежей
 * задачи. Модели и датасеты — уникальные; в разметке они стоят в тех же
 * колонках, что у строки задачи, поэтому заголовок читается без раскрытия.
 */
const groupParts = (group: JobGroup) => ({
  models: uniqueValues(group.jobs.map((job) => job.model)),
  datasets: uniqueValues(group.jobs.map(jobDatasetLabel)),
  created: formatDateParts(newestJob(group.jobs).createdAt),
});

/** Заголовок группы одной строкой — для `title` и `aria-label`. */
const groupLabel = (group: JobGroup): string => {
  const { models, datasets, created } = groupParts(group);
  const time = created.time ? `${created.date} ${created.time}` : created.date;
  return `Составной прогон · ${models.join(', ') || '—'} · ${datasets.join(', ') || '—'} · ${time}`;
};

/** Раскрыта ли группа: ручное состояние перекрывает дефолт из данных. */
const isGroupExpanded = (groupId: string, jobs: ZalaJob[], expanded: Set<string>, collapsed: Set<string>): boolean => {
  if (expanded.has(groupId)) {
    return true;
  }
  if (collapsed.has(groupId)) {
    return false;
  }
  return isGroupExpandedByDefault(jobs);
};

/** Длительность: finished - started; для running — до текущего момента. */
const formatDuration = (startedAt: string | null, finishedAt: string | null): string => {
  if (!startedAt) {
    return '—';
  }
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const ms = end - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}ч ${minutes}м`;
  }
  if (minutes > 0) {
    return `${minutes}м ${seconds}с`;
  }
  return `${seconds}с`;
};

/**
 * Часы ожидания `м:сс` (спека §UI: `1:12`, `5:20`). Ведущий ноль минут —
 * только там, где спека пишет его сама (`02:14` у ожидания модели и остатка
 * до watchdog): это счётчик, а не длительность.
 */
const formatIdleClock = (seconds: number, pad = false): string => {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const mm = pad ? String(minutes).padStart(2, '0') : String(minutes);
  const ss = String(rest).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
};

/** Возраст события словами: `4 с назад`, `3 мин назад`. */
const formatIdleAgo = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) {
    return `${total} с назад`;
  }
  return `${Math.floor(total / 60)} мин назад`;
};

/** Скорость вызова: `38,2 tok/s` (десятичная запятая, как в спеке). */
const formatTokensPerSec = (value: number): string => `${value.toFixed(1).replace('.', ',')} tok/s`;

/** Тон второй линии по состоянию (спека §UI). */
const activityTone = (state: ZalaJobActivity['state']): 'normal' | 'warn' | 'danger' | 'muted' => {
  if (state === 'retrying' || state === 'quiet') {
    return 'warn';
  }
  if (state === 'stalled') {
    return 'danger';
  }
  if (state === 'finished') {
    return 'muted';
  }
  return 'normal';
};

/**
 * Текст второй линии. Формулировки — из спеки §UI дословно; отсутствующие
 * данные не подменяются выдумкой (E8): нет скорости — нет хвоста про tok/s.
 */
const activityText = (activity: ZalaJobActivity): string => {
  const idle = formatIdleClock(activity.idleS);
  const calls = activity.callsTotal ?? 0;
  const speed = activity.lastCallTokensPerSec;
  const speedTail = speed == null ? '' : ` · последний ${formatTokensPerSec(speed)}`;
  switch (activity.state) {
    case 'starting':
      return 'Запуск · сэмпл ещё не начался';
    case 'waiting_model':
      return calls === 0
        ? `Первый вызов · ждём ${formatIdleClock(activity.idleS, true)} · воркер жив`
        : `Ожидаем модель · ${formatIdleClock(activity.idleS, true)} · вызовов ${calls}${speedTail}`;
    case 'retrying':
      return `Повтор ${activity.retriesTotal ?? '—'}${activity.lastError ? ` · ${activity.lastError}` : ''} · событие ${formatIdleAgo(activity.idleS)}`;
    case 'quiet':
      return `Тихо ${idle} · воркер жив${speed == null ? '' : ` · последний вызов ${formatTokensPerSec(speed)}`}`;
    case 'stalled':
      return `Нет событий ${idle} · возможно завис`;
    case 'finished':
      return `Завершено · вызовов ${calls}`;
    default:
      return `Работает · событие ${formatIdleAgo(activity.idleS)} · вызовов ${calls}${speedTail}`;
  }
};

/** Фокус в панель «Новая задача» (T-S1). */
const focusComposer = (): void => {
  const target =
    document.querySelector<HTMLElement>('[data-component-id="zala.jobs.composer"]') ??
    document.getElementById('zala-job-composer') ??
    document.querySelector<HTMLElement>('[data-component-id^="zala.jobs.form."]');
  target?.focus();
};

/** Фокус в кнопку токена в шапке (T-S4). */
const focusHeaderToken = (): void => {
  document.querySelector<HTMLElement>('[data-component-id="zala.jobs.header.token"]')?.focus();
};

interface ProgressBarProps {
  value: number;
  max: number;
  tone: 'accent' | 'warn' | 'ok';
}

/** Полоса прогресса: дорожка `border`, заливка — тон состояния. */
const ProgressBar = ({ value, max, tone }: ProgressBarProps) => {
  const t = useTokens();
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      css={{ height: 4, borderRadius: 2, background: t.color.border, overflow: 'hidden' }}
    >
      <div css={{ width: `${percent}%`, height: '100%', background: t.color[tone] }} />
    </div>
  );
};

interface JobActivityRowProps {
  activity: ZalaJobActivity;
  expanded: boolean;
  onToggle: () => void;
}

/**
 * Вторая линия running-строки: что происходит внутри текущего сэмпла.
 *
 * Состояние и `idleS` считает сервер, поэтому строка не врёт после
 * перезагрузки страницы и на скрытой вкладке. Тон выносится в `data-tone`:
 * `css`-проп в jest не компилируется (GOTCHAS п.223), а цвет остаётся
 * проверяемым.
 */
export const JobActivityRow = ({ activity, expanded, onToggle }: JobActivityRowProps) => {
  const t = useTokens();
  const tone = activityTone(activity.state);
  const color =
    tone === 'warn'
      ? t.color.warn
      : tone === 'danger'
        ? t.color.danger
        : tone === 'muted'
          ? t.color.muted
          : t.color.text;
  return (
    <div
      role="cell"
      data-component-id="zala.jobs.row.live"
      data-tone={tone}
      title={activityText(activity)}
      css={{
        display: 'flex',
        alignItems: 'center',
        gap: t.space.xs,
        padding: `0 ${t.space.sm}px ${t.space.xs}px`,
        fontSize: t.fontSize.caption,
        color,
        minWidth: 0,
      }}
    >
      <Button
        componentId="zala.jobs.row.live.toggle"
        type="tertiary"
        aria-expanded={expanded}
        aria-label={expanded ? 'Свернуть историю вызовов' : 'Раскрыть историю вызовов'}
        icon={expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
        onClick={onToggle}
      />
      <span css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activityText(activity)}</span>
    </div>
  );
};

interface JobActivityCallsProps {
  activity: ZalaJobActivity;
}

/**
 * Время вызова `чч:мм:сс` — только для истории, без даты.
 *
 * Ф11 §4.2: берётся исключительно собственный `startedAt` вызова. Время
 * снимка (`modelCallStartedAt`/`sampleStartedAt`) относится к последнему
 * событию job'а, а не к этой строке, поэтому подставлять его нельзя —
 * при параллельных сэмплах оно чужое. Прочерк остаётся только для
 * действительно неизвестного или битого старта.
 */
const formatCallTime = (value: string | null | undefined): string => {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

/** Секунды с одним знаком: `12,5 с`. */
const formatSeconds = (value: number | null | undefined): string =>
  value == null ? '—' : `${value.toFixed(1).replace('.', ',')} с`;

/** Reasoning вызова: точное значение без метки, оценка — `≈N` (Ф11 §4.2/§3.3). */
const formatCallReasoning = (call: ZalaJobActivityCall): { text: string; title?: string } => {
  if (call.reasoningTokens != null) {
    return { text: String(call.reasoningTokens) };
  }
  if (call.reasoningTokensEstimated != null) {
    return {
      text: `≈${call.reasoningTokensEstimated}`,
      title: `оценка по тексту reasoning${call.reasoningChars == null ? '' : `, ${call.reasoningChars} символов`}`,
    };
  }
  return { text: '—' };
};

/** Подсказка badge обрезки: причина остановки и действовавший лимит. */
const truncatedTitle = (call: ZalaJobActivityCall): string => {
  const reason = call.stopReason ?? 'stop_reason не сообщён';
  const limit = call.maxTokens == null ? 'лимит неизвестен' : `лимит ${call.maxTokens}`;
  return `ответ обрезан: ${reason} · ${limit}`;
};

/**
 * Раскрытие строки: таблица последних вызовов модели и итоги по прогону.
 *
 * Строки берутся из `recentCalls` — сервер держит ограниченный хвост (10
 * записей) и отдаёт его целиком, поэтому таблица не досочиняется из
 * `last_call_*`. Пустая история — одна строка «Вызовов ещё нет»: пустая
 * таблица без объяснения читается как поломка. Суммы по прогону остаются в
 * футере и за значения вызова не выдаются.
 *
 * Ф11 §4.2: у каждой строки видны её собственный `sample_id`, badge
 * `truncated` и reasoning с меткой оценки — иначе при параллельных сэмплах
 * нельзя понять, чей это вызов и обрезан ли он.
 */
export const JobActivityCalls = ({ activity }: JobActivityCallsProps) => {
  const t = useTokens();
  const calls = activity.recentCalls ?? [];
  const watchdog = activity.watchdogRemainingS;
  const cell = { padding: `${t.space.xs}px ${t.space.sm}px`, fontSize: t.fontSize.caption, color: t.color.text };
  const head = { ...cell, color: t.color.muted, fontWeight: t.fontWeight.bold };
  return (
    <div
      role="cell"
      data-component-id="zala.jobs.row.live_calls"
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: t.space.xs,
        padding: `${t.space.xs}px ${t.space.sm}px ${t.space.sm}px ${t.space.xl}px`,
        background: t.color.surface2,
        borderBottom: hairline(t.color.border),
      }}
    >
      <table css={{ borderCollapse: 'collapse', width: '100%', textAlign: 'left' }}>
        <thead>
          <tr>
            <th css={head}>#</th>
            <th css={head}>Начало</th>
            <th css={head}>sample</th>
            <th css={head}>Длительность</th>
            <th css={head}>input</th>
            <th css={head}>output</th>
            <th css={head}>reasoning</th>
            <th css={head}>tok/s</th>
            <th css={head}>обрезка</th>
            <th css={head}>Итог</th>
          </tr>
        </thead>
        <tbody>
          {calls.length === 0 ? (
            <tr>
              <td css={{ ...cell, color: t.color.muted }} colSpan={10}>
                Вызовов ещё нет
              </td>
            </tr>
          ) : (
            calls.map((call) => {
              const reasoning = formatCallReasoning(call);
              return (
                <tr key={call.index}>
                  <td css={{ ...cell, color: t.color.muted }}>{call.index}</td>
                  <td css={cell}>{formatCallTime(call.startedAt)}</td>
                  <td
                    css={{
                      ...cell,
                      fontFamily: 'monospace',
                      maxWidth: 160,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {call.sampleId ? <span title={call.sampleId}>{call.sampleId}</span> : '—'}
                  </td>
                  <td css={cell}>{formatSeconds(call.durationS)}</td>
                  <td css={cell}>{call.inputTokens ?? '—'}</td>
                  <td css={cell}>{call.outputTokens ?? '—'}</td>
                  <td css={cell} data-component-id="zala.jobs.row.live_calls.reasoning" title={reasoning.title}>
                    {reasoning.text}
                  </td>
                  <td css={cell}>{call.tokensPerSec == null ? '—' : formatTokensPerSec(call.tokensPerSec)}</td>
                  <td css={cell}>
                    {call.truncated ? (
                      <span
                        data-component-id="zala.jobs.row.live_calls.truncated"
                        title={truncatedTitle(call)}
                        css={{
                          display: 'inline-block',
                          padding: `0 ${t.space.xs}px`,
                          fontSize: t.fontSize.caption,
                          color: t.color.warn,
                          background: t.color.warnSoft,
                          border: hairline(t.color.warnSoft),
                          borderRadius: t.radius,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        обрезано
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td css={{ ...cell, color: call.outcome && call.outcome !== 'ok' ? t.color.danger : t.color.muted }}>
                    {call.outcome || '—'}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>
        всего вызовов {activity.callsTotal ?? '—'} · средняя{' '}
        {activity.tokensPerSecAvg == null ? '—' : formatTokensPerSec(activity.tokensPerSecAvg)} · сумма out{' '}
        {activity.outputTokens ?? '—'} · повторов {activity.retriesTotal ?? '—'} · до watchdog{' '}
        {watchdog == null ? 'без лимита' : formatIdleClock(watchdog, true)}
      </span>
    </div>
  );
};

interface JobGroup {
  groupId: string;
  jobs: ZalaJob[];
}

type TableEntry = { kind: 'group'; group: JobGroup } | { kind: 'job'; job: ZalaJob };

/** Группировка по `group_id`; группа стоит по первой задаче, дети — по `created_at`. */
const buildEntries = (jobs: ZalaJob[], expandedGroups: string[]): TableEntry[] => {
  const groups = new Map<string, JobGroup>();
  const entries: TableEntry[] = [];
  for (const job of jobs) {
    if (!job.groupId) {
      entries.push({ kind: 'job', job });
      continue;
    }
    let group = groups.get(job.groupId);
    if (!group) {
      group = { groupId: job.groupId, jobs: [] };
      groups.set(job.groupId, group);
      entries.push({ kind: 'group', group });
    }
    group.jobs.push(job);
  }
  const expanded = new Set(expandedGroups);
  const rows: TableEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === 'job') {
      rows.push(entry);
      continue;
    }
    entry.group.jobs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    rows.push(entry);
    if (expanded.has(entry.group.groupId)) {
      for (const job of entry.group.jobs) {
        rows.push({ kind: 'job', job });
      }
    }
  }
  return rows;
};

/** Таблица очереди: колонки, группы, выделение, пагинация, состояния. */
export const JobsTable = ({
  jobs,
  total,
  page,
  pageSize,
  selection,
  expandedGroups,
  collapsedGroups,
  loading,
  loadError,
  offline,
  hasToken,
  onToggle,
  onToggleGroup,
  onSelectAll,
  onPage,
  onSize,
  onCancel,
  onRetry,
  onDelete,
  onBulk,
  onCancelGroup,
  onRefresh,
  onOpenRun,
  filtersActive = false,
  onResetFilters,
  actionError = null,
  onDismissActionError,
  onRequestToken,
}: JobsTableProps) => {
  const t = useTokens();

  /**
   * Итоговое раскрытие групп: ручное состояние перекрывает дефолт из данных.
   * Считается на рендере, поэтому обновление списка раскрывает свежую группу
   * без правки состояния.
   */
  const expandedGroupIds = useMemo(() => {
    const expanded = new Set(expandedGroups);
    const collapsed = new Set(collapsedGroups);
    const byGroup = new Map<string, ZalaJob[]>();
    for (const job of jobs) {
      if (!job.groupId) {
        continue;
      }
      const groupJobs = byGroup.get(job.groupId) ?? [];
      groupJobs.push(job);
      byGroup.set(job.groupId, groupJobs);
    }
    const ids = new Set<string>();
    for (const [groupId, groupJobs] of byGroup) {
      if (isGroupExpanded(groupId, groupJobs, expanded, collapsed)) {
        ids.add(groupId);
      }
    }
    return ids;
  }, [jobs, expandedGroups, collapsedGroups]);

  const entries = useMemo(() => buildEntries(jobs, Array.from(expandedGroupIds)), [jobs, expandedGroupIds]);

  const selected = useMemo(() => new Set(selection), [selection]);
  const allSelected = jobs.length > 0 && jobs.every((job) => selected.has(job.jobId));
  const someSelected = jobs.some((job) => selected.has(job.jobId));

  // Раскрытие истории вызовов — локальное: она живёт в строке и не переживает
  // перезагрузку, в отличие от раскрытия групп (тем владеет страница).
  const [expandedLive, setExpandedLive] = useState<string[]>([]);
  const onToggleLive = (jobId: string): void =>
    setExpandedLive((current) =>
      current.includes(jobId) ? current.filter((id) => id !== jobId) : [...current, jobId],
    );

  const offset = (page - 1) * pageSize;
  const shownTo = Math.min(offset + jobs.length, total);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const pagerInactive = total === 0 || pageCount <= 1;

  const pageButtons = useMemo(() => {
    const count = Math.min(3, pageCount);
    const start = Math.min(Math.max(1, page - 1), Math.max(1, pageCount - 2));
    return Array.from({ length: count }, (_, index) => {
      const value = start + index;
      return { value, componentId: `zala.jobs.pager.page.${value}` };
    });
  }, [page, pageCount]);

  const isEmpty = jobs.length === 0 && !loading && !loadError;

  /**
   * Ячейка заголовка. `minWidth` держит подписи от наезда друг на друга:
   * без него узкие колонки схлопываются и текст налезает.
   */
  const headerCell = (componentId: string, flex: number, label: ReactNode, minWidth: number) => (
    <div
      role="columnheader"
      data-component-id={componentId}
      css={{
        flex,
        minWidth,
        fontSize: t.fontSize.caption,
        fontWeight: t.fontWeight.bold,
        color: t.color.muted,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </div>
  );

  const renderJobRow = (job: ZalaJob) => {
    const isSelected = selected.has(job.jobId);
    const status = toJobStatus(job.status);
    // Активность показываем только у running: у терминальной задачи сервер её
    // не отдаёт, и вторая линия там была бы враньём (E7).
    const liveActivity = job.status === 'running' ? job.activity : null;
    const liveExpanded = expandedLive.includes(job.jobId);
    const roleEntries = Object.entries(job.modelRoles || {});
    const rolesTitle =
      roleEntries.length > 0 ? roleEntries.map(([role, roleModel]) => `${role}: ${roleModel}`).join('\n') : undefined;
    const canCancel = inList(CANCELLABLE_STATUSES, job.status);
    const canRetry = inList(RETRYABLE_STATUSES, job.status);
    const canDelete = inList(DELETABLE_STATUSES, job.status);
    const created = formatDateParts(job.createdAt);
    // Ф9: задача внутри раскрытой группы — с отступом и направляющей,
    // иначе она читается как одиночная.
    const nested = Boolean(job.groupId) && expandedGroupIds.has(job.groupId as string);
    const scheduledDate = job.scheduledAt ? new Date(job.scheduledAt) : null;
    const scheduledLater = job.status === 'pending' && Boolean(scheduledDate && scheduledDate.getTime() > Date.now());
    // P3: время старта видно у любой задачи с расписанием, а не только у
    // отложенной: у завершённой задачи это единственный след расписания.
    const scheduledStart = formatStartParts(job.scheduledAt);
    const countdown = scheduledDate ? formatCountdown(scheduledDate.getTime() - Date.now()) : '';
    return (
      <div
        key={job.jobId}
        role="row"
        data-component-id="zala.jobs.table.row"
        css={{
          display: 'flex',
          flexDirection: 'column',
          borderBottom: hairline(t.color.border),
          borderLeft: nested ? `2px solid ${t.color.border}` : '2px solid transparent',
          background: isSelected ? t.color.accentSoft : 'transparent',
          '&:hover': { background: isSelected ? t.color.accentSoft : t.color.surface2 },
        }}
      >
        {/* `role="presentation"`: ячейки остаются прямыми потомками строки в
            дереве доступности, хотя строка стала колонкой ради второй линии. */}
        <div
          role="presentation"
          css={{
            display: 'flex',
            alignItems: 'center',
            gap: t.space.xs,
            minHeight: ROW_HEIGHT,
            padding: `0 ${t.space.sm}px`,
            paddingLeft: nested ? t.space.lg : t.space.sm,
          }}
        >
          <div role="cell" css={{ width: 20, flexShrink: 0, display: 'flex', alignItems: 'center' }}>
            <Checkbox
              componentId="zala.jobs.table.row.checkbox"
              isChecked={isSelected}
              onChange={(checked) => onToggle(job.jobId, checked)}
              aria-label={`Выбрать задачу ${shortId(job.jobId)}`}
            />
          </div>
          <div role="cell" css={{ flex: 3, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <div css={{ display: 'flex', alignItems: 'center', gap: t.space.xs, minWidth: 0 }}>
              <span
                css={{
                  fontSize: t.fontSize.body,
                  color: t.color.text,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {job.taskName}
              </span>
              <span
                css={{
                  flexShrink: 0,
                  padding: `0 ${t.space.xs}px`,
                  fontSize: t.fontSize.caption,
                  color: t.color.muted,
                  background: t.color.surface2,
                  border: hairline(t.color.border),
                  borderRadius: t.radius,
                  whiteSpace: 'nowrap',
                }}
              >
                {jobDatasetLabel(job)}
              </span>
            </div>
            <span
              css={{
                fontSize: t.fontSize.caption,
                color: t.color.muted,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {shortId(job.jobId)} · {jobDescription(job)}
            </span>
          </div>
          <div
            role="cell"
            title={rolesTitle}
            css={{
              flex: 1.5,
              minWidth: 70,
              fontSize: t.fontSize.body,
              color: t.color.text,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {job.model}
          </div>
          <div role="cell" css={{ flex: 1.2, minWidth: 84, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <StatusBadge status={status} label={scheduledLater ? 'отложена' : undefined} />
            {job.status === 'running' ? (
              <>
                <ProgressBar value={job.progressDone} max={job.progressTotal ?? job.progressDone + 1} tone="accent" />
                <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>
                  {job.progressDone}/{job.progressTotal ?? '?'}
                </span>
                {job.attempts > 1 ? (
                  <span
                    data-component-id="zala.jobs.row.resumed"
                    css={{ fontSize: t.fontSize.caption, color: t.color.muted }}
                  >
                    Возобновлён · сохранено {job.progressDone} · следующий №{job.progressDone + 1}
                  </span>
                ) : null}
              </>
            ) : null}
            {/* P3: «старт: DD.MM HH:MM» — у любой задачи с расписанием. */}
            {scheduledStart ? (
              <span
                data-component-id="zala.jobs.row.scheduled_start"
                css={{ fontSize: t.fontSize.caption, color: t.color.muted }}
              >
                старт: {scheduledStart}
              </span>
            ) : null}
            {/* Ф9 V4: отложенная задача — бейдж «отложена» и обратный отсчёт;
              «ждёт воркера» в этом случае не нужен. */}
            {scheduledLater ? (
              <span css={{ fontSize: t.fontSize.caption, color: t.color.warn }}>{countdown}</span>
            ) : job.status === 'pending' ? (
              <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>
                {job.queueAhead > 0 ? `ждёт воркера · ${job.queueAhead} впереди` : 'ждёт воркера'}
              </span>
            ) : null}
            {job.status === 'partial' ? (
              <span css={{ fontSize: t.fontSize.caption, color: t.color.warn }}>
                {job.progressTotal != null
                  ? `${job.progressDone} из ${job.progressTotal} сэмплов, прервано`
                  : 'прервано'}
              </span>
            ) : null}
          </div>
          <div role="cell" css={{ flex: 1.4, minWidth: 76, display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
            <span css={{ fontSize: t.fontSize.body, color: t.color.text }}>{created.date}</span>
            {created.time ? (
              <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>{created.time}</span>
            ) : null}
          </div>
          <div role="cell" css={{ flex: 1, minWidth: 60, fontSize: t.fontSize.body, color: t.color.text }}>
            {formatDuration(job.startedAt, job.finishedAt)}
          </div>
          <div role="cell" css={{ flex: 0.7, minWidth: 44, fontSize: t.fontSize.body, color: t.color.text }}>
            {job.attempts}
          </div>
          <div
            role="cell"
            title={job.error ?? undefined}
            css={{
              flex: 2,
              minWidth: 56,
              fontSize: t.fontSize.caption,
              color: job.error ? t.color.danger : t.color.muted,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {job.error || '—'}
          </div>
          <div
            role="cell"
            css={{
              flex: 1.6,
              minWidth: 64,
              display: 'flex',
              justifyContent: 'flex-end',
              opacity: hasToken ? 1 : 0.55,
            }}
          >
            {job.status === 'running' ? (
              <Button componentId="zala.jobs.cancel" onClick={() => onCancel(job.jobId)} disabled={!hasToken}>
                Остановить
              </Button>
            ) : (
              <DropdownMenu.Root modal={false}>
                <DropdownMenu.Trigger asChild>
                  <Button componentId="zala.jobs.row_menu" aria-label={`Действия с задачей ${shortId(job.jobId)}`}>
                    …
                  </Button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Content side="left">
                  <DropdownMenu.Item
                    componentId="zala.jobs.cancel"
                    disabled={!hasToken || !canCancel}
                    onSelect={() => onCancel(job.jobId)}
                  >
                    Отменить
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    componentId="zala.jobs.retry"
                    disabled={!hasToken || !canRetry}
                    onSelect={() => onRetry(job.jobId)}
                  >
                    Повторить
                  </DropdownMenu.Item>
                  <DropdownMenu.Item
                    componentId="zala.jobs.delete"
                    disabled={!hasToken || !canDelete}
                    onSelect={() => onDelete(job.jobId)}
                  >
                    Удалить
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item
                    componentId="zala.jobs.open_run"
                    disabled={job.status === 'pending'}
                    onSelect={() => onOpenRun(job.jobId)}
                  >
                    Открыть run
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Root>
            )}
          </div>
        </div>
        {/* Живая активность — только у running и только когда сервер её отдал:
            у терминальной задачи второй линии нет (E7/E10). */}
        {liveActivity ? (
          <JobActivityRow activity={liveActivity} expanded={liveExpanded} onToggle={() => onToggleLive(job.jobId)} />
        ) : null}
        {liveActivity && liveExpanded ? <JobActivityCalls activity={liveActivity} /> : null}
      </div>
    );
  };

  const renderGroupRow = (group: JobGroup) => {
    const expanded = expandedGroupIds.has(group.groupId);
    const done = group.jobs.filter((job) => inList(TERMINAL_STATUSES, job.status)).length;
    const groupComplete = done === group.jobs.length && group.jobs.length > 0;
    const groupSelected = group.jobs.every((job) => selected.has(job.jobId));
    const groupPartiallySelected = !groupSelected && group.jobs.some((job) => selected.has(job.jobId));
    const hasActive = group.jobs.some((job) => inList(CANCELLABLE_STATUSES, job.status));
    const shortGroupId = shortId(group.groupId);
    const label = groupLabel(group);
    const parts = groupParts(group);
    return (
      <div
        key={`group:${group.groupId}`}
        role="row"
        aria-expanded={expanded}
        data-component-id="zala.jobs.table.group"
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: t.space.sm,
          minHeight: ROW_HEIGHT,
          padding: `0 ${t.space.sm}px`,
          borderBottom: hairline(t.color.border),
          borderLeft: `2px solid ${t.color.borderStrong}`,
          background: t.color.surface,
        }}
      >
        <div role="cell" css={{ width: 20, flexShrink: 0, display: 'flex', alignItems: 'center' }}>
          <Checkbox
            componentId="zala.jobs.table.group.checkbox"
            isChecked={groupSelected}
            isDisabled={group.jobs.length === 0}
            onChange={(checked) => group.jobs.forEach((job) => onToggle(job.jobId, checked))}
            aria-label={`Выбрать все задачи группы ${shortGroupId}`}
            dangerouslySetAntdProps={{ indeterminate: groupPartiallySelected }}
          />
        </div>
        {/* Задача, датасеты и модель — одной ячейкой: при открытой панели формы
            таблица узкая, и в отдельных колонках заголовок не читается. */}
        <div
          role="cell"
          css={{
            flex: 4.5,
            minWidth: 150,
            display: 'flex',
            alignItems: 'center',
            gap: t.space.xs,
            overflow: 'hidden',
          }}
        >
          <Button
            componentId="zala.jobs.table.group.toggle"
            type="tertiary"
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Свернуть' : 'Раскрыть'} составной прогон ${shortGroupId}`}
            icon={expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
            onClick={() => onToggleGroup(group.groupId)}
          />
          <span
            title={`${label} · ${group.groupId}`}
            css={{
              flexShrink: 0,
              fontSize: t.fontSize.body,
              fontWeight: t.fontWeight.bold,
              color: t.color.text,
              whiteSpace: 'nowrap',
            }}
          >
            Группа
          </span>
          {/* Модель — сразу после метки: при узкой таблице обрезаются датасеты,
              а не то, чем прогон запускали. */}
          <span
            css={{
              flexShrink: 0,
              fontSize: t.fontSize.body,
              color: t.color.text,
              whiteSpace: 'nowrap',
            }}
          >
            {parts.models.join(', ') || '—'}
          </span>
          {parts.datasets.map((dataset) => (
            <span
              key={dataset}
              css={{
                flexShrink: 0,
                padding: `0 ${t.space.xs}px`,
                fontSize: t.fontSize.caption,
                color: t.color.muted,
                background: t.color.surface2,
                border: hairline(t.color.border),
                borderRadius: t.radius,
                whiteSpace: 'nowrap',
              }}
            >
              {dataset}
            </span>
          ))}
        </div>
        <div role="cell" css={{ flex: 1.2, minWidth: 84, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span css={{ fontSize: t.fontSize.caption, color: groupComplete ? t.color.ok : t.color.muted }}>
            {done}/{group.jobs.length} готово
          </span>
          <ProgressBar value={done} max={group.jobs.length} tone={groupComplete ? 'ok' : 'accent'} />
        </div>
        {/* Время — в колонке «Создан», по самой свежей задаче группы. */}
        <div role="cell" css={{ flex: 1.4, minWidth: 76, display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
          <span css={{ fontSize: t.fontSize.body, color: t.color.text }}>{parts.created.date}</span>
          {parts.created.time ? (
            <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>{parts.created.time}</span>
          ) : null}
        </div>
        <div role="cell" css={{ flex: 1, minWidth: 40 }} />
        <div role="cell" css={{ flex: 0.7, minWidth: 30 }} />
        <div role="cell" css={{ flex: 2, minWidth: 40 }} />
        <div role="cell" css={{ flex: 1.6, minWidth: 110, display: 'flex', justifyContent: 'flex-end' }}>
          <Button
            componentId="zala.jobs.group.cancel"
            onClick={() => onCancelGroup(group.groupId)}
            disabled={!hasToken || !hasActive}
          >
            Отменить группу
          </Button>
        </div>
      </div>
    );
  };

  const renderBody = () => {
    if (loading && jobs.length === 0) {
      return Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <div
          key={`skeleton:${index}`}
          role="row"
          css={{
            display: 'flex',
            alignItems: 'center',
            gap: t.space.sm,
            minHeight: ROW_HEIGHT,
            padding: `0 ${t.space.sm}px`,
            borderBottom: hairline(t.color.border),
          }}
        >
          <div role="cell" css={{ flex: 1 }}>
            <GenericSkeleton style={{ width: '70%', height: 12 }} />
          </div>
          <div role="cell" css={{ flex: 1 }}>
            <GenericSkeleton style={{ width: '40%', height: 12 }} />
          </div>
          <div role="cell" css={{ flex: 1 }}>
            <GenericSkeleton style={{ width: '55%', height: 12 }} />
          </div>
        </div>
      ));
    }
    if (loadError && jobs.length === 0) {
      return (
        <div
          role="row"
          css={{ display: 'flex', alignItems: 'center', minHeight: ROW_HEIGHT, padding: `0 ${t.space.sm}px` }}
        >
          <div role="cell" css={{ flex: 1, fontSize: t.fontSize.body, color: t.color.muted }}>
            API недоступен
          </div>
        </div>
      );
    }
    if (isEmpty) {
      return (
        <div role="row">
          <div role="cell">
            {filtersActive ? (
              <EmptyState
                componentId="zala.jobs.table.empty_filtered"
                title="Ничего не найдено"
                description="По выбранным фильтрам задач нет."
                action={
                  <Button componentId="zala.jobs.table.reset_filters" onClick={onResetFilters ?? onRefresh}>
                    Сбросить фильтры
                  </Button>
                }
              />
            ) : (
              <EmptyState
                componentId="zala.jobs.table.empty"
                title="В очереди пока пусто"
                description="Поставьте задачу в панели справа — она появится здесь."
                action={
                  <Button componentId="zala.jobs.table.new_task" onClick={focusComposer}>
                    Новая задача
                  </Button>
                }
              />
            )}
          </div>
        </div>
      );
    }
    return entries.map((entry) => (entry.kind === 'group' ? renderGroupRow(entry.group) : renderJobRow(entry.job)));
  };

  return (
    <div
      data-component-id="zala.jobs.table"
      css={{ display: 'flex', flexDirection: 'column', gap: t.space.sm, minWidth: 0 }}
    >
      {loadError ? (
        <Banner
          componentId="zala.jobs.table.load_error"
          variant="danger"
          action={
            <Button componentId="zala.jobs.table.load_error.retry" onClick={onRefresh}>
              Повторить
            </Button>
          }
        >
          API недоступен: {loadError}
        </Banner>
      ) : null}
      {offline ? (
        <Banner
          componentId="zala.jobs.table.offline"
          variant="warn"
          action={
            <Button componentId="zala.jobs.table.offline.retry" onClick={onRefresh}>
              Повторить
            </Button>
          }
        >
          Нет соединения с сервисом — данные могут быть устаревшими.
        </Banner>
      ) : null}
      {!hasToken ? (
        <Banner
          componentId="zala.jobs.table.no_token"
          variant="info"
          action={
            <Button componentId="zala.jobs.table.request_token" onClick={onRequestToken ?? focusHeaderToken}>
              Ввести токен
            </Button>
          }
        >
          Токен не задан — действия с задачами недоступны.
        </Banner>
      ) : null}
      {selection.length > 0 ? (
        <div
          data-component-id="zala.jobs.bulk"
          css={{
            display: 'flex',
            alignItems: 'center',
            gap: t.space.sm,
            padding: `${t.space.xs}px ${t.space.sm}px`,
            background: t.color.accentSoft,
            border: hairline(t.color.accent),
            borderRadius: t.radius,
          }}
        >
          <span css={{ fontSize: t.fontSize.body, color: t.color.text }}>Выбрано {selection.length}</span>
          <Button componentId="zala.jobs.bulk.cancel" onClick={() => onBulk('cancel')} disabled={!hasToken}>
            Отменить
          </Button>
          <Button componentId="zala.jobs.bulk.delete" onClick={() => onBulk('delete')} disabled={!hasToken}>
            Удалить
          </Button>
          <Button componentId="zala.jobs.bulk.retry" onClick={() => onBulk('retry')} disabled={!hasToken}>
            Повторить
          </Button>
          <Button componentId="zala.jobs.bulk.clear" onClick={() => onSelectAll(false)}>
            Снять выбор
          </Button>
        </div>
      ) : null}
      <div
        role="table"
        aria-label="Очередь задач"
        aria-busy={loading}
        css={{
          display: 'flex',
          flexDirection: 'column',
          // Ф9 §5.3: таблица растёт по содержимому, скроллит страница —
          // внутренняя прокрутка обрезала список и прятала строки.
          minHeight: 240,
          overflowX: 'auto',
          border: hairline(t.color.border),
          borderRadius: t.radius,
          background: t.color.surface,
        }}
      >
        <div
          role="row"
          css={{
            position: 'sticky',
            top: 0,
            zIndex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: t.space.xs,
            minHeight: 36,
            padding: `0 ${t.space.sm}px`,
            background: t.color.surface2,
            borderBottom: hairline(t.color.border),
          }}
        >
          <div role="columnheader" css={{ width: 20, flexShrink: 0, display: 'flex', alignItems: 'center' }}>
            <Checkbox
              componentId="zala.jobs.table.select_all"
              isChecked={allSelected}
              isDisabled={jobs.length === 0}
              onChange={onSelectAll}
              aria-label="Выбрать все на странице"
              dangerouslySetAntdProps={{ indeterminate: someSelected && !allSelected }}
            />
          </div>
          {headerCell('zala.jobs.task_header', 3, 'Задача', 108)}
          {headerCell('zala.jobs.model_header', 1.5, 'Модель', 70)}
          {headerCell('zala.jobs.status_header', 1.2, 'Статус', 84)}
          {headerCell('zala.jobs.created_header', 1.4, 'Создан', 76)}
          {headerCell('zala.jobs.duration_header', 1, 'Длительность', 60)}
          {headerCell('zala.jobs.attempts_header', 0.7, 'Попытки', 44)}
          {headerCell('zala.jobs.error_header', 2, 'Ошибка', 56)}
          {headerCell('zala.jobs.actions_header', 1.6, 'Действия', 64)}
          {loading ? (
            <span css={{ fontSize: t.fontSize.caption, color: t.color.muted, flexShrink: 0 }}>Обновляем…</span>
          ) : null}
        </div>
        {renderBody()}
      </div>
      <div css={{ display: 'flex', alignItems: 'center', gap: t.space.sm, justifyContent: 'flex-end' }}>
        <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>
          {shownTo} из {total}
        </span>
        <SimpleSelect
          id="zala-jobs-pager-size"
          componentId="zala.jobs.pager.size"
          aria-label="Размер страницы"
          value={String(pageSize)}
          onChange={({ target }) => onSize(Number(target.value))}
        >
          {PAGE_SIZES.map((size) => (
            <SimpleSelectOption key={size} value={String(size)}>
              {size}
            </SimpleSelectOption>
          ))}
        </SimpleSelect>
        <Button
          componentId="zala.jobs.pager.prev"
          aria-label="Предыдущая страница"
          onClick={() => onPage(page - 1)}
          disabled={pagerInactive || page <= 1}
        >
          ‹
        </Button>
        {pageButtons.map((item) => (
          <Button
            key={item.value}
            componentId={item.componentId}
            type={item.value === page ? 'primary' : 'tertiary'}
            aria-label={`Страница ${item.value}`}
            aria-current={item.value === page ? 'page' : undefined}
            onClick={() => onPage(item.value)}
            disabled={pagerInactive}
          >
            {item.value}
          </Button>
        ))}
        <Button
          componentId="zala.jobs.pager.next"
          aria-label="Следующая страница"
          onClick={() => onPage(page + 1)}
          disabled={pagerInactive || page >= pageCount}
        >
          ›
        </Button>
      </div>
      {actionError ? (
        <div
          role="status"
          data-component-id="zala.jobs.action_error"
          css={{
            position: 'fixed',
            right: t.space.lg,
            bottom: t.space.lg,
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            gap: t.space.sm,
            maxWidth: 420,
            padding: t.space.sm,
            background: t.color.dangerSoft,
            border: hairline(t.color.dangerBorder),
            borderRadius: t.radius,
            boxShadow: `0 4px 12px ${t.color.border}`,
            fontSize: t.fontSize.caption,
            color: t.color.text,
          }}
        >
          <DangerIcon size={14} style={{ color: t.color.danger, flexShrink: 0 }} />
          <span css={{ flex: 1, minWidth: 0 }}>{actionError}</span>
          {onDismissActionError ? (
            <Button componentId="zala.jobs.action_error.dismiss" onClick={onDismissActionError}>
              Закрыть
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
