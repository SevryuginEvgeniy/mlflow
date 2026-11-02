/**
 * T7 (#38) — данные вкладки «Ручной топ» (спека §3.6, E30).
 *
 * Ручной топ — редакторское решение о порядке строк. Хранится на сервере
 * (`/ranking/manual`), каждая правка пишется в историю с автором и
 * временем. Ревизия обязательна в `PUT`: 409 значит «порядок изменили в
 * другой вкладке», и вкладка показывает текущее состояние сервера вместо
 * молчаливой потери правки.
 *
 * Отмена — локальный стек прежних порядков (не глубже `UNDO_LIMIT`),
 * сама отмена сохраняется обычным `PUT`.
 */
import { getApiBase } from '../jobsApi';
import {
  buildLabel,
  fetchCandidates,
  fetchRatingRuns,
  findRatingExperimentId,
  parseRatingRows,
  pickRatingRun,
} from './leaderboardApi';

/** Глубина отмены (спека §3.6). */
export const UNDO_LIMIT = 20;
/** Сколько записей истории запрашивать. */
export const HISTORY_LIMIT = 50;
/** Ключ автора правки в localStorage (заголовок `X-Zala-Author`). */
export const AUTHOR_STORAGE_KEY = 'zala.author';

/** Строка ручного топа с сервера. */
export interface ManualRankEntry {
  candidateId: string;
  position: number;
  author: string;
  updatedAt: string;
}

/** Текущее состояние топа и его ревизия. */
export interface ManualRankState {
  revision: number;
  items: ManualRankEntry[];
}

/** Запись истории правок. */
export interface ManualRankHistoryEntry {
  id: number;
  candidateId: string;
  action: string;
  fromPosition: number | null;
  toPosition: number | null;
  author: string;
  at: string;
}

/** Строка авторанга: кандидат, подпись и место по рейтингу. */
export interface AutoRow {
  candidateId: string;
  label: string;
  rank: number;
}

/** Расхождение ручного места и авторанга (Δ = авто − вручную). */
export interface DiffRow {
  candidateId: string;
  label: string;
  manual: number;
  auto: number;
  delta: number;
}

/** 409: порядок изменили в другой вкладке; несёт текущее состояние. */
export class ManualRankConflictError extends Error {
  readonly revision: number;
  readonly items: ManualRankEntry[];

  constructor(revision: number, items: ManualRankEntry[]) {
    super('порядок изменили в другой вкладке');
    this.name = 'ManualRankConflictError';
    this.revision = revision;
    this.items = items;
  }
}

const asNumber = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const authHeaders = (token: string): Record<string, string> => (token ? { 'X-Zala-Token': token } : {});

const parseEntry = (raw: Record<string, unknown>): ManualRankEntry => ({
  candidateId: String(raw['candidate_id'] ?? ''),
  position: asNumber(raw['position']),
  author: String(raw['author'] ?? ''),
  updatedAt: String(raw['updated_at'] ?? ''),
});

const parseItems = (raw: unknown): ManualRankEntry[] =>
  Array.isArray(raw) ? raw.map((item) => parseEntry(item as Record<string, unknown>)) : [];

const detailOf = async (response: Response, fallback: string): Promise<string> => {
  try {
    const payload = (await response.json()) as { detail?: unknown };
    if (typeof payload?.detail === 'string' && payload.detail) {
      return payload.detail;
    }
  } catch {
    // тело не JSON — остаётся код
  }
  return `${fallback}: HTTP ${response.status}`;
};

/** Автор правки из localStorage; пусто — сервер подставит отпечаток токена. */
export const authorFromStorage = (): string => {
  try {
    // eslint-disable-next-line @databricks/no-direct-storage -- вне React, как в LeaderboardPage
    return (localStorage.getItem(AUTHOR_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
};

/** Текущий ручной топ и ревизия. */
export const fetchManualRank = async (token: string): Promise<ManualRankState> => {
  const response = await fetch(`${getApiBase()}/ranking/manual`, {
    headers: authHeaders(token),
  });
  if (!response.ok) {
    throw new Error(`GET /ranking/manual: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { revision?: unknown; items?: unknown };
  return { revision: asNumber(payload?.revision), items: parseItems(payload?.items) };
};

/** Сохранить порядок; 409 — конфликт ревизии, ответ — новая ревизия. */
export const saveManualRank = async (
  token: string,
  revision: number,
  order: string[],
  author: string,
): Promise<number> => {
  const response = await fetch(`${getApiBase()}/ranking/manual`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders(token),
      ...(author ? { 'X-Zala-Author': author } : {}),
    },
    body: JSON.stringify({
      expected_revision: revision,
      items: order.map((candidateId, index) => ({
        candidate_id: candidateId,
        position: index + 1,
      })),
    }),
  });
  if (response.status === 409) {
    const payload = (await response.json().catch(() => ({}))) as {
      revision?: unknown;
      items?: unknown;
    };
    throw new ManualRankConflictError(asNumber(payload?.revision), parseItems(payload?.items));
  }
  if (!response.ok) {
    throw new Error(await detailOf(response, 'PUT /ranking/manual'));
  }
  const payload = (await response.json()) as { revision?: unknown };
  return asNumber(payload?.revision, revision);
};

/** Убрать кандидата из ручного топа (остальные сдвигаются вверх). */
export const removeFromManualRank = async (token: string, candidateId: string): Promise<void> => {
  const response = await fetch(`${getApiBase()}/ranking/manual/${encodeURIComponent(candidateId)}`, {
    method: 'DELETE',
    headers: authHeaders(token),
  });
  if (!response.ok) {
    throw new Error(await detailOf(response, `DELETE /ranking/manual/${candidateId}`));
  }
};

/** История правок: свежие сверху. */
export const fetchManualRankHistory = async (
  token: string,
  limit = HISTORY_LIMIT,
): Promise<ManualRankHistoryEntry[]> => {
  const response = await fetch(`${getApiBase()}/ranking/history?limit=${limit}`, {
    headers: authHeaders(token),
  });
  if (!response.ok) {
    throw new Error(`GET /ranking/history: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { items?: unknown };
  return Array.isArray(payload?.items)
    ? payload.items.map((raw) => {
        const item = raw as Record<string, unknown>;
        return {
          id: asNumber(item['id']),
          candidateId: String(item['candidate_id'] ?? ''),
          action: String(item['action'] ?? ''),
          fromPosition: item['from_position'] === null ? null : asNumber(item['from_position']),
          toPosition: item['to_position'] === null ? null : asNumber(item['to_position']),
          author: String(item['author'] ?? ''),
          at: String(item['at'] ?? ''),
        };
      })
    : [];
};

/** Перестановка элемента; выход за границы прижимается к краю. */
export const moveOrder = (order: string[], from: number, to: number): string[] => {
  if (from < 0 || from >= order.length || from === to) {
    return order;
  }
  const target = Math.max(0, Math.min(order.length - 1, to));
  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
};

/** Положить текущий порядок в стек отмены (не глубже `UNDO_LIMIT`). */
export const pushUndo = (stack: string[][], order: string[]): string[][] => [...stack, [...order]].slice(-UNDO_LIMIT);

/** Снять последний порядок со стека отмены. */
export const popUndo = (stack: string[][]): { stack: string[][]; order: string[] | null } => {
  if (stack.length === 0) {
    return { stack, order: null };
  }
  return { stack: stack.slice(0, -1), order: stack[stack.length - 1] };
};

/** Сверка: ручное место против авторанга, расхождение — `delta`. */
export const diffRanks = (order: string[], autoRows: AutoRow[]): DiffRow[] => {
  const auto = new Map(autoRows.map((row) => [row.candidateId, row]));
  return order.flatMap((candidateId, index) => {
    const row = auto.get(candidateId);
    if (!row) {
      return [];
    }
    return [
      {
        candidateId,
        label: row.label,
        manual: index + 1,
        auto: row.rank,
        delta: row.rank - (index + 1),
      },
    ];
  });
};

/** Человеческое описание записи истории. */
export const describeHistory = (entry: ManualRankHistoryEntry): string => {
  switch (entry.action) {
    case 'moved':
      return entry.fromPosition
        ? `${entry.candidateId}: ${entry.fromPosition} → ${entry.toPosition ?? '—'}`
        : `${entry.candidateId}: добавлен на ${entry.toPosition ?? '—'}`;
    case 'deleted':
      return entry.fromPosition
        ? `${entry.candidateId}: убран с места ${entry.fromPosition}`
        : `${entry.candidateId}: убран`;
    case 'hidden':
      return `${entry.candidateId}: скрыт`;
    case 'shown':
      return `${entry.candidateId}: показан снова`;
    case 'restored':
      return `${entry.candidateId}: место восстановлено`;
    default:
      return `${entry.candidateId}: ${entry.action}`;
  }
};

/** Время записи истории; битая дата — прочерк. */
export const formatTimestamp = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${date.toLocaleDateString('ru-RU')} ${date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
};

/**
 * Строки авторанга из валидного рана расчёта.
 *
 * Нет эксперимента или валидного рана — пусто: сверка покажет прочерки,
 * вкладка остаётся рабочей.
 */
export const fetchAutoRows = async (token: string): Promise<AutoRow[]> => {
  const candidates = await fetchCandidates(token);
  const experimentId = await findRatingExperimentId();
  if (!experimentId) {
    return [];
  }
  const picked = pickRatingRun(await fetchRatingRuns(experimentId));
  if (!picked.run) {
    return [];
  }
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  return parseRatingRows(picked.run.metrics, picked.run.tags)
    .sort((left, right) => right.value - left.value)
    .flatMap((row, index) => {
      const candidate = byId.get(row.candidateId);
      return candidate
        ? [{ candidateId: candidate.id, label: buildLabel(candidate, candidates), rank: index + 1 }]
        : [];
    });
};
