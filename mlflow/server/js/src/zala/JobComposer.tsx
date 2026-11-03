/**
 * ZALABench — панель постановки задачи (Ф9, тикет T1).
 *
 * Вынесена из `JobsPage.tsx` без изменения разметки, текстов и `componentId`.
 * Состояние формы остаётся на странице и приходит сюда пропсами; компонент
 * только рисует контролы и зовёт сеттеры.
 */
import { useMemo } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  SimpleSelect,
  SimpleSelectOption,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import type { ZalaDatasetSummary } from './datasetsApi';
import type { ZalaEstimate } from './jobsApi';
import { isLongctxSelected } from './longctxKnobs';

/** Значение селекта «создать новый эксперимент». */
export const NEW_EXPERIMENT_VALUE = '__new__';

/**
 * Уровни reasoning (Ф5.1). `auto` — не передавать: Inspect такого уровня не
 * знает; `minimal` сервис принимает, но в UI не показываем.
 */
const REASONING_EFFORT_OPTIONS = ['auto', 'none', 'low', 'medium', 'high', 'xhigh', 'max'];

/**
 * Песочница агентских тасков (W2C). `auto` — ручку не передавать: сервис
 * подставит REQUIRED_SANDBOX по таску (W1B), иначе останется `local`.
 */
const SANDBOX_OPTIONS = ['auto', 'local', 'docker'];

export interface JobComposerProps {
  selection: string[];
  onSelectionToggle: (name: string, checked: boolean) => void;
  model: string;
  setModel: Dispatch<SetStateAction<string>>;
  modelOptions: string[];
  experiment: string;
  setExperiment: Dispatch<SetStateAction<string>>;
  experimentOptions: string[];
  newExperiment: string;
  setNewExperiment: Dispatch<SetStateAction<string>>;
  runName: string;
  setRunName: Dispatch<SetStateAction<string>>;
  seed: string;
  setSeed: Dispatch<SetStateAction<string>>;
  epochs: string;
  setEpochs: Dispatch<SetStateAction<string>>;
  maxSamples: string;
  setMaxSamples: Dispatch<SetStateAction<string>>;
  ctxMin: string;
  setCtxMin: Dispatch<SetStateAction<string>>;
  ctxMax: string;
  setCtxMax: Dispatch<SetStateAction<string>>;
  turnMin: string;
  setTurnMin: Dispatch<SetStateAction<string>>;
  turnMax: string;
  setTurnMax: Dispatch<SetStateAction<string>>;
  durationMin: string;
  setDurationMin: Dispatch<SetStateAction<string>>;
  scheduledAt: string;
  setScheduledAt: Dispatch<SetStateAction<string>>;
  priority: string;
  setPriority: Dispatch<SetStateAction<string>>;
  timeLimitMinutes: string;
  setTimeLimitMinutes: Dispatch<SetStateAction<string>>;
  modelRoles: Record<string, string>;
  setModelRoles: Dispatch<SetStateAction<Record<string, string>>>;
  availableRoles: Record<string, string>;
  temperature: string;
  setTemperature: Dispatch<SetStateAction<string>>;
  maxTokens: string;
  setMaxTokens: Dispatch<SetStateAction<string>>;
  sampleLimit: string;
  setSampleLimit: Dispatch<SetStateAction<string>>;
  reasoningEffort: string;
  setReasoningEffort: Dispatch<SetStateAction<string>>;
  sandbox: string;
  setSandbox: Dispatch<SetStateAction<string>>;
  systemPrompt: string;
  setSystemPrompt: Dispatch<SetStateAction<string>>;
  topP: string;
  setTopP: Dispatch<SetStateAction<string>>;
  topK: string;
  setTopK: Dispatch<SetStateAction<string>>;
  advancedOpen: boolean;
  setAdvancedOpen: Dispatch<SetStateAction<boolean>>;
  token: string;
  hasToken: boolean;
  estimate: ZalaEstimate | null;
  estimateError: string | null;
  isSubmitting: boolean;
  submitError: string | null;
  submitNotice: string | null;
  setSubmitNotice: Dispatch<SetStateAction<string | null>>;
  onSubmit: () => void;
  externalDatasets: ZalaDatasetSummary[];
  localTaskDatasets: ZalaDatasetSummary[];
  serviceTasks: string[];
  localDataset: string;
}

export const JobComposer = ({
  selection,
  onSelectionToggle,
  model,
  setModel,
  modelOptions,
  experiment,
  setExperiment,
  experimentOptions,
  newExperiment,
  setNewExperiment,
  runName,
  setRunName,
  seed,
  setSeed,
  epochs,
  setEpochs,
  maxSamples,
  setMaxSamples,
  ctxMin,
  setCtxMin,
  ctxMax,
  setCtxMax,
  turnMin,
  setTurnMin,
  turnMax,
  setTurnMax,
  durationMin,
  setDurationMin,
  scheduledAt,
  setScheduledAt,
  priority,
  setPriority,
  timeLimitMinutes,
  setTimeLimitMinutes,
  modelRoles,
  setModelRoles,
  availableRoles,
  temperature,
  setTemperature,
  maxTokens,
  setMaxTokens,
  sampleLimit,
  setSampleLimit,
  reasoningEffort,
  setReasoningEffort,
  sandbox,
  setSandbox,
  systemPrompt,
  setSystemPrompt,
  topP,
  setTopP,
  topK,
  setTopK,
  advancedOpen,
  setAdvancedOpen,
  hasToken,
  estimate,
  estimateError,
  isSubmitting,
  submitError,
  submitNotice,
  setSubmitNotice,
  onSubmit,
  externalDatasets,
  localTaskDatasets,
  serviceTasks,
  localDataset,
}: JobComposerProps) => {
  const { theme } = useDesignSystemTheme();

  const selectedExternalDatasets = useMemo(
    () => selection.filter((name) => externalDatasets.some((item) => item.name === name)),
    [selection, externalDatasets],
  );
  const selectedServiceTasks = useMemo(
    () => selection.filter((name) => serviceTasks.includes(name)),
    [selection, serviceTasks],
  );
  // Составной прогон — только внешние датасеты (локальный таска не задаёт).
  const isGroupRun = selectedExternalDatasets.length >= 2;
  // W5C §11.2: поля стресс-теста видны только при выборе longctx_stress.
  const isLongctx = isLongctxSelected(selection);
  // Внешний датасет: system prompt вшит в inspect_evals (Ф5.1).
  const isExternalDataset = selectedExternalDatasets.length > 0;

  const estimateText = estimate
    ? `≈ ${Number(estimate.minutes.toFixed(2))} мин (${estimate.source === 'history' ? 'история' : 'оценка'})`
    : null;

  return (
    <div
      css={{
        flex: '1 1 320px',
        minWidth: 280,
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.sm,
        padding: theme.spacing.md,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
      }}
    >
      <Typography.Title level={4} css={{ marginBottom: 0 }}>
        Новая задача
      </Typography.Title>

      <div>
        <Typography.Text color="secondary">Датасеты</Typography.Text>
        <Typography.Paragraph color="secondary" css={{ fontSize: 12, marginBottom: theme.spacing.xs }}>
          Один датасет — одна задача; два и более — составной прогон с общим group_id.
        </Typography.Paragraph>
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          {externalDatasets.length === 0 ? (
            <Typography.Text color="secondary" css={{ fontSize: 12 }}>
              Внешних датасетов в реестре нет.
            </Typography.Text>
          ) : (
            externalDatasets.map((item) => (
              <Checkbox
                key={item.name}
                componentId="zala.jobs.form.dataset"
                isChecked={selection.includes(item.name)}
                onChange={(checked) => onSelectionToggle(item.name, checked)}
              >
                {item.name} · {item.samples} сэмплов
              </Checkbox>
            ))
          )}
        </div>
      </div>

      {localTaskDatasets.length > 0 && (
        <div>
          <Typography.Text color="secondary">Локальные датасеты</Typography.Text>
          <Typography.Paragraph color="secondary" css={{ fontSize: 12, marginBottom: theme.spacing.xs }}>
            Свои датасеты со своими тасками; каждый таск — отдельная задача.
          </Typography.Paragraph>
          <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
            {localTaskDatasets.flatMap((item) =>
              item.tasks.map((task) => {
                const key = `${item.name}::${task}`;
                return (
                  <Checkbox
                    key={key}
                    componentId="zala.jobs.form.local_task"
                    isChecked={selection.includes(key)}
                    onChange={(checked) => onSelectionToggle(key, checked)}
                  >
                    {item.name} · {task} · {item.samples} сэмплов
                  </Checkbox>
                );
              }),
            )}
          </div>
        </div>
      )}

      <div>
        <Typography.Text color="secondary">Служебные</Typography.Text>
        <Typography.Paragraph color="secondary" css={{ fontSize: 12, marginBottom: theme.spacing.xs }}>
          Свои таски на локальном датасете ({localDataset}); в составной прогон не входят.
        </Typography.Paragraph>
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
          {serviceTasks.length === 0 ? (
            <Typography.Text color="secondary" css={{ fontSize: 12 }}>
              Служебных тасков нет.
            </Typography.Text>
          ) : (
            serviceTasks.map((option) => (
              <Checkbox
                key={option}
                componentId="zala.jobs.form.task"
                isChecked={selection.includes(option)}
                onChange={(checked) => onSelectionToggle(option, checked)}
              >
                {option}
              </Checkbox>
            ))
          )}
        </div>
      </div>

      <div>
        <Typography.Text color="secondary">Модель</Typography.Text>
        <SimpleSelect
          id="zala-jobs-model"
          componentId="zala.jobs.form.model"
          value={model}
          onChange={({ target }) => setModel(target.value)}
        >
          {modelOptions.map((option) => (
            <SimpleSelectOption key={option} value={option}>
              {option}
            </SimpleSelectOption>
          ))}
        </SimpleSelect>
      </div>

      <div>
        <Typography.Text color="secondary">Оценка длительности</Typography.Text>
        <div>
          {estimateError ? (
            <Typography.Text color="error">оценка недоступна</Typography.Text>
          ) : estimateText ? (
            <Typography.Text>{estimateText}</Typography.Text>
          ) : (
            <Typography.Text color="secondary">…</Typography.Text>
          )}
        </div>
      </div>

      <div>
        <Typography.Text color="secondary">Эксперимент</Typography.Text>
        <SimpleSelect
          id="zala-jobs-experiment"
          componentId="zala.jobs.form.experiment"
          value={experiment}
          onChange={({ target }) => setExperiment(target.value)}
        >
          {experimentOptions.map((option) => (
            <SimpleSelectOption key={option} value={option}>
              {option}
            </SimpleSelectOption>
          ))}
          <SimpleSelectOption value={NEW_EXPERIMENT_VALUE}>Создать новый…</SimpleSelectOption>
        </SimpleSelect>
        {experiment === NEW_EXPERIMENT_VALUE && (
          <Input
            componentId="zala.jobs.form.experiment_new"
            value={newExperiment}
            onChange={(e) => setNewExperiment(e.target.value)}
            placeholder="имя нового эксперимента"
            validationState={newExperiment.includes('/') ? 'error' : undefined}
          />
        )}
      </div>

      <div>
        <Typography.Text color="secondary">Название</Typography.Text>
        <Input
          componentId="zala.jobs.form.name"
          value={runName}
          onChange={(e) => setRunName(e.target.value)}
          placeholder="необязательно, напр. ночной-hle"
          maxLength={64}
        />
      </div>

      {selection.length > 0 && (
        <Typography.Text color="secondary" css={{ fontSize: 12 }}>
          {[
            isGroupRun
              ? `Составной прогон: ${selectedExternalDatasets.length} задач с общим group_id (${selectedExternalDatasets.join(', ')}).`
              : selectedExternalDatasets.length === 1
                ? `Датасет: ${selectedExternalDatasets[0]}.`
                : null,
            selectedServiceTasks.length > 0
              ? `Служебные: ${selectedServiceTasks.length} отдельных задач (${selectedServiceTasks.join(', ')}).`
              : null,
          ]
            .filter(Boolean)
            .join(' ')}
        </Typography.Text>
      )}

      <div css={{ display: 'flex', gap: theme.spacing.sm }}>
        <div css={{ flex: 1 }}>
          <Typography.Text color="secondary">Seed</Typography.Text>
          <Input
            componentId="zala.jobs.form.seed"
            type="number"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
          />
        </div>
        <div css={{ flex: 1 }}>
          <Typography.Text color="secondary">Эпохи</Typography.Text>
          <Input
            componentId="zala.jobs.form.epochs"
            type="number"
            min={1}
            value={epochs}
            onChange={(e) => setEpochs(e.target.value)}
          />
        </div>
        <div css={{ flex: 1 }}>
          <Typography.Text color="secondary">Параллельные запросы</Typography.Text>
          <Input
            componentId="zala.jobs.form.max_samples"
            type="number"
            min={1}
            max={256}
            value={maxSamples}
            placeholder="1"
            onChange={(e) => setMaxSamples(e.target.value)}
          />
        </div>
      </div>

      {/* W5C §11.2: ручки стресс-теста longctx_stress — видны только для
          его датасета/таска. Пустое = не передаём (канон limit). */}
      {isLongctx && (
        <div
          css={{
            display: 'flex',
            flexDirection: 'column',
            gap: theme.spacing.sm,
            padding: theme.spacing.md,
            border: `1px solid ${theme.colors.border}`,
            borderRadius: theme.general.borderRadiusBase,
          }}
        >
          <Typography.Title level={5} css={{ margin: 0 }}>
            Стресс-тест longctx_stress
          </Typography.Title>
          <div css={{ display: 'flex', gap: theme.spacing.sm }}>
            <div css={{ flex: 1 }}>
              <Typography.Text color="secondary">Контекст от (токенов)</Typography.Text>
              <Input
                componentId="zala.jobs.form.ctx_min"
                type="number"
                min={0}
                value={ctxMin}
                placeholder="по умолчанию"
                onChange={(e) => setCtxMin(e.target.value)}
              />
            </div>
            <div css={{ flex: 1 }}>
              <Typography.Text color="secondary">Контекст до (токенов)</Typography.Text>
              <Input
                componentId="zala.jobs.form.ctx_max"
                type="number"
                min={0}
                value={ctxMax}
                placeholder="по умолчанию"
                onChange={(e) => setCtxMax(e.target.value)}
              />
            </div>
          </div>
          <div css={{ display: 'flex', gap: theme.spacing.sm }}>
            <div css={{ flex: 1 }}>
              <Typography.Text color="secondary">Прирост хода от</Typography.Text>
              <Input
                componentId="zala.jobs.form.turn_min"
                type="number"
                min={0}
                value={turnMin}
                placeholder="по умолчанию"
                onChange={(e) => setTurnMin(e.target.value)}
              />
            </div>
            <div css={{ flex: 1 }}>
              <Typography.Text color="secondary">Прирост хода до</Typography.Text>
              <Input
                componentId="zala.jobs.form.turn_max"
                type="number"
                min={0}
                value={turnMax}
                placeholder="по умолчанию"
                onChange={(e) => setTurnMax(e.target.value)}
              />
            </div>
            <div css={{ flex: 1 }}>
              <Typography.Text color="secondary">Длительность (мин)</Typography.Text>
              <Input
                componentId="zala.jobs.form.duration_min"
                type="number"
                min={1}
                value={durationMin}
                placeholder="по умолчанию"
                onChange={(e) => setDurationMin(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Ф5.1: параметры генерации — основные ручки. */}
      <div
        css={{
          display: 'flex',
          flexDirection: 'column',
          gap: theme.spacing.sm,
          padding: theme.spacing.md,
          border: `1px solid ${theme.colors.border}`,
          borderRadius: theme.general.borderRadiusBase,
        }}
      >
        <Typography.Title level={5} css={{ margin: 0 }}>
          Параметры генерации
        </Typography.Title>
        <div css={{ display: 'flex', gap: theme.spacing.sm }}>
          <div css={{ flex: 1 }}>
            <Typography.Text color="secondary">Temperature (0.0–2.0)</Typography.Text>
            <Input
              componentId="zala.jobs.form.temperature"
              type="number"
              min={0}
              max={2}
              step={0.1}
              value={temperature}
              onChange={(e) => setTemperature(e.target.value)}
            />
          </div>
          <div css={{ flex: 1 }}>
            <Typography.Text color="secondary">Max tokens (пусто — без лимита)</Typography.Text>
            <Input
              componentId="zala.jobs.form.max_tokens"
              type="number"
              min={1}
              value={maxTokens}
              placeholder="без лимита"
              onChange={(e) => setMaxTokens(e.target.value)}
            />
          </div>
          <div css={{ flex: 1 }}>
            <Typography.Text color="secondary">Лимит сэмплов (пусто — весь датасет)</Typography.Text>
            <Input
              componentId="zala.jobs.form.limit"
              type="number"
              min={1}
              value={sampleLimit}
              placeholder="весь датасет"
              onChange={(e) => setSampleLimit(e.target.value)}
            />
            <Typography.Text color="secondary" css={{ fontSize: 12 }}>
              Пусто — весь датасет. Задайте N для smoke-прогона
            </Typography.Text>
          </div>
        </div>
        <div>
          <Typography.Text color="secondary">Уровень reasoning (thinking)</Typography.Text>
          <SimpleSelect
            id="zala-jobs-reasoning-effort"
            componentId="zala.jobs.form.reasoning_effort"
            value={reasoningEffort}
            onChange={({ target }) => setReasoningEffort(target.value)}
          >
            {REASONING_EFFORT_OPTIONS.map((option) => (
              <SimpleSelectOption key={option} value={option}>
                {option}
              </SimpleSelectOption>
            ))}
          </SimpleSelect>
          {model === 'DS-CLUSTER' && (
            <Typography.Text color="secondary" css={{ fontSize: 12 }}>
              Уровень слабо влияет на DS-CLUSTER: модель почти не меняет глубину рассуждений между none и max.
            </Typography.Text>
          )}
        </div>
        <div>
          <Typography.Text color="secondary">Песочница (агентские таски)</Typography.Text>
          <SimpleSelect
            id="zala-jobs-sandbox"
            componentId="zala.jobs.form.sandbox"
            value={sandbox}
            onChange={({ target }) => setSandbox(target.value)}
          >
            {SANDBOX_OPTIONS.map((option) => (
              <SimpleSelectOption key={option} value={option}>
                {option}
              </SimpleSelectOption>
            ))}
          </SimpleSelect>
          <Typography.Text color="secondary" css={{ fontSize: 12 }}>
            auto — песочницу выберет сервис по таску (math_python → docker). Явный local для math_python даёт 422.
          </Typography.Text>
        </div>
        <div>
          <Typography.Text color="secondary">System prompt (только для своих тасков)</Typography.Text>
          <Input.TextArea
            componentId="zala.jobs.form.system_prompt"
            value={systemPrompt}
            placeholder="Пусто — системный промпт таска по умолчанию"
            rows={3}
            onChange={(e) => setSystemPrompt(e.target.value)}
          />
          {isExternalDataset && (
            <Typography.Text color="secondary" css={{ fontSize: 12 }}>
              Для внешнего датасета system prompt вшит в inspect_evals — поле будет отклонено сервисом (422).
            </Typography.Text>
          )}
        </div>

        {/* Расширенные ручки — свёрнуты, чтобы не перегружать форму. */}
        <div>
          <Typography.Link
            componentId="zala.jobs.form.advanced_toggle"
            onClick={() => setAdvancedOpen((prev) => !prev)}
          >
            {advancedOpen ? 'Скрыть расширенные' : 'Расширенные параметры'}
          </Typography.Link>
          {advancedOpen && (
            <div css={{ display: 'flex', gap: theme.spacing.sm, marginTop: theme.spacing.sm }}>
              <div css={{ flex: 1 }}>
                <Typography.Text color="secondary">top_p (0.0–1.0)</Typography.Text>
                <Input
                  componentId="zala.jobs.form.top_p"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={topP}
                  placeholder="по умолчанию"
                  onChange={(e) => setTopP(e.target.value)}
                />
              </div>
              <div css={{ flex: 1 }}>
                <Typography.Text color="secondary">top_k (≥ 0)</Typography.Text>
                <Input
                  componentId="zala.jobs.form.top_k"
                  type="number"
                  min={0}
                  value={topK}
                  placeholder="по умолчанию"
                  onChange={(e) => setTopK(e.target.value)}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Ф5.8e: приоритет и watchdog — параметры очереди, не генерации. */}
      <div css={{ display: 'flex', gap: theme.spacing.sm }}>
        <div css={{ flex: 1 }}>
          <Typography.Text color="secondary">Приоритет (0–10)</Typography.Text>
          <Input
            componentId="zala.jobs.form.priority"
            type="number"
            min={0}
            max={10}
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          />
          <Typography.Text color="secondary" css={{ fontSize: 12 }}>
            Больше = раньше в очереди.
          </Typography.Text>
        </div>
        <div css={{ flex: 1 }}>
          <Typography.Text color="secondary">Лимит времени, мин (пусто — без лимита)</Typography.Text>
          <Input
            componentId="zala.jobs.form.time_limit_minutes"
            type="number"
            min={1}
            value={timeLimitMinutes}
            placeholder="без лимита"
            onChange={(e) => setTimeLimitMinutes(e.target.value)}
          />
          <Typography.Text color="secondary" css={{ fontSize: 12 }}>
            По истечении задача прерывается.
          </Typography.Text>
        </div>
      </div>

      {/* Тикет #16: роли — только те, что нужны выбранным датасетам. */}
      {Object.keys(availableRoles).length > 0 && (
        <div>
          <Typography.Text color="secondary">Роли моделей</Typography.Text>
          <Typography.Paragraph color="secondary" css={{ fontSize: 12, marginBottom: theme.spacing.xs }}>
            Пусто = Inspect подставит модель прогона (GLM будет судить GLM).
          </Typography.Paragraph>
          <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
            {Object.entries(availableRoles).map(([role, description]) => (
              <div key={role} css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
                <div css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.sm }}>
                  <Typography.Text css={{ width: 60 }}>{role}</Typography.Text>
                  <div css={{ flex: 1 }}>
                    <SimpleSelect
                      id={`zala-jobs-role-${role}`}
                      componentId="zala.jobs.form.model_role"
                      value={modelRoles[role] ?? ''}
                      onChange={({ target }) => setModelRoles((prev) => ({ ...prev, [role]: target.value }))}
                    >
                      <SimpleSelectOption value="">— не задана —</SimpleSelectOption>
                      {modelOptions.map((option) => (
                        <SimpleSelectOption key={option} value={option}>
                          {option}
                        </SimpleSelectOption>
                      ))}
                    </SimpleSelect>
                  </div>
                </div>
                <Typography.Text color="secondary" css={{ fontSize: 12 }}>
                  {description}
                </Typography.Text>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <Typography.Text color="secondary">Время запуска (опционально)</Typography.Text>
        <Input
          componentId="zala.jobs.form.scheduled_at"
          type="datetime-local"
          value={scheduledAt}
          onChange={(e) => setScheduledAt(e.target.value)}
        />
      </div>

      {submitError && (
        <Alert
          componentId="zala.jobs.submit_error"
          type="error"
          message="Задача не создана"
          description={submitError}
        />
      )}
      {submitNotice && (
        <Alert
          componentId="zala.jobs.submit_notice"
          type="success"
          message={submitNotice}
          closable
          onClose={() => setSubmitNotice(null)}
        />
      )}

      <Button componentId="zala.jobs.submit" type="primary" onClick={onSubmit} disabled={!hasToken || isSubmitting}>
        {isSubmitting ? 'Постановка…' : 'Поставить в очередь'}
      </Button>
      {!hasToken && (
        <Typography.Text color="secondary">
          Введите токен в шапке — без него постановка и действия недоступны.
        </Typography.Text>
      )}
    </div>
  );
};

export default JobComposer;
