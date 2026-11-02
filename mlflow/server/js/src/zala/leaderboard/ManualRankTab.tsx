/**
 * T7 (#38) — вкладка «Ручной топ» (спека §3.6, E30).
 *
 * Две колонки рядом: слева редакторский порядок (перетаскивание и кнопки
 * вверх/вниз), справа сверка с авторангом и история правок. Расхождение
 * подсвечено: ручное место выше расчёта — предупреждение.
 *
 * Каждое изменение сразу сохраняется `PUT` с ревизией; 409 значит, что
 * порядок изменили в другой вкладке, — показываем баннер с текущим
 * состоянием сервера и кнопкой перечитывания. Отмена — локальный стек
 * прежних порядков (не глубже `UNDO_LIMIT`), сама отмена тоже сохраняется.
 *
 * Вёрстка — компоненты DuBois; кастом (курсор, приглушение перетаскиваемой
 * строки) — через `css` с токенами темы.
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
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import {
  ManualRankConflictError,
  authorFromStorage,
  describeHistory,
  diffRanks,
  fetchAutoRows,
  fetchManualRank,
  fetchManualRankHistory,
  formatTimestamp,
  moveOrder,
  popUndo,
  pushUndo,
  removeFromManualRank,
  saveManualRank,
  type AutoRow,
  type ManualRankHistoryEntry,
  type ManualRankState,
} from './manualRankApi';

export interface ManualRankTabProps {
  /** Токен API (`X-Zala-Token`); пусто — запросы без него. */
  token?: string;
  /** Строки авторанга из каркаса; без них вкладка грузит их сама. */
  autoRows?: AutoRow[];
  /** Порядок изменился — каркас перечитывает строки. */
  onChanged?: () => void;
}

export const ManualRankTab = ({ token = '', autoRows, onChanged }: ManualRankTabProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const [state, setState] = useState<ManualRankState>({ revision: 0, items: [] });
  const [auto, setAuto] = useState<AutoRow[]>(autoRows ?? []);
  const [history, setHistory] = useState<ManualRankHistoryEntry[]>([]);
  const [undoStack, setUndoStack] = useState<string[][]>([]);
  const [conflict, setConflict] = useState<ManualRankState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const author = useMemo(authorFromStorage, []);

  const order = useMemo(() => state.items.map((item) => item.candidateId), [state.items]);
  const diffs = useMemo(() => diffRanks(order, auto), [auto, order]);
  const autoById = useMemo(() => new Map(auto.map((row) => [row.candidateId, row])), [auto]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [manual, entries, rows] = await Promise.all([
        fetchManualRank(token),
        fetchManualRankHistory(token).catch(() => []),
        autoRows ? Promise.resolve(autoRows) : fetchAutoRows(token).catch(() => []),
      ]);
      setState(manual);
      setHistory(entries);
      setAuto(rows);
      setConflict(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  }, [autoRows, token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = useCallback(
    async (next: string[], remember: boolean) => {
      setSaving(true);
      setError(null);
      if (remember) {
        setUndoStack((current) => pushUndo(current, order));
      }
      // Оптимистично: строки переставляются сразу, сервер догоняет.
      setState((current) => ({
        revision: current.revision,
        items: next.map((candidateId, index) => {
          const previous = current.items.find((item) => item.candidateId === candidateId);
          return {
            candidateId,
            position: index + 1,
            author: previous?.author ?? author,
            updatedAt: previous?.updatedAt ?? new Date().toISOString(),
          };
        }),
      }));
      try {
        const revision = await saveManualRank(token, state.revision, next, author);
        setState((current) => ({ revision, items: current.items }));
        setHistory(await fetchManualRankHistory(token));
        onChanged?.();
      } catch (caught) {
        await reload();
        if (caught instanceof ManualRankConflictError) {
          setConflict({ revision: caught.revision, items: caught.items });
        } else {
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      } finally {
        setSaving(false);
      }
    },
    [author, onChanged, order, reload, state.revision, token],
  );

  const move = useCallback(
    (from: number, to: number) => {
      const next = moveOrder(order, from, to);
      if (next !== order) {
        void save(next, true);
      }
    },
    [order, save],
  );

  const undo = useCallback(() => {
    const popped = popUndo(undoStack);
    if (!popped.order) {
      return;
    }
    setUndoStack(popped.stack);
    void save(popped.order, false);
  }, [save, undoStack]);

  const autofill = useCallback(() => {
    void save(
      auto.map((row) => row.candidateId),
      true,
    );
  }, [auto, save]);

  const remove = useCallback(
    async (candidateId: string) => {
      setSaving(true);
      setError(null);
      try {
        await removeFromManualRank(token, candidateId);
        setUndoStack((current) => pushUndo(current, order));
        await reload();
        onChanged?.();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setSaving(false);
      }
    },
    [onChanged, order, reload, token],
  );

  if (loading) {
    return <Spinner />;
  }

  const banner = (
    <Alert
      type="info"
      componentId="zala.leaderboard.manual.banner"
      message="Ручной порядок — редакторское решение"
      description="Авторанг показан рядом для сверки, расхождение подсвечено. В основной таблице порядок берётся отсюда."
      action={
        <Button componentId="zala.leaderboard.manual.undo" onClick={undo} disabled={undoStack.length === 0 || saving}>
          Отменить
        </Button>
      }
    />
  );

  const conflictBanner = conflict && (
    <Alert
      type="warning"
      componentId="zala.leaderboard.manual.conflict"
      message="Порядок изменили в другой вкладке"
      description={`Сервер вернул ревизию ${conflict.revision}. Перечитайте порядок, иначе правка затрёт чужую.`}
      action={
        <Button componentId="zala.leaderboard.manual.refresh" onClick={() => void reload()}>
          Обновить
        </Button>
      }
    />
  );

  const errorBanner = error && <Alert type="error" componentId="zala.leaderboard.manual.error" message={error} />;

  if (order.length === 0) {
    return (
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}>
        {banner}
        {conflictBanner}
        {errorBanner}
        <div
          css={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: theme.spacing.md,
            minHeight: 320,
            width: '100%',
            '& > div': {
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
            },
          }}
        >
          <Empty
            title="Порядок не задан"
            description={
              <Typography.Text>
                Строки идут по авторангу. Задайте порядок вручную — он попадёт в основную таблицу и матрицу.
              </Typography.Text>
            }
          />
          <Button
            componentId="zala.leaderboard.manual.empty.autofill"
            onClick={autofill}
            disabled={auto.length === 0 || saving}
          >
            Задать порядок по авторангу
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}>
      {banner}
      {conflictBanner}
      {errorBanner}

      <div
        css={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: theme.spacing.md,
          alignItems: 'start',
        }}
      >
        <div
          css={{
            display: 'flex',
            flexDirection: 'column',
            gap: theme.spacing.sm,
            padding: theme.spacing.md,
            border: `1px solid ${theme.colors.border}`,
            borderRadius: theme.borders.borderRadiusMd,
          }}
        >
          <Typography.Title level={4} css={{ marginBottom: 0 }}>
            Порядок вручную
          </Typography.Title>
          <Table noMinHeight>
            {order.map((candidateId, index) => {
              const row = autoById.get(candidateId);
              const autoRank = row?.rank;
              const divergent = autoRank !== undefined && autoRank !== index + 1;
              return (
                <TableRow
                  key={candidateId}
                  draggable
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null) {
                      move(dragIndex, index);
                    }
                    setDragIndex(null);
                  }}
                  css={{
                    cursor: 'grab',
                    opacity: dragIndex === index ? 0.45 : 1,
                  }}
                >
                  <TableCell css={{ flex: 0.2, color: theme.colors.textSecondary }}>⠿</TableCell>
                  <TableCell css={{ flex: 0.3, fontVariantNumeric: 'tabular-nums' }}>{index + 1}</TableCell>
                  <TableCell css={{ flex: 2 }}>{row?.label ?? candidateId}</TableCell>
                  <TableCell css={{ flex: 0.7 }}>
                    <Tag componentId="zala.leaderboard.manual.auto" color={divergent ? 'lemon' : 'lime'}>
                      {autoRank === undefined ? 'авто —' : `авто ${autoRank}`}
                    </Tag>
                  </TableCell>
                  <TableCell css={{ flex: 1.2, gap: theme.spacing.xs }}>
                    <Button
                      componentId="zala.leaderboard.manual.up"
                      onClick={() => move(index, index - 1)}
                      disabled={index === 0 || saving}
                    >
                      ↑
                    </Button>
                    <Button
                      componentId="zala.leaderboard.manual.down"
                      onClick={() => move(index, index + 1)}
                      disabled={index === order.length - 1 || saving}
                    >
                      ↓
                    </Button>
                    <Button
                      componentId="zala.leaderboard.manual.remove"
                      onClick={() => void remove(candidateId)}
                      disabled={saving}
                    >
                      Убрать
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </Table>
        </div>

        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.md }}>
          <div
            css={{
              display: 'flex',
              flexDirection: 'column',
              gap: theme.spacing.sm,
              padding: theme.spacing.md,
              border: `1px solid ${theme.colors.border}`,
              borderRadius: theme.borders.borderRadiusMd,
            }}
          >
            <Typography.Title level={4} css={{ marginBottom: 0 }}>
              Сверка
            </Typography.Title>
            <Table noMinHeight>
              {diffs.map((row) => (
                <TableRow key={row.candidateId}>
                  <TableCell css={{ flex: 2 }}>{row.label}</TableCell>
                  <TableCell css={{ flex: 0.4, fontVariantNumeric: 'tabular-nums' }}>{row.manual}</TableCell>
                  <TableCell css={{ flex: 0.4, fontVariantNumeric: 'tabular-nums' }}>{row.auto}</TableCell>
                  <TableCell
                    css={{
                      flex: 0.5,
                      fontVariantNumeric: 'tabular-nums',
                      color:
                        row.delta > 0
                          ? theme.colors.textValidationWarning
                          : row.delta < 0
                            ? theme.colors.textValidationSuccess
                            : theme.colors.textSecondary,
                    }}
                  >
                    {row.delta > 0 ? `+${row.delta}` : row.delta}
                  </TableCell>
                </TableRow>
              ))}
            </Table>
            <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
              Δ = авторанг − ручное место. Красное — поставили выше расчёта, зелёное — ниже.
            </Typography.Text>
          </div>

          <div
            css={{
              display: 'flex',
              flexDirection: 'column',
              gap: theme.spacing.sm,
              padding: theme.spacing.md,
              border: `1px solid ${theme.colors.border}`,
              borderRadius: theme.borders.borderRadiusMd,
            }}
          >
            <Typography.Title level={4} css={{ marginBottom: 0 }}>
              История правок
            </Typography.Title>
            {history.length === 0 ? (
              <Typography.Text css={{ color: theme.colors.textSecondary }}>Правок ещё не было.</Typography.Text>
            ) : (
              <Table noMinHeight>
                {history.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell css={{ flex: 0.9, color: theme.colors.textSecondary }}>
                      {formatTimestamp(entry.at)}
                    </TableCell>
                    <TableCell css={{ flex: 0.9 }}>{entry.author}</TableCell>
                    <TableCell css={{ flex: 2 }}>{describeHistory(entry)}</TableCell>
                  </TableRow>
                ))}
              </Table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ManualRankTab;
