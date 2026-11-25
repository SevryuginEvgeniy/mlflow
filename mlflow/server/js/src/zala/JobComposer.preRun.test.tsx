/**
 * Регрессии спеки `docs/specs/2026-11-10-pre-run-fixes.md` §1–§3 в форме.
 *
 * §1: составной прогон собирается из любых пар (датасет, task), а не только
 * из внешних датасетов — плашка и сводка показывают группу и для локальных,
 * и для смешанного выбора.
 * §2: чекбокс «Разрешить модели судить саму себя» рядом с ролями, дефолт off.
 * §3: чекбокс shuffle рядом с лимитом сэмплов, дефолт off.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { ZalaDatasetSummary } from './datasetsApi';
import { JobComposer } from './JobComposer';
import type { JobComposerProps } from './JobComposer';

const dataset = (
  name: string,
  kind: 'local' | 'external',
  tasks: string[] = [],
  roles: Record<string, string> = {},
): ZalaDatasetSummary => ({
  name,
  path: `/data/${name}`,
  snapshotHash: 'hash',
  samples: 10,
  channels: {},
  updatedAt: '2026-01-01T00:00:00Z',
  warnings: [],
  kind,
  revision: null,
  roles,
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
  localTaskDatasets: [dataset('math_tooluse', 'local', ['math_calc', 'math_python'])],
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

const GROUP_BANNER = 'zala.jobs.form.group_banner';

describe('JobComposer: §1 составной прогон из локальных пар', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('два таска одного локального датасета — это группа', () => {
    renderComposer({ selection: ['math_tooluse::math_calc', 'math_tooluse::math_python'] });
    expect(byComponentId(GROUP_BANNER)).toBeTruthy();
    expect(screen.getByText(/в составном прогоне: 2/)).toBeTruthy();
  });

  it('смешанный выбор «внешний + локальный» — тоже группа', () => {
    renderComposer({ selection: ['hle', 'math_tooluse::math_calc'] });
    expect(byComponentId(GROUP_BANNER)).toBeTruthy();
    expect(screen.getByText(/в составном прогоне: 2/)).toBeTruthy();
  });

  it('один локальный таск группой не считается', () => {
    renderComposer({ selection: ['math_tooluse::math_calc'] });
    expect(document.querySelector(`[data-component-id="${GROUP_BANNER}"]`)).toBeNull();
  });

  it('служебный таск в группу не входит', () => {
    renderComposer({ selection: ['math_tooluse::math_calc', 'hello'] });
    expect(document.querySelector(`[data-component-id="${GROUP_BANNER}"]`)).toBeNull();
  });
});

describe('JobComposer: §2 «разрешить модели судить саму себя»', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('чекбокс есть и по умолчанию выключен', () => {
    renderComposer({ availableRoles: { judge: 'модель-судья' }, modelRoles: { judge: 'DS-CLUSTER' } });
    const box = byComponentId('zala.jobs.form.allow_self_judge') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText('Разрешить модели судить саму себя')).toBeTruthy();
  });

  it('отметка зовёт setAllowSelfJudge(true)', async () => {
    const props = renderComposer({ availableRoles: { judge: 'модель-судья' }, modelRoles: { judge: 'DS-CLUSTER' } });
    await userEvent.click(byComponentId('zala.jobs.form.allow_self_judge'));
    expect(props.setAllowSelfJudge).toHaveBeenCalledWith(true);
  });

  it('включённый флаг отрисован отмеченным', () => {
    renderComposer({ allowSelfJudge: true, modelRoles: { judge: 'DS-CLUSTER' } });
    expect((byComponentId('zala.jobs.form.allow_self_judge') as HTMLInputElement).checked).toBe(true);
  });

  it('без выбранной роли judge блок не рисуется', () => {
    renderComposer({ availableRoles: { judge: 'модель-судья' } });
    expect(document.querySelector('[data-component-id="zala.jobs.form.allow_self_judge"]')).toBeNull();
  });

  it('роль judge в реестре без значения в селекте — блок не рисуется', () => {
    renderComposer({ availableRoles: { judge: 'модель-судья' }, modelRoles: { judge: '' } });
    expect(document.querySelector('[data-component-id="zala.jobs.form.allow_self_judge"]')).toBeNull();
  });
});

describe('JobComposer: §3 shuffle при лимите', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('чекбокс есть и по умолчанию выключен', () => {
    renderComposer();
    const box = byComponentId('zala.jobs.form.shuffle') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(screen.getByText('Перемешать')).toBeTruthy();
  });

  it('отметка зовёт setShuffle(true)', async () => {
    const props = renderComposer();
    await userEvent.click(byComponentId('zala.jobs.form.shuffle'));
    expect(props.setShuffle).toHaveBeenCalledWith(true);
  });

  it('включённый shuffle отрисован отмеченным', () => {
    renderComposer({ shuffle: true });
    expect((byComponentId('zala.jobs.form.shuffle') as HTMLInputElement).checked).toBe(true);
  });
});

/**
 * Роли моделей локальных датасетов.
 *
 * `availableRoles` в `JobsPage` собирается по всем выбранным парам, включая
 * локальные оси: у `o1_knowledge` и `o5_planning` есть роль `judge`. Пока
 * источником были только внешние датасеты, селект роли у локального выбора
 * не рисовался, и роль не уходила в payload одиночного job.
 */
const ROLE_SELECT = '[data-component-id="zala.jobs.form.model_role"]';

const localAxesWithJudge = [
  dataset('o1_knowledge', 'local', ['o1_knowledge'], { judge: 'Аудит скорера' }),
  dataset('o5_planning', 'local', ['o5_planning'], { judge: 'Судья' }),
];

describe('JobComposer: роли локальных датасетов', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('одиночный локальный таск показывает роль judge', () => {
    renderComposer({
      selection: ['o5_planning::o5_planning'],
      localTaskDatasets: localAxesWithJudge,
      availableRoles: { judge: 'Судья' },
    });
    expect(document.querySelector(ROLE_SELECT)).not.toBeNull();
    expect(screen.getByText('judge')).toBeTruthy();
  });

  it('выбранная роль видна в селекте', () => {
    renderComposer({
      selection: ['o1_knowledge::o1_knowledge'],
      localTaskDatasets: localAxesWithJudge,
      availableRoles: { judge: 'Аудит скорера' },
      modelRoles: { judge: 'DS-CLUSTER' },
    });
    expect(screen.getByText('DS-CLUSTER')).toBeTruthy();
  });

  it('смешанная группа сохраняет селект роли', () => {
    renderComposer({
      selection: ['hle', 'o5_planning::o5_planning'],
      localTaskDatasets: localAxesWithJudge,
      availableRoles: { judge: 'Судья' },
    });
    expect(byComponentId(GROUP_BANNER)).toBeTruthy();
    expect(document.querySelector(ROLE_SELECT)).not.toBeNull();
  });

  it('без ролей селект не рисуется', () => {
    renderComposer({ selection: ['o5_planning::o5_planning'], localTaskDatasets: localAxesWithJudge });
    expect(document.querySelector(ROLE_SELECT)).toBeNull();
  });
});
