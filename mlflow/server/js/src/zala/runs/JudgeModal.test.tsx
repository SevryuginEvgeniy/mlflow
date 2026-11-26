/**
 * Модалка «Оценить прогон» (E31, §3.6).
 *
 * Сеть подменяется модулем `../jobsApi`: тест не ходит ни в MLflow, ни в
 * сервис (GOTCHAS п.105 — jest из дерева форка).
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import type { ComponentProps } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import { createJudgeJob, listModels, ZalaApiError } from '../jobsApi';
import { JudgeModal } from './JudgeModal';

jest.mock('../jobsApi', () => ({
  listModels: jest.fn(),
  createJudgeJob: jest.fn(),
  ZalaApiError: class ZalaApiError extends Error {
    status: number;

    constructor(message: string, status: number) {
      super(message);
      this.name = 'ZalaApiError';
      this.status = status;
    }
  },
}));

const TOKEN_KEY = 'zala.apiToken';

const job = (jobId: string) => ({
  jobId,
  taskName: 'judge',
  status: 'pending',
  model: 'DS-CLUSTER',
  dataset: '',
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
  judgeKinds: ['single'],
});

const renderModal = (overrides: Partial<ComponentProps<typeof JudgeModal>> = {}) => {
  const props: ComponentProps<typeof JudgeModal> = {
    runId: 'run-0001-aaaa',
    runModel: 'GLM-CLUSTER',
    visible: true,
    onClose: jest.fn(),
    ...overrides,
  };
  const view = renderWithIntl(
    <DesignSystemProvider>
      <JudgeModal {...props} />
    </DesignSystemProvider>,
  );
  return { props, view };
};

const openModelSelect = async () => {
  await userEvent.click(await screen.findByRole('combobox'));
};

describe('E31: модалка «Оценить прогон»', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.setItem(TOKEN_KEY, 'secret-token');
    jest.mocked(listModels).mockResolvedValue(['GLM-CLUSTER', 'DS-CLUSTER']);
    jest.mocked(createJudgeJob).mockResolvedValue(job('job-0001'));
  });

  it('E31: модалка открывается, модель прогона в списке и помечена «эта же модель»', async () => {
    renderModal();
    expect(await screen.findByText('Оценить прогон')).toBeTruthy();
    await openModelSelect();
    expect(await screen.findByText('DS-CLUSTER')).toBeTruthy();
    expect(await screen.findByText('GLM-CLUSTER (эта же модель)')).toBeTruthy();
  });

  it('E31: при visible=false модалка не рисуется', () => {
    renderModal({ visible: false });
    expect(document.querySelector('[data-component-id="zala.judge.modal"]')).toBeNull();
  });

  it('E31: отправка вызывает createJudgeJob с правильным payload', async () => {
    const onSubmitted = jest.fn();
    renderModal({ onSubmitted });
    await openModelSelect();
    await userEvent.click(await screen.findByText('DS-CLUSTER'));
    // P2: `single` отмечен по умолчанию — ручной выбор режима не нужен.
    expect((screen.getByRole('checkbox', { name: 'single' }) as HTMLInputElement).checked).toBe(true);
    const concurrency = document.querySelector<HTMLInputElement>('[data-component-id="zala.judge.concurrency"]');
    expect(concurrency).not.toBeNull();
    await userEvent.clear(concurrency as HTMLInputElement);
    await userEvent.type(concurrency as HTMLInputElement, '8');
    await userEvent.click(document.querySelector('[data-component-id="zala.judge.submit"]') as HTMLElement);

    await waitFor(() =>
      expect(createJudgeJob).toHaveBeenCalledWith(
        {
          runId: 'run-0001-aaaa',
          judgeModel: 'DS-CLUSTER',
          kinds: ['single'],
          referenceRunId: undefined,
          concurrency: 8,
        },
        'secret-token',
      ),
    );
    expect(await screen.findByText('Job job-0001 поставлен в очередь')).toBeTruthy();
    expect(onSubmitted).toHaveBeenCalledWith('job-0001');
  });

  it('E31: pairwise без эталона — ошибка, job не ставится', async () => {
    renderModal();
    await openModelSelect();
    await userEvent.click(await screen.findByText('DS-CLUSTER'));
    await userEvent.click(screen.getByRole('checkbox', { name: 'pairwise' }));
    await userEvent.click(document.querySelector('[data-component-id="zala.judge.submit"]') as HTMLElement);
    expect(await screen.findByText(/Укажите run_id эталона/)).toBeTruthy();
    expect(createJudgeJob).not.toHaveBeenCalled();
  });

  it('P2: судейство запускается без ручного выбора режима — по умолчанию single', async () => {
    renderModal();
    await openModelSelect();
    await userEvent.click(await screen.findByText('DS-CLUSTER'));
    // Ни одного клика по режимам: дефолт `single` уходит в payload как есть.
    await userEvent.click(document.querySelector('[data-component-id="zala.judge.submit"]') as HTMLElement);
    await waitFor(() => expect(createJudgeJob).toHaveBeenCalled());
    expect(jest.mocked(createJudgeJob).mock.calls[0][0].kinds).toEqual(['single']);
  });

  it('E31: все режимы сняты — ошибка, job не ставится', async () => {
    renderModal();
    await openModelSelect();
    await userEvent.click(await screen.findByText('DS-CLUSTER'));
    // Дефолтный `single` снимаем: пустой список режимов по-прежнему ошибка.
    await userEvent.click(screen.getByRole('checkbox', { name: 'single' }));
    await userEvent.click(document.querySelector('[data-component-id="zala.judge.submit"]') as HTMLElement);
    expect(await screen.findByText(/Выберите хотя бы один режим/)).toBeTruthy();
    expect(createJudgeJob).not.toHaveBeenCalled();
  });

  it('E31: без токена — ошибка, job не ставится', async () => {
    sessionStorage.removeItem(TOKEN_KEY);
    renderModal();
    await openModelSelect();
    await userEvent.click(await screen.findByText('DS-CLUSTER'));
    await userEvent.click(document.querySelector('[data-component-id="zala.judge.submit"]') as HTMLElement);
    expect(await screen.findByText(/Токен не задан/)).toBeTruthy();
    expect(createJudgeJob).not.toHaveBeenCalled();
  });

  it('E31: 401 от сервиса — «неверный токен»', async () => {
    jest.mocked(createJudgeJob).mockRejectedValue(new ZalaApiError('Unauthorized', 401));
    renderModal();
    await openModelSelect();
    await userEvent.click(await screen.findByText('DS-CLUSTER'));
    await userEvent.click(document.querySelector('[data-component-id="zala.judge.submit"]') as HTMLElement);
    expect(await screen.findByText(/Неверный токен/)).toBeTruthy();
  });
});

/** Узел по `data-component-id` (GOTCHAS п.201: у div только он, не `componentId`). */
const byComponentId = (componentId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
  expect(node).not.toBeNull();
  return node as HTMLElement;
};

/** Заполнить обязательные поля и отправить форму. */
const submitWithJudge = async () => {
  await openModelSelect();
  await userEvent.click(await screen.findByText('DS-CLUSTER'));
  // Режим `single` уже отмечен по умолчанию (P2).
  await userEvent.click(byComponentId('zala.judge.submit'));
};

describe('§2 спеки 2026-11-10: «разрешить модели судить саму себя»', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sessionStorage.setItem(TOKEN_KEY, 'secret-token');
    jest.mocked(listModels).mockResolvedValue(['GLM-CLUSTER', 'DS-CLUSTER']);
    jest.mocked(createJudgeJob).mockResolvedValue(job('job-0001'));
  });

  it('чекбокс есть, по умолчанию выключен и объясняет последствие', () => {
    renderModal();
    const box = byComponentId('zala.judge.allow_self_judge') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText('Разрешить модели судить саму себя')).toBeTruthy();
    expect(screen.getByText(/вердикты помечаются и в рейтинг не идут/)).toBeTruthy();
  });

  it('по умолчанию allowSelfJudge не передаётся', async () => {
    renderModal();
    await submitWithJudge();
    await waitFor(() => expect(createJudgeJob).toHaveBeenCalled());
    const payload = jest.mocked(createJudgeJob).mock.calls[0][0];
    expect(payload.allowSelfJudge ?? false).toBe(false);
  });

  it('после включения createJudgeJob получает allowSelfJudge: true', async () => {
    renderModal();
    await userEvent.click(byComponentId('zala.judge.allow_self_judge'));
    expect((byComponentId('zala.judge.allow_self_judge') as HTMLInputElement).checked).toBe(true);
    await submitWithJudge();
    await waitFor(() => expect(createJudgeJob).toHaveBeenCalled());
    expect(jest.mocked(createJudgeJob).mock.calls[0][0].allowSelfJudge).toBe(true);
  });

  it('галочка сбрасывается при повторном открытии модалки', async () => {
    const { view } = renderModal();
    await userEvent.click(byComponentId('zala.judge.allow_self_judge'));
    expect((byComponentId('zala.judge.allow_self_judge') as HTMLInputElement).checked).toBe(true);
    const modal = (visible: boolean) => (
      <DesignSystemProvider>
        <JudgeModal runId="run-0001-aaaa" runModel="GLM-CLUSTER" visible={visible} onClose={jest.fn()} />
      </DesignSystemProvider>
    );
    view.rerender(modal(false));
    view.rerender(modal(true));
    await waitFor(() => expect((byComponentId('zala.judge.allow_self_judge') as HTMLInputElement).checked).toBe(false));
  });

  it('после успешной отправки галочка сброшена', async () => {
    renderModal();
    await userEvent.click(byComponentId('zala.judge.allow_self_judge'));
    await submitWithJudge();
    await waitFor(() => expect(createJudgeJob).toHaveBeenCalled());
    await waitFor(() => expect((byComponentId('zala.judge.allow_self_judge') as HTMLInputElement).checked).toBe(false));
  });

  it('модель прогона без флага — submit заблокирован и видна подсказка', async () => {
    renderModal();
    await openModelSelect();
    await userEvent.click(await screen.findByText('GLM-CLUSTER (эта же модель)'));
    expect((byComponentId('zala.judge.submit') as HTMLButtonElement).disabled).toBe(true);
    expect(byComponentId('zala.judge.self_judge_hint').textContent).toMatch(/включите/);
    await userEvent.click(byComponentId('zala.judge.allow_self_judge'));
    expect((byComponentId('zala.judge.submit') as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(byComponentId('zala.judge.submit'));
    await waitFor(() => expect(createJudgeJob).toHaveBeenCalled());
    const payload = jest.mocked(createJudgeJob).mock.calls[0][0];
    expect(payload.judgeModel).toBe('GLM-CLUSTER');
    expect(payload.allowSelfJudge).toBe(true);
  });
});
