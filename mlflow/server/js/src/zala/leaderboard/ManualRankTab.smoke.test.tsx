import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import ManualRankTab from './ManualRankTab';

const AUTO = [
  { candidateId: 'cand-a', label: 'GLM', rank: 1 },
  { candidateId: 'cand-b', label: 'DS', rank: 2 },
];

const MANUAL = {
  revision: 4,
  items: [
    { candidate_id: 'cand-b', position: 1, author: 'alice', updated_at: '2026-11-02T10:00:00Z' },
    { candidate_id: 'cand-a', position: 2, author: 'alice', updated_at: '2026-11-02T10:00:00Z' },
  ],
};

const HISTORY = {
  items: [
    {
      id: 7,
      candidate_id: 'cand-b',
      action: 'moved',
      from_position: 2,
      to_position: 1,
      author: 'alice',
      at: '2026-11-02T10:00:00Z',
    },
  ],
};

type Reply = { status?: number; body?: unknown };

const mockFetch = (putReply: Reply = {}) => {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    let reply: Reply = { status: 200, body: {} };
    if (url.includes('/ranking/history')) {
      reply = { body: HISTORY };
    } else if (url.includes('/ranking/manual') && method === 'GET') {
      reply = { body: MANUAL };
    } else if (url.includes('/ranking/manual') && method === 'PUT') {
      reply = putReply.status ? putReply : { body: { revision: 5 } };
    }
    return {
      ok: (reply.status ?? 200) < 400,
      status: reply.status ?? 200,
      json: async () => reply.body ?? {},
    } as Response;
  }) as unknown as typeof fetch;
};

const renderTab = () =>
  renderWithIntl(
    <DesignSystemProvider>
      <ManualRankTab token="t" autoRows={AUTO} />
    </DesignSystemProvider>,
  );

describe('ManualRankTab', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('рисует две колонки, сверку и историю', async () => {
    mockFetch();
    renderTab();
    await screen.findByText('Порядок вручную');
    expect(screen.getByText('Сверка')).toBeTruthy();
    expect(screen.getByText('История правок')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    expect(screen.getAllByText(/авто \d/).length).toBe(2);
  });

  it('пустой топ — «порядок не задан» и кнопка авторанга', async () => {
    mockFetch();
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('/ranking/history') ? { items: [] } : { revision: 0, items: [] };
      return { ok: true, status: 200, json: async () => body } as Response;
    }) as unknown as typeof fetch;
    renderTab();
    await screen.findByText('Порядок не задан');
    expect(screen.getByText('Задать порядок по авторангу')).toBeTruthy();
  });

  it('кнопка «вверх» шлёт PUT с ревизией и новым порядком', async () => {
    mockFetch();
    renderTab();
    await screen.findByText('Порядок вручную');
    const ups = screen.getAllByText('↑');
    await userEvent.click(ups[1]);
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const put = jest
      .mocked(global.fetch)
      .mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
    expect(put).toBeTruthy();
    const payload = JSON.parse(String((put?.[1] as RequestInit).body));
    expect(payload.expected_revision).toBe(4);
    expect(payload.items.map((item: { candidate_id: string }) => item.candidate_id)).toEqual(['cand-a', 'cand-b']);
  });

  it('409 показывает баннер «другая вкладка» и кнопку обновления', async () => {
    mockFetch({
      status: 409,
      body: {
        revision: 9,
        items: [
          { candidate_id: 'cand-a', position: 1, author: 'bob', updated_at: '2026-11-02T11:00:00Z' },
          { candidate_id: 'cand-b', position: 2, author: 'bob', updated_at: '2026-11-02T11:00:00Z' },
        ],
      },
    });
    renderTab();
    await screen.findByText('Порядок вручную');
    await userEvent.click(screen.getAllByText('↓')[0]);
    await screen.findByText('Порядок изменили в другой вкладке');
    expect(screen.getByText('Обновить')).toBeTruthy();
  });

  it('«Отменить» недоступна, пока нет шагов', async () => {
    mockFetch();
    renderTab();
    await screen.findByText('Порядок вручную');
    const undo = screen.getByText('Отменить').closest('button');
    expect(undo?.hasAttribute('disabled')).toBe(true);
  });
});
