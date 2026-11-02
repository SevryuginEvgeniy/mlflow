/**
 * T8 (#39) — блок «скрытые» (спека §3.7, E5–E6).
 *
 * Скрытый кандидат не удалён: он остаётся в реестре и в прогонах, ссылки
 * прогонов целы. Блок показывает причину, автора и дату скрытия и
 * возвращает кандидата кнопкой «Показать снова» (идемпотентный `DELETE`).
 *
 * Данные берутся из `fetchHiddenDetailed` (`GET /candidates?hidden=true`):
 * блок обязан показать причину, автора и дату, поэтому маппер отдаёт их
 * целиком. Всё остальное — компоненты DuBois, кастом только через `css`
 * с токенами темы.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Table, TableCell, TableRow, Typography, useDesignSystemTheme } from '@databricks/design-system';

import { getApiBase } from '../jobsApi';
import { readableName } from './leaderboardApi';

/** Скрытый кандидат с причиной и автором скрытия. */
export interface HiddenCandidate {
  id: string;
  displayName: string;
  reason: string;
  author: string;
  hiddenAt: string;
}

export interface HiddenBlockProps {
  token: string;
  /** Что-то изменилось — страница перезагружает данные. */
  onChanged: () => void;
}

/** Скрытые кандидаты с причиной, автором и датой (§3.7). */
export const fetchHiddenDetailed = async (token: string): Promise<HiddenCandidate[]> => {
  const response = await fetch(`${getApiBase()}/candidates?hidden=true`, {
    headers: token ? { 'X-Zala-Token': token } : {},
  });
  if (!response.ok) {
    throw new Error(`GET /candidates?hidden=true: HTTP ${response.status}`);
  }
  const payload = (await response.json()) as { candidates?: Array<Record<string, unknown>> };
  return (payload.candidates ?? []).map((item) => ({
    id: String(item['id'] ?? ''),
    displayName: String(item['display_name'] ?? item['id'] ?? ''),
    reason: String(item['reason'] ?? '—'),
    author: String(item['author'] ?? '—'),
    hiddenAt: String(item['hidden_at'] ?? ''),
  }));
};

/** Вернуть скрытого кандидата (§3.7, E5). */
export const unhide = async (candidateId: string, token: string): Promise<void> => {
  const response = await fetch(`${getApiBase()}/candidates/${encodeURIComponent(candidateId)}/hide`, {
    method: 'DELETE',
    headers: token ? { 'X-Zala-Token': token } : {},
  });
  if (!response.ok) {
    throw new Error(`DELETE /candidates/${candidateId}/hide: HTTP ${response.status}`);
  }
};

/** Дата скрытия: день и время, без секунд. */
export const formatHiddenAt = (value: string): string => {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return `${date.toLocaleDateString('ru-RU')} ${date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
};

export const HiddenBlock = ({ token, onChanged }: HiddenBlockProps): JSX.Element => {
  const { theme } = useDesignSystemTheme();
  const [items, setItems] = useState<HiddenCandidate[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setItems(await fetchHiddenDetailed(token));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleUnhide = async (candidateId: string) => {
    try {
      await unhide(candidateId, token);
      await reload();
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      <div css={{ display: 'flex', alignItems: 'baseline', gap: theme.spacing.sm, flexWrap: 'wrap' }}>
        <Typography.Title level={4} css={{ marginBottom: 0 }}>
          {`Скрытые кандидаты (${items.length})`}
        </Typography.Title>
        <Typography.Text size="sm" css={{ color: theme.colors.textSecondary }}>
          не удалены, ссылки прогонов целы
        </Typography.Text>
      </div>

      {error && <Alert type="error" componentId="zala.leaderboard.hidden.error" message={error} />}

      {items.length === 0 ? (
        <Typography.Text css={{ color: theme.colors.textSecondary }}>Скрытых нет.</Typography.Text>
      ) : (
        <Table noMinHeight>
          {items.map((candidate) => (
            <TableRow key={candidate.id}>
              <TableCell css={{ flex: 2 }} title={candidate.id}>
                {readableName(candidate.displayName) || candidate.id}
              </TableCell>
              <TableCell css={{ flex: 2, color: theme.colors.textSecondary }}>{candidate.reason}</TableCell>
              <TableCell css={{ flex: 1.4, color: theme.colors.textSecondary }}>
                {`${candidate.author} · ${formatHiddenAt(candidate.hiddenAt)}`}
              </TableCell>
              <TableCell css={{ flex: 1, justifyContent: 'flex-end' }}>
                <Button componentId="zala.leaderboard.hidden.unhide" onClick={() => void handleUnhide(candidate.id)}>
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

export default HiddenBlock;
