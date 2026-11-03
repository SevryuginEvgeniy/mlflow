/**
 * Смоук панели «Новая задача» (Ф9, тикет T1).
 *
 * Панель вынесена из `JobsPage.tsx` в `JobComposer.tsx` без изменения
 * поведения. Тест рендерит её с полным набором пропсов и проверяет, что
 * контролы и их `componentId` на месте, а сеттеры вызываются.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaDatasetSummary } from './datasetsApi';
import { JobComposer } from './JobComposer';
import type { JobComposerProps } from './JobComposer';

const dataset = (name: string, kind: 'local' | 'external', tasks: string[] = []): ZalaDatasetSummary => ({
  name,
  path: `/data/${name}`,
  snapshotHash: 'hash',
  samples: 10,
  channels: {},
  updatedAt: '2026-01-01T00:00:00Z',
  warnings: [],
  kind,
  revision: null,
  roles: {},
  tasks,
  description: '',
});

const buildProps = (overrides: Partial<JobComposerProps> = {}): JobComposerProps => ({
  selection: ['hle'],
  onSelectionToggle: jest.fn(),
  model: 'GLM',
  setModel: jest.fn(),
  modelOptions: ['GLM', 'DS-CLUSTER'],
  experiment: 'zalabench',
  setExperiment: jest.fn(),
  experimentOptions: ['zalabench'],
  newExperiment: '',
  setNewExperiment: jest.fn(),
  runName: '',
  setRunName: jest.fn(),
  seed: '42',
  setSeed: jest.fn(),
  epochs: '1',
  setEpochs: jest.fn(),
  maxSamples: '1',
  setMaxSamples: jest.fn(),
  ctxMin: '50000',
  setCtxMin: jest.fn(),
  ctxMax: '300000',
  setCtxMax: jest.fn(),
  turnMin: '5000',
  setTurnMin: jest.fn(),
  turnMax: '50000',
  setTurnMax: jest.fn(),
  durationMin: '30',
  setDurationMin: jest.fn(),
  scheduledAt: '',
  setScheduledAt: jest.fn(),
  priority: '0',
  setPriority: jest.fn(),
  timeLimitMinutes: '',
  setTimeLimitMinutes: jest.fn(),
  modelRoles: {},
  setModelRoles: jest.fn(),
  availableRoles: {},
  temperature: '0.8',
  setTemperature: jest.fn(),
  maxTokens: '',
  setMaxTokens: jest.fn(),
  sampleLimit: '',
  setSampleLimit: jest.fn(),
  reasoningEffort: 'auto',
  setReasoningEffort: jest.fn(),
  sandbox: 'auto',
  setSandbox: jest.fn(),
  systemPrompt: '',
  setSystemPrompt: jest.fn(),
  topP: '',
  setTopP: jest.fn(),
  topK: '',
  setTopK: jest.fn(),
  advancedOpen: false,
  setAdvancedOpen: jest.fn(),
  token: 'secret',
  hasToken: true,
  estimate: null,
  estimateError: null,
  isSubmitting: false,
  submitError: null,
  submitNotice: null,
  setSubmitNotice: jest.fn(),
  onSubmit: jest.fn(),
  externalDatasets: [dataset('hle', 'external'), dataset('longctx_stress', 'external')],
  localTaskDatasets: [dataset('math_tooluse', 'local', ['math_calc'])],
  serviceTasks: ['hello'],
  localDataset: 'various_eval_dev',
  ...overrides,
});

const renderComposer = (overrides: Partial<JobComposerProps> = {}) => {
  const props = buildProps(overrides);
  renderWithIntl(
    <DesignSystemProvider>
      <JobComposer {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

const byComponentId = (componentId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
  expect(node).not.toBeNull();
  return node as HTMLElement;
};

describe('JobComposer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('рендерит все секции панели и контролы', () => {
    renderComposer();
    expect(screen.getByText('Новая задача')).toBeTruthy();
    expect(screen.getByText('Датасеты')).toBeTruthy();
    expect(screen.getByText('Локальные датасеты')).toBeTruthy();
    expect(screen.getByText('Служебные')).toBeTruthy();
    expect(screen.getByText('Параметры генерации')).toBeTruthy();
    expect(screen.getByText('Поставить в очередь')).toBeTruthy();
  });

  it('сохраняет componentId формы', () => {
    renderComposer();
    const ids = Array.from(document.querySelectorAll('[data-component-id]')).map((node) =>
      node.getAttribute('data-component-id'),
    );
    for (const id of [
      'zala.jobs.form.dataset',
      'zala.jobs.form.local_task',
      'zala.jobs.form.task',
      'zala.jobs.form.model',
      'zala.jobs.form.experiment',
      'zala.jobs.form.name',
      'zala.jobs.form.seed',
      'zala.jobs.form.epochs',
      'zala.jobs.form.max_samples',
      'zala.jobs.form.temperature',
      'zala.jobs.form.max_tokens',
      'zala.jobs.form.limit',
      'zala.jobs.form.reasoning_effort',
      'zala.jobs.form.sandbox',
      'zala.jobs.form.system_prompt',
      'zala.jobs.form.advanced_toggle',
      'zala.jobs.form.priority',
      'zala.jobs.form.time_limit_minutes',
      'zala.jobs.form.scheduled_at',
      'zala.jobs.submit',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('отмечает датасет через onSelectionToggle', async () => {
    const props = renderComposer({ selection: [] });
    await userEvent.click(byComponentId('zala.jobs.form.dataset'));
    expect(props.onSelectionToggle).toHaveBeenCalledWith('hle', true);
  });

  it('показывает поля longctx_stress только при его выборе', () => {
    renderComposer({ selection: ['hle'] });
    expect(screen.queryByText('Стресс-тест longctx_stress')).toBeNull();
    renderComposer({ selection: ['longctx_stress'] });
    expect(screen.getByText('Стресс-тест longctx_stress')).toBeTruthy();
    expect(screen.getByText('Контекст от (токенов)')).toBeTruthy();
  });

  it('раскрывает расширенные параметры по ссылке', async () => {
    const props = renderComposer();
    expect(screen.queryByText('top_p (0.0–1.0)')).toBeNull();
    await userEvent.click(screen.getByText('Расширенные параметры'));
    expect(props.setAdvancedOpen).toHaveBeenCalled();
  });

  it('блокирует кнопку без токена', () => {
    renderComposer({ hasToken: false });
    expect((screen.getByText('Поставить в очередь').closest('button') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Введите токен в шапке/)).toBeTruthy();
  });

  it('показывает ошибку и уведомление отправки', () => {
    renderComposer({ submitError: 'seed: ожидалось целое число', submitNotice: 'Job abc поставлен в очередь.' });
    expect(screen.getByText('Задача не создана')).toBeTruthy();
    expect(screen.getByText('Job abc поставлен в очередь.')).toBeTruthy();
  });
});
