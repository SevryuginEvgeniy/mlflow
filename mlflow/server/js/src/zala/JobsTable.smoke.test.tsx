/**
 * Смоук таблицы очереди (Ф9, тикет T6).
 *
 * Каждое состояние T-S1…T-S12 из спеки §5.6 достигается пропсами и
 * проверяется по обязательному поведению: тексты, роли, доступность,
 * вызовы колбэков. Стили и цвета не сверяются — только структура.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaJob } from './jobsApi';
import { JobsTable } from './JobsTable';
import type { JobsTableProps } from './JobsTable';

const job = (overrides: Partial<ZalaJob> = {}): ZalaJob => ({
  jobId: 'job-0001-aaaa',
  taskName: 'hle',
  status: 'pending',
  model: 'GLM',
  dataset: 'hle',
  scheduledAt: null,
  createdAt: '2026-01-01T10:00:00Z',
  startedAt: null,
  finishedAt: null,
  attempts: 0,
  progressDone: 0,
  progressTotal: null,
  error: null,
  rolledOver: false,
  experiment: 'zalabench',
  groupId: null,
  priority: 0,
  timeLimitS: null,
  modelRoles: {},
  queueAhead: 0,
  judgeKinds: [],
  ...overrides,
});

const buildProps = (overrides: Partial<JobsTableProps> = {}): JobsTableProps => ({
  jobs: [],
  total: 0,
  page: 1,
  pageSize: 50,
  selection: [],
  expandedGroups: [],
  collapsedGroups: [],
  loading: false,
  loadError: null,
  offline: false,
  hasToken: true,
  onToggle: jest.fn(),
  onToggleGroup: jest.fn(),
  onSelectAll: jest.fn(),
  onPage: jest.fn(),
  onSize: jest.fn(),
  onCancel: jest.fn(),
  onRetry: jest.fn(),
  onDelete: jest.fn(),
  onBulk: jest.fn(),
  onCancelGroup: jest.fn(),
  onRefresh: jest.fn(),
  onOpenRun: jest.fn(),
  ...overrides,
});

const renderTable = (overrides: Partial<JobsTableProps> = {}) => {
  const props = buildProps(overrides);
  renderWithIntl(
    <DesignSystemProvider>
      <JobsTable {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

const byComponentId = (componentId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
  expect(node).not.toBeNull();
  return node as HTMLElement;
};

const rows = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[role="row"]'));

describe('JobsTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('T-S1: пустая очередь — приглашение и неактивная пагинация', () => {
    renderTable();
    expect(screen.getByText('В очереди пока пусто')).toBeTruthy();
    expect(screen.getByText('Новая задача')).toBeTruthy();
    expect(screen.getByText('0 из 0')).toBeTruthy();
    expect((byComponentId('zala.jobs.pager.prev') as HTMLButtonElement).disabled).toBe(true);
    expect((byComponentId('zala.jobs.pager.next') as HTMLButtonElement).disabled).toBe(true);
  });

  it('T-S2: загрузка — семь скелетонов и «Обновляем…»', () => {
    renderTable({ loading: true });
    expect(screen.getByText('Обновляем…')).toBeTruthy();
    // Первая строка — заголовок таблицы, дальше — скелетоны.
    expect(rows().length - 1).toBe(7);
  });

  it('T-S3: ошибка загрузки — баннер danger с повтором, пустая таблица', () => {
    renderTable({ loadError: 'HTTP 500' });
    const banner = byComponentId('zala.jobs.table.load_error');
    expect(banner.getAttribute('role')).toBe('alert');
    expect(screen.getAllByText(/API недоступен/).length).toBeGreaterThan(0);
    expect(screen.getByText('Повторить')).toBeTruthy();
  });

  it('T-S4: нет токена — баннер с вводом токена и притушенные действия', () => {
    renderTable({ hasToken: false, jobs: [job()], total: 1 });
    expect(screen.getByText(/Токен не задан/)).toBeTruthy();
    expect(screen.getByText('Ввести токен')).toBeTruthy();
    expect(byComponentId('zala.jobs.table.row')).toBeTruthy();
  });

  it('T-S5: обычный список — плоские строки без групп', () => {
    renderTable({ jobs: [job(), job({ jobId: 'job-0002-bbbb', taskName: 'gsm8k' })], total: 2 });
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(2);
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.group"]').length).toBe(0);
    expect(screen.getByText('gsm8k')).toBeTruthy();
  });

  it('T-S6: группа свёрнута — одна строка группы с прогрессом', () => {
    renderTable({
      jobs: [job({ groupId: 'grp-1', status: 'done' }), job({ jobId: 'job-0002-bbbb', groupId: 'grp-1' })],
      total: 2,
      // Задача `pending` раскрывает группу по умолчанию — сворачиваем вручную.
      collapsedGroups: ['grp-1'],
    });
    const group = byComponentId('zala.jobs.table.group');
    expect(group.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Группа')).toBeTruthy();
    expect(screen.getByText('1/2 готово')).toBeTruthy();
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(0);
  });

  it('T-S7: группа раскрыта — дети с индивидуальными статусами', () => {
    renderTable({
      jobs: [
        job({ groupId: 'grp-1', status: 'done' }),
        job({ jobId: 'job-0002-bbbb', groupId: 'grp-1', status: 'failed', error: 'boom' }),
      ],
      total: 2,
      expandedGroups: ['grp-1'],
    });
    expect(byComponentId('zala.jobs.table.group').getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(2);
    expect(screen.getByText('boom')).toBeTruthy();
  });

  it('T-S13: заголовок группы узнаваем без раскрытия — модель, датасеты, время', () => {
    renderTable({
      jobs: [
        job({ groupId: 'grp-94614363', model: 'Kimi-K3.1-Pro', dataset: 'hle', status: 'done' }),
        job({
          jobId: 'job-0002-bbbb',
          groupId: 'grp-94614363',
          model: 'Kimi-K3.1-Pro',
          dataset: 'simpleqa_verified',
          status: 'done',
        }),
      ],
      total: 2,
      collapsedGroups: ['grp-94614363'],
    });
    const group = byComponentId('zala.jobs.table.group');
    const label = group.textContent ?? '';
    expect(label).toContain('Kimi-K3.1-Pro');
    expect(label).toContain('hle');
    expect(label).toContain('simpleqa_verified');
    // Заголовок, датасеты и модель — в одной ячейке, время — в колонке «Создан».
    const cells = [...group.querySelectorAll('[role="cell"]')].map((cell) => cell.textContent ?? '');
    expect(cells[1]).toContain('Группа');
    expect(cells[1]).toContain('hle');
    expect(cells[1]).toContain('Kimi-K3.1-Pro');
    expect(cells[3]).toMatch(/\d{2}\.\d{2}\.\d{4}\d{2}:\d{2}:\d{2}/);
    // Полный group_id — в title, чтобы его можно было прочитать без раскрытия.
    expect(group.querySelector('[title]')?.getAttribute('title')).toContain('grp-94614363');
  });

  it('T-S14: группа с running раскрыта по умолчанию', () => {
    renderTable({
      jobs: [
        job({ groupId: 'grp-1', status: 'running' }),
        job({ jobId: 'job-0002-bbbb', groupId: 'grp-1', status: 'done' }),
      ],
      total: 2,
    });
    expect(byComponentId('zala.jobs.table.group').getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(2);
  });

  it('T-S15: старая готовая группа свёрнута по умолчанию', () => {
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    renderTable({
      jobs: [
        job({ groupId: 'grp-1', status: 'done', createdAt: old }),
        job({ jobId: 'job-0002-bbbb', groupId: 'grp-1', status: 'done', createdAt: old }),
      ],
      total: 2,
    });
    expect(byComponentId('zala.jobs.table.group').getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(0);
  });

  it('T-S16: ручное сворачивание перекрывает дефолт свежей группы', () => {
    const fresh = new Date().toISOString();
    renderTable({
      jobs: [job({ groupId: 'grp-1', status: 'running', createdAt: fresh })],
      total: 1,
      collapsedGroups: ['grp-1'],
    });
    expect(byComponentId('zala.jobs.table.group').getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(0);
  });

  it('T-S17: ручное раскрытие перекрывает дефолт старой группы', () => {
    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
    renderTable({
      jobs: [job({ groupId: 'grp-1', status: 'done', createdAt: old })],
      total: 1,
      expandedGroups: ['grp-1'],
    });
    expect(byComponentId('zala.jobs.table.group').getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(1);
  });

  it('T-S8: работа — прогресс, «Остановить», ожидание воркера, partial', () => {
    renderTable({
      jobs: [
        job({ jobId: 'job-run', status: 'running', progressDone: 3, progressTotal: 10 }),
        job({ jobId: 'job-pending', status: 'pending', queueAhead: 2 }),
        job({ jobId: 'job-partial', status: 'partial', progressDone: 1, progressTotal: 4 }),
        job({ jobId: 'job-retry', status: 'retrying' }),
      ],
      total: 4,
    });
    expect(screen.getByText('Остановить')).toBeTruthy();
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.getByText('ждёт воркера · 2 впереди')).toBeTruthy();
    expect(screen.getByText('1 из 4 сэмплов, прервано')).toBeTruthy();
    expect(screen.getByText('повтор')).toBeTruthy();
  });

  it('E10: running после восстановления — сохранённый прогресс и следующий сэмпл', () => {
    renderTable({
      jobs: [
        job({ jobId: 'job-resumed', status: 'running', attempts: 2, progressDone: 30, progressTotal: 100 }),
        job({ jobId: 'job-first-run', status: 'running', attempts: 1, progressDone: 3, progressTotal: 10 }),
      ],
      total: 2,
    });
    const resumed = byComponentId('zala.jobs.row.resumed');
    expect(resumed.textContent).toBe('Возобновлён · сохранено 30 · следующий №31');
    expect(document.querySelectorAll('[data-component-id="zala.jobs.row.resumed"]').length).toBe(1);
  });

  it('T-S9: выделение — панель массовых действий', async () => {
    const props = renderTable({ jobs: [job()], total: 1, selection: ['job-0001-aaaa'] });
    expect(screen.getByText('Выбрано 1')).toBeTruthy();
    expect(byComponentId('zala.jobs.bulk.cancel')).toBeTruthy();
    expect(byComponentId('zala.jobs.bulk.delete')).toBeTruthy();
    expect(byComponentId('zala.jobs.bulk.retry')).toBeTruthy();
    await userEvent.click(screen.getByText('Удалить'));
    expect(props.onBulk).toHaveBeenCalledWith('delete');
  });

  it('T-S10: фильтр без результатов — пустое состояние со сбросом', () => {
    renderTable({ filtersActive: true });
    expect(screen.getByText('Ничего не найдено')).toBeTruthy();
    expect(screen.getByText('Сбросить фильтры')).toBeTruthy();
  });

  it('T-S11: ошибка действия — тост danger, строки на месте', () => {
    renderTable({ jobs: [job()], total: 1, actionError: 'нельзя удалить running' });
    const toast = byComponentId('zala.jobs.action_error');
    expect(toast.getAttribute('role')).toBe('status');
    expect(screen.getByText('нельзя удалить running')).toBeTruthy();
    expect(document.querySelectorAll('[data-component-id="zala.jobs.table.row"]').length).toBe(1);
  });

  it('T-S12: конец списка — «Y из Y», пагинация неактивна', () => {
    renderTable({ jobs: [job(), job({ jobId: 'job-0002-bbbb' })], total: 2, pageSize: 50 });
    expect(screen.getByText('2 из 2')).toBeTruthy();
    expect((byComponentId('zala.jobs.pager.prev') as HTMLButtonElement).disabled).toBe(true);
    expect((byComponentId('zala.jobs.pager.next') as HTMLButtonElement).disabled).toBe(true);
  });

  it('держит componentId из спеки §9.2', () => {
    renderTable({
      jobs: [job({ groupId: 'grp-1' }), job({ jobId: 'job-0002-bbbb', groupId: 'grp-1', status: 'running' })],
      total: 2,
      selection: ['job-0001-aaaa'],
      expandedGroups: ['grp-1'],
    });
    const ids = Array.from(document.querySelectorAll('[data-component-id]')).map((node) =>
      node.getAttribute('data-component-id'),
    );
    for (const id of [
      'zala.jobs.table.select_all',
      'zala.jobs.table.row',
      'zala.jobs.table.group',
      'zala.jobs.bulk.cancel',
      'zala.jobs.bulk.delete',
      'zala.jobs.bulk.retry',
      'zala.jobs.pager.next',
      'zala.jobs.pager.prev',
      'zala.jobs.pager.size',
      'zala.jobs.cancel',
      'zala.jobs.task_header',
      'zala.jobs.model_header',
      'zala.jobs.status_header',
      'zala.jobs.created_header',
      'zala.jobs.duration_header',
      'zala.jobs.attempts_header',
      'zala.jobs.error_header',
      'zala.jobs.actions_header',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('зовёт колбэки выделения и действий', async () => {
    const props = renderTable({ jobs: [job()], total: 1 });
    await userEvent.click(screen.getByLabelText('Выбрать все на странице'));
    expect(props.onSelectAll).toHaveBeenCalled();
    expect(jest.mocked(props.onSelectAll).mock.calls[0][0]).toBe(true);
    await userEvent.click(screen.getByLabelText('Выбрать задачу job-0001'));
    expect(props.onToggle).toHaveBeenCalledWith('job-0001-aaaa', true);
    await userEvent.click(screen.getByLabelText('Действия с задачей job-0001'));
    await userEvent.click(await screen.findByText('Удалить'));
    expect(props.onDelete).toHaveBeenCalledWith('job-0001-aaaa');
  });

  it('зовёт колбэки группы и пагинации', async () => {
    const props = renderTable({
      jobs: [job({ groupId: 'grp-1' }), job({ jobId: 'job-0002-bbbb', groupId: 'grp-1' })],
      total: 120,
      page: 2,
    });
    // Задачи `pending` — группа раскрыта по умолчанию, кнопка сворачивает.
    await userEvent.click(screen.getByLabelText(/Свернуть составной прогон/));
    expect(props.onToggleGroup).toHaveBeenCalledWith('grp-1');
    await userEvent.click(byComponentId('zala.jobs.pager.next'));
    expect(props.onPage).toHaveBeenCalledWith(3);
  });
});

/**
 * P3: расписание видно всегда, «отложена» и отсчёт — только пока задача ждёт
 * назначенного времени. У завершённой задачи расписание — единственный след
 * того, что запуск был отложен.
 */
describe('P3: время старта и отложенный запуск', () => {
  it('время старта видно у завершённой задачи', () => {
    renderTable({
      jobs: [job({ status: 'done', scheduledAt: '2026-01-01T09:30:00Z' })],
      total: 1,
    });
    const start = byComponentId('zala.jobs.row.scheduled_start');
    expect(start.textContent).toMatch(/^старт: \d{2}\.\d{2} \d{2}:\d{2}$/);
    // Задача уже отработала: бейджа «отложена» и отсчёта нет.
    expect(screen.queryByText('отложена')).toBeNull();
  });

  it('отложенная задача: бейдж «отложена», старт и обратный отсчёт', () => {
    const later = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    renderTable({ jobs: [job({ status: 'pending', scheduledAt: later })], total: 1 });
    expect(screen.getByText('отложена')).toBeTruthy();
    expect(byComponentId('zala.jobs.row.scheduled_start').textContent).toMatch(/^старт: \d{2}\.\d{2} \d{2}:\d{2}$/);
    expect(screen.getByText(/^через 2 ч/)).toBeTruthy();
    // «ждёт воркера» отложенной задаче не показываем — она ждёт времени.
    expect(screen.queryByText(/ждёт воркера/)).toBeNull();
  });

  it('без расписания строки старта нет', () => {
    renderTable({ jobs: [job({ status: 'done' })], total: 1 });
    expect(document.querySelector('[data-component-id="zala.jobs.row.scheduled_start"]')).toBeNull();
  });
});
