/**
 * Смоук панели «Новая задача» (Ф9, тикет T4).
 *
 * По тесту на каждое состояние P-S1…P-S8 из спеки `docs/specs/jobs-ui.md`
 * §4.5, плюс проверка сохранности `componentId` и вызовов сеттеров.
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
  shuffle: false,
  setShuffle: jest.fn(),
  allowSelfJudge: false,
  setAllowSelfJudge: jest.fn(),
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

const submitButton = () =>
  screen.getByText(/Поставить в очередь|Ставим в очередь/).closest('button') as HTMLButtonElement;

describe('JobComposer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('P-S1: пусто — сводка без датасета, кнопка недоступна', () => {
    renderComposer({ selection: [] });
    expect(screen.getByText(/датасет не выбран/)).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
  });

  it('P-S2: ошибки валидации — баннер токена, тексты полей, сводка, кнопка недоступна', () => {
    renderComposer({
      hasToken: false,
      selection: [],
      advancedOpen: true,
      errors: { token: 'введите токен', seed: 'seed: ожидалось целое число', selection: 'выберите датасет' },
    });
    expect(screen.getByText(/Введите токен в шапке/)).toBeTruthy();
    expect(screen.getByText('seed: ожидалось целое число')).toBeTruthy();
    expect(screen.getByText('выберите датасет')).toBeTruthy();
    expect(screen.getByText('3 ошибок — исправьте перед запуском')).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
  });

  it('P-S3: два датасета — плашка составного прогона и суммирующая сводка', () => {
    renderComposer({ selection: ['hle', 'longctx_stress'] });
    expect(screen.getByText(/составном прогоне: 2 пар/)).toBeTruthy();
    expect(screen.getByText(/^в составном прогоне: 2 · GLM/)).toBeTruthy();
  });

  it('P-S4: расширенные параметры раскрыты — поля на месте', () => {
    renderComposer({ advancedOpen: true });
    expect(screen.getByText('Расширенные параметры')).toBeTruthy();
    expect(byComponentId('zala.jobs.form.priority')).toBeTruthy();
    expect(byComponentId('zala.jobs.form.time_limit_minutes')).toBeTruthy();
    expect(byComponentId('zala.jobs.form.scheduled_at')).toBeTruthy();
  });

  it('P-S5: отправка — кнопка занята и недоступна', () => {
    renderComposer({ isSubmitting: true });
    expect(screen.getByText('Ставим в очередь…')).toBeTruthy();
    expect(submitButton().disabled).toBe(true);
  });

  it('P-S6: успех — зелёное уведомление с номером задачи', () => {
    renderComposer({ submitNotice: 'Задача abc123 поставлена в очередь.' });
    expect(screen.getByText('Задача abc123 поставлена в очередь.')).toBeTruthy();
  });

  it('P-S7: поиск без результатов — пустое состояние и сброс', async () => {
    renderComposer();
    await userEvent.type(screen.getByLabelText('Поиск датасета'), 'нет-такого');
    expect(screen.getByText(/Ничего не найдено/)).toBeTruthy();
    expect(screen.getByText('Сбросить поиск')).toBeTruthy();
  });

  it('P-S7: выбранное, но скрытое фильтром — предупреждение', async () => {
    renderComposer({ selection: ['hle'] });
    await userEvent.type(screen.getByLabelText('Поиск датасета'), 'longctx');
    expect(screen.getByText(/Выбранное скрыто фильтром/)).toBeTruthy();
  });

  it('P-S8: вкладка «Локальные» показывает ключи dataset::task', async () => {
    renderComposer({ selection: [] });
    await userEvent.click(screen.getByRole('tab', { name: /Локальные/ }));
    expect(screen.getByText('math_tooluse · math_calc')).toBeTruthy();
  });

  it('переключает вкладки групп', async () => {
    renderComposer();
    await userEvent.click(screen.getByRole('tab', { name: /Служебные/ }));
    expect(screen.getByText('hello')).toBeTruthy();
  });

  it('сохраняет componentId формы', async () => {
    renderComposer({ advancedOpen: true });
    const ids = () =>
      Array.from(document.querySelectorAll('[data-component-id]')).map((node) =>
        node.getAttribute('data-component-id'),
      );
    for (const id of [
      'zala.jobs.composer',
      'zala.jobs.form.dataset',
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
      expect(ids()).toContain(id);
    }
    await userEvent.click(screen.getByRole('tab', { name: /Локальные/ }));
    expect(ids()).toContain('zala.jobs.form.local_task');
    await userEvent.click(screen.getByRole('tab', { name: /Служебные/ }));
    expect(ids()).toContain('zala.jobs.form.task');
  });

  it('отмечает датасет через onSelectionToggle', async () => {
    const props = renderComposer({ selection: [] });
    await userEvent.click(byComponentId('zala.jobs.form.dataset'));
    expect(props.onSelectionToggle).toHaveBeenCalledWith('hle', true);
  });

  it('показывает поля longctx_stress только при его выборе', () => {
    renderComposer({ selection: ['longctx_stress'] });
    expect(screen.getByText('Стресс-тест longctx_stress')).toBeTruthy();
    expect(screen.getByText('Контекст от (токенов)')).toBeTruthy();
  });

  it('не показывает поля longctx_stress для обычного датасета', () => {
    renderComposer({ selection: ['hle'] });
    expect(screen.queryByText('Стресс-тест longctx_stress')).toBeNull();
  });

  it('раскрывает расширенные параметры по строке', async () => {
    const props = renderComposer();
    await userEvent.click(screen.getByText('Расширенные параметры'));
    expect(props.setAdvancedOpen).toHaveBeenCalledWith(true);
  });

  it('блокирует кнопку без токена', () => {
    renderComposer({ hasToken: false });
    expect(submitButton().disabled).toBe(true);
  });

  it('показывает ошибку отправки', () => {
    renderComposer({ submitError: 'seed: ожидалось целое число' });
    expect(screen.getByText('Задача не создана')).toBeTruthy();
  });
});
