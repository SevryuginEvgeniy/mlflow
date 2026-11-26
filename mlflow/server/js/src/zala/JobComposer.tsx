/**
 * ZALABench — панель постановки задачи (Ф9, тикет T4).
 *
 * Раскладка по спеке `docs/specs/jobs-ui.md` §4: секции, вкладки групп,
 * поиск датасета, липкий футер. Состояние формы остаётся на странице и
 * приходит пропсами; компонент только рисует контролы и зовёт сеттеры.
 *
 * Все `componentId` из спеки §9.2 сохранены на прежних контролах.
 */
import { useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { Alert, Button, Checkbox, Input, SimpleSelect, SimpleSelectOption, Typography } from '@databricks/design-system';

import type { ZalaDatasetSummary } from './datasetsApi';
import type { ZalaEstimate } from './jobsApi';
import { isLongctxSelected } from './longctxKnobs';
import type { ValidationErrors } from './jobComposer/validation';
import {
  ActionButton,
  Banner,
  CheckboxRow,
  EmptyState,
  Field,
  GroupTabs,
  Inline,
  Section,
  Stack,
  Text,
  useTokens,
} from './jobComposer/ui';

/** Значение селекта «создать новый эксперимент». */
export const NEW_EXPERIMENT_VALUE = '__new__';

/**
 * P2: ось O5 — единственный локальный таск, где роль `judge` из конфига
 * прогона читает сам таск (`tasks/o5_planning.py`). У остальных осей запись
 * `DATASET_ROLES` — описание для подсказки, а не работающая роль: судья
 * молча ничего не делает (job 584626b5: o1_knowledge, judge-метрик 0).
 */
export const O5_DATASET = 'o5_planning';

/**
 * Таски, для которых роль `judge` реально работает.
 *
 * Источник — реестр датасетов (`/datasets`: `tasks` + `roles`), а не список
 * имён в коде: O5-таски берутся из записи оси O5, внешние датасеты с ролью
 * `judge` (hle) читают её своим скорером.
 */
export const judgeRoleTasks = (
  externalDatasets: ZalaDatasetSummary[],
  localTaskDatasets: ZalaDatasetSummary[],
): Set<string> => {
  const tasks = new Set<string>();
  for (const item of externalDatasets) {
    // Внешний датасет — сам таск: роль читает его скорер (hle: graders=["judge"]).
    if (item.roles['judge']) {
      tasks.add(item.name);
    }
  }
  for (const item of localTaskDatasets) {
    // Локальная ось: роль читает только O5 (см. O5_DATASET).
    if (item.name !== O5_DATASET || !item.roles['judge']) {
      continue;
    }
    for (const task of item.tasks) {
      tasks.add(task);
    }
  }
  return tasks;
};

/** Имена тасков из выбора формы: `датасет::таск` -> таск, иначе сам пункт. */
const selectedTaskNames = (selection: string[]): string[] =>
  selection.map((name) => {
    const parts = name.split('::');
    return parts.length > 1 ? parts[1] : name;
  });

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

type DatasetGroup = 'external' | 'local' | 'service';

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
  /** §2 спеки 2026-11-10: разрешить роли-судье совпасть с моделью прогона. */
  allowSelfJudge: boolean;
  setAllowSelfJudge: Dispatch<SetStateAction<boolean>>;
  temperature: string;
  setTemperature: Dispatch<SetStateAction<string>>;
  maxTokens: string;
  setMaxTokens: Dispatch<SetStateAction<string>>;
  sampleLimit: string;
  setSampleLimit: Dispatch<SetStateAction<string>>;
  /** §3 спеки 2026-11-10: случайная подвыборка по seed (только с лимитом). */
  shuffle: boolean;
  setShuffle: Dispatch<SetStateAction<boolean>>;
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
  /** Ошибки валидации по полям (P-S2). Считает страница. */
  errors?: ValidationErrors;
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
  shuffle,
  setShuffle,
  allowSelfJudge,
  setAllowSelfJudge,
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
  errors = {},
}: JobComposerProps) => {
  const t = useTokens();
  // `ValidationErrors` — словарь, поэтому поле читается по ключу.
  const err = (field: string): string | undefined => errors[field];
  const [group, setGroup] = useState<DatasetGroup>('external');
  const [query, setQuery] = useState('');

  const selectedExternalDatasets = useMemo(
    () => selection.filter((name) => externalDatasets.some((item) => item.name === name)),
    [selection, externalDatasets],
  );
  const selectedServiceTasks = useMemo(
    () => selection.filter((name) => serviceTasks.includes(name)),
    [selection, serviceTasks],
  );
  // §1 спеки 2026-11-10: пара (датасет, task) — единица составного прогона.
  // Ключ локальной пары уже приходит как `dataset::task`.
  const selectedLocalTasks = useMemo(
    () =>
      selection
        .filter((name) => name.includes('::'))
        .map((name) => {
          const [dataset, task] = name.split('::');
          return { dataset, task };
        })
        .filter(({ dataset }) => localTaskDatasets.some((item) => item.name === dataset)),
    [selection, localTaskDatasets],
  );
  // Группа — две и более пары любого вида; служебные таски в неё не входят.
  const groupPairCount = selectedExternalDatasets.length + selectedLocalTasks.length;
  const isGroupRun = groupPairCount >= 2;
  // W5C §11.2: поля стресс-теста видны только при выборе longctx_stress.
  const isLongctx = isLongctxSelected(selection);

  // P2: роль судьи выбрана, но выбранный таск её не читает — судейство
  // прогона запускается отдельным действием «Оценить прогон».
  const judgeTasks = useMemo(
    () => judgeRoleTasks(externalDatasets, localTaskDatasets),
    [externalDatasets, localTaskDatasets],
  );
  const judgeRoleIgnored =
    Boolean(modelRoles['judge']) && selectedTaskNames(selection).some((task) => !judgeTasks.has(task));

  const estimateText = estimate
    ? `≈ ${Number(estimate.minutes.toFixed(2))} мин (${estimate.source === 'history' ? 'история' : 'оценка'})`
    : null;

  const needle = query.trim().toLowerCase();
  const matches = (value: string) => value.toLowerCase().includes(needle);

  const externalRows = externalDatasets.filter((item) => matches(item.name));
  const localRows = localTaskDatasets.flatMap((item) =>
    item.tasks
      .map((task) => ({ key: `${item.name}::${task}`, label: `${item.name} · ${task}`, samples: item.samples }))
      .filter((row) => matches(row.label)),
  );
  const serviceRows = serviceTasks.filter(matches).map((task) => ({ key: task, label: task }));

  const visibleCount =
    group === 'external' ? externalRows.length : group === 'local' ? localRows.length : serviceRows.length;

  // Выбранное, но скрытое фильтром — не теряется, о нём предупреждаем (P-S7).
  const hiddenSelection = selection.filter((key) => {
    if (group === 'external') return !externalRows.some((item) => item.name === key);
    if (group === 'local') return !localRows.some((row) => row.key === key);
    return !serviceRows.some((row) => row.key === key);
  });

  const errorCount = Object.keys(errors).length;
  const canSubmit = hasToken && selection.length > 0 && errorCount === 0 && !isSubmitting;

  const summary = [
    selection.length === 0
      ? 'датасет не выбран'
      : isGroupRun
        ? `в составном прогоне: ${groupPairCount}`
        : selection[0],
    model,
    `${epochs} эпох`,
    estimateText ?? (estimateError ? 'оценка недоступна' : '…'),
  ].join(' · ');

  return (
    <aside
      id="zala-job-composer"
      data-component-id="zala.jobs.composer"
      css={{
        flex: '0 0 auto',
        width: 'clamp(260px, 24%, 520px)',
        display: 'flex',
        flexDirection: 'column',
        alignSelf: 'flex-start',
        position: 'sticky',
        top: 0,
        maxHeight: '100vh',
        background: t.color.bg,
        borderLeft: `1px solid ${t.color.border}`,
      }}
    >
      <header css={{ padding: `${t.space.md}px ${t.space.md}px ${t.space.sm}px` }}>
        <Typography.Title level={4} css={{ margin: 0 }}>
          Новая задача
        </Typography.Title>
        <Text tone="muted" size="caption">
          Очередь прогонов · {experiment}
        </Text>
      </header>

      <div
        css={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: t.space.sm,
          padding: `0 ${t.space.md}px ${t.space.md}px`,
        }}
      >
        {!hasToken && (
          <Banner variant="danger" componentId="zala.jobs.form.token_banner">
            Введите токен в шапке — без него постановка задач недоступна
          </Banner>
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

        <Section
          componentId="zala.jobs.form.dataset_section"
          title="Датасет"
          error={Boolean(err('selection'))}
          hint="Один датасет — одна задача; два и более — составной прогон с общим group_id."
        >
          <GroupTabs
            componentId="zala.jobs.form.dataset_groups"
            active={group}
            onChange={(id) => setGroup(id as DatasetGroup)}
            tabs={[
              { id: 'external', label: 'Внешние', count: externalDatasets.length },
              { id: 'local', label: 'Локальные', count: localTaskDatasets.length },
              { id: 'service', label: 'Служебные', count: serviceTasks.length },
            ]}
          />

          <Input
            componentId="zala.jobs.form.dataset_search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Найти датасет"
            aria-label="Поиск датасета"
          />

          {hiddenSelection.length > 0 && (
            <Text tone="muted" size="caption">
              Выбранное скрыто фильтром, но останется в задаче: {hiddenSelection.join(', ')}
            </Text>
          )}

          {visibleCount === 0 ? (
            <EmptyState
              componentId="zala.jobs.form.dataset_empty"
              description={
                query ? 'Ничего не найдено. Попробуйте другой запрос или сбросьте фильтр.' : 'В этой группе пусто.'
              }
              action={
                query ? (
                  <ActionButton
                    componentId="zala.jobs.form.dataset_search_reset"
                    type="link"
                    onClick={() => setQuery('')}
                  >
                    Сбросить поиск
                  </ActionButton>
                ) : undefined
              }
            />
          ) : (
            <Stack gap="xs">
              {group === 'external' &&
                externalRows.map((item) => (
                  <CheckboxRow
                    key={item.name}
                    componentId="zala.jobs.form.dataset"
                    checked={selection.includes(item.name)}
                    onChange={(checked) => onSelectionToggle(item.name, checked)}
                    label={item.name}
                    count={`${item.samples} сэмплов`}
                    ariaLabel={`Датасет ${item.name}`}
                  />
                ))}
              {group === 'local' &&
                localRows.map((row) => (
                  <CheckboxRow
                    key={row.key}
                    componentId="zala.jobs.form.local_task"
                    checked={selection.includes(row.key)}
                    onChange={(checked) => onSelectionToggle(row.key, checked)}
                    label={row.label}
                    count={`${row.samples} сэмплов`}
                    ariaLabel={`Таск ${row.label}`}
                  />
                ))}
              {group === 'service' &&
                serviceRows.map((row) => (
                  <CheckboxRow
                    key={row.key}
                    componentId="zala.jobs.form.task"
                    checked={selection.includes(row.key)}
                    onChange={(checked) => onSelectionToggle(row.key, checked)}
                    label={row.label}
                    ariaLabel={`Служебный таск ${row.label}`}
                  />
                ))}
            </Stack>
          )}

          {err('selection') && (
            <Text tone="danger" size="caption">
              {err('selection')}
            </Text>
          )}

          {isGroupRun && (
            <Banner variant="warn" componentId="zala.jobs.form.group_banner">
              В составном прогоне: {groupPairCount} пар «датасет + таск». Задачи встанут отдельно на каждую
              пару, оценка времени суммируется.
            </Banner>
          )}
        </Section>

        <Section componentId="zala.jobs.form.model_section" title="Модель и запуск">
          <Inline gap="sm">
            <Field label="Модель" htmlFor="zala-jobs-model">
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
            </Field>
            <Field label="Эксперимент" htmlFor="zala-jobs-experiment">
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
            </Field>
          </Inline>

          {experiment === NEW_EXPERIMENT_VALUE && (
            <Input
              componentId="zala.jobs.form.experiment_new"
              value={newExperiment}
              onChange={(e) => setNewExperiment(e.target.value)}
              placeholder="имя нового эксперимента"
              validationState={newExperiment.includes('/') ? 'error' : undefined}
            />
          )}

          <Field label="Название" htmlFor="zala-jobs-name">
            <Input
              id="zala-jobs-name"
              componentId="zala.jobs.form.name"
              value={runName}
              onChange={(e) => setRunName(e.target.value)}
              placeholder="необязательно, напр. ночной-hle"
              maxLength={64}
            />
          </Field>

          <Inline gap="sm">
            <Field label="Эпохи" error={err('epochs')} htmlFor="zala-jobs-epochs">
              <Input
                id="zala-jobs-epochs"
                componentId="zala.jobs.form.epochs"
                type="number"
                min={1}
                value={epochs}
                onChange={(e) => setEpochs(e.target.value)}
                validationState={err('epochs') ? 'error' : undefined}
              />
            </Field>
            <Field label="Потоков" htmlFor="zala-jobs-max-samples">
              <Input
                id="zala-jobs-max-samples"
                componentId="zala.jobs.form.max_samples"
                type="number"
                min={1}
                max={256}
                value={maxSamples}
                placeholder="1"
                onChange={(e) => setMaxSamples(e.target.value)}
              />
            </Field>
          </Inline>
        </Section>

        <Section componentId="zala.jobs.form.generation_section" title="Параметры генерации">
          <Inline gap="sm">
            <Field label="Temperature" error={err('temperature')} htmlFor="zala-jobs-temperature">
              <Input
                id="zala-jobs-temperature"
                componentId="zala.jobs.form.temperature"
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(e.target.value)}
                validationState={err('temperature') ? 'error' : undefined}
              />
            </Field>
            <Field label="Max tokens" error={err('maxTokens')} htmlFor="zala-jobs-max-tokens">
              <Input
                id="zala-jobs-max-tokens"
                componentId="zala.jobs.form.max_tokens"
                type="number"
                min={1}
                value={maxTokens}
                placeholder="без лимита"
                onChange={(e) => setMaxTokens(e.target.value)}
                validationState={err('maxTokens') ? 'error' : undefined}
              />
            </Field>
          </Inline>

          <Inline gap="sm">
            <Field label="Лимит сэмплов" error={err('sampleLimit')} htmlFor="zala-jobs-limit">
              <Input
                id="zala-jobs-limit"
                componentId="zala.jobs.form.limit"
                type="number"
                min={1}
                value={sampleLimit}
                placeholder="весь датасет"
                onChange={(e) => setSampleLimit(e.target.value)}
                validationState={err('sampleLimit') ? 'error' : undefined}
              />
            </Field>
            <Field label="Перемешать" htmlFor="zala-jobs-shuffle">
              <Checkbox
                id="zala-jobs-shuffle"
                componentId="zala.jobs.form.shuffle"
                isChecked={shuffle}
                onChange={(checked) => setShuffle(checked)}
              />
            </Field>
            <Field label="Thinking" htmlFor="zala-jobs-reasoning">
              <SimpleSelect
                id="zala-jobs-reasoning"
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
            </Field>
          </Inline>

          <Inline gap="sm">
            <Field label="Песочница" htmlFor="zala-jobs-sandbox">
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
            </Field>
          </Inline>

          {/* Ф9: роли нужны только датасетам, которые их объявляют. */}
          {Object.keys(availableRoles).length > 0 ? (
            <Field label="Роли моделей" hint="Пусто — модель прогона.">
              <Stack gap="xs">
                {Object.keys(availableRoles).map((role) => (
                  <Inline key={role} gap="sm">
                    <Text size="caption">{role}</Text>
                    <SimpleSelect
                      id={`zala-jobs-role-${role}`}
                      componentId="zala.jobs.form.model_role"
                      value={modelRoles[role] ?? ''}
                      onChange={({ target }) => setModelRoles((prev) => ({ ...prev, [role]: target.value }))}
                    >
                      <SimpleSelectOption value="">—</SimpleSelectOption>
                      {modelOptions.map((option) => (
                        <SimpleSelectOption key={option} value={option}>
                          {option}
                        </SimpleSelectOption>
                      ))}
                    </SimpleSelect>
                  </Inline>
                ))}
              </Stack>
            </Field>
          ) : null}

          {/* P2: роль `judge` читают только O5-таски. Для остальных она
              молча ничего не делает — говорим об этом до отправки. */}
          {judgeRoleIgnored ? (
            <div data-component-id="zala.jobs.form.judge_role_hint">
              <Text tone="muted" size="caption">
                судья применится только к O5; чтобы оценить прогон — «Оценить прогон»
              </Text>
            </div>
          ) : null}

          {/* §2 спеки 2026-11-10: осознанное разрешение судье оценивать свою
              же модель; без отметки действует прежний запрет (422). Блок нужен
              только когда в селекте роли выбран судья: без выбранной роли флаг
              ни на что не влияет. */}
          {modelRoles['judge'] ? (
            <Stack gap="xs">
              <Checkbox
                componentId="zala.jobs.form.allow_self_judge"
                isChecked={allowSelfJudge}
                onChange={(checked) => setAllowSelfJudge(checked)}
              >
                Разрешить модели судить саму себя
              </Checkbox>
              <Text tone="muted" size="caption">
                Судья совпадёт с моделью прогона: вердикты помечаются и в рейтинг не идут.
              </Text>
            </Stack>
          ) : null}

          <Field label="Время запуска" hint="Пусто — сразу; иначе задача ждёт назначенного времени." htmlFor="zala-jobs-scheduled-at">
            <Input
              id="zala-jobs-scheduled-at"
              componentId="zala.jobs.form.scheduled_at"
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
            />
          </Field>

          {/* W5C §11.2: ручки стресс-теста longctx_stress — видны только для
              его датасета/таска. Пустое = не передаём (канон limit). */}
          {isLongctx && (
            <Stack gap="sm">
              <Text bold size="caption">
                Стресс-тест longctx_stress
              </Text>
              <Inline gap="sm">
                <Field label="Контекст от (токенов)" htmlFor="zala-jobs-ctx-min">
                  <Input
                    id="zala-jobs-ctx-min"
                    componentId="zala.jobs.form.ctx_min"
                    type="number"
                    min={0}
                    value={ctxMin}
                    placeholder="по умолчанию"
                    onChange={(e) => setCtxMin(e.target.value)}
                  />
                </Field>
                <Field label="Контекст до (токенов)" htmlFor="zala-jobs-ctx-max">
                  <Input
                    id="zala-jobs-ctx-max"
                    componentId="zala.jobs.form.ctx_max"
                    type="number"
                    min={0}
                    value={ctxMax}
                    placeholder="по умолчанию"
                    onChange={(e) => setCtxMax(e.target.value)}
                  />
                </Field>
              </Inline>
              <Inline gap="sm">
                <Field label="Прирост хода от" htmlFor="zala-jobs-turn-min">
                  <Input
                    id="zala-jobs-turn-min"
                    componentId="zala.jobs.form.turn_min"
                    type="number"
                    min={0}
                    value={turnMin}
                    placeholder="по умолчанию"
                    onChange={(e) => setTurnMin(e.target.value)}
                  />
                </Field>
                <Field label="Прирост хода до" htmlFor="zala-jobs-turn-max">
                  <Input
                    id="zala-jobs-turn-max"
                    componentId="zala.jobs.form.turn_max"
                    type="number"
                    min={0}
                    value={turnMax}
                    placeholder="по умолчанию"
                    onChange={(e) => setTurnMax(e.target.value)}
                  />
                </Field>
                <Field label="Длительность (мин)" htmlFor="zala-jobs-duration">
                  <Input
                    id="zala-jobs-duration"
                    componentId="zala.jobs.form.duration_min"
                    type="number"
                    min={1}
                    value={durationMin}
                    placeholder="по умолчанию"
                    onChange={(e) => setDurationMin(e.target.value)}
                  />
                </Field>
              </Inline>
            </Stack>
          )}
        </Section>

        {advancedOpen ? (
          <section
            data-component-id="zala.jobs.form.advanced_section"
            css={{
              display: 'flex',
              flexDirection: 'column',
              gap: t.space.sm,
              padding: t.space.md,
              background: t.color.surface,
              border: `1px solid ${t.color.border}`,
              borderRadius: t.radius,
            }}
          >
            {/* Свернуть — иконкой справа, как и раскрыть. */}
            <div css={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: t.space.sm }}>
              <Text bold size="title">
                Расширенные параметры
              </Text>
              <button
                type="button"
                data-component-id="zala.jobs.form.advanced_toggle"
                aria-label="Свернуть расширенные параметры"
                aria-expanded
                onClick={() => setAdvancedOpen(false)}
                css={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  width: 24,
                  height: 24,
                  padding: 0,
                  background: 'transparent',
                  border: `1px solid ${t.color.border}`,
                  borderRadius: t.radius,
                  color: t.color.muted,
                  cursor: 'pointer',
                }}
              >
                ▴
              </button>
            </div>

            <Field
              label="Приоритет"
              hint="Больше — раньше в очереди."
              error={err('priority')}
              htmlFor="zala-jobs-priority"
            >
                <Input
                  id="zala-jobs-priority"
                  componentId="zala.jobs.form.priority"
                  type="number"
                  min={0}
                  max={10}
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  validationState={err('priority') ? 'error' : undefined}
                />
            </Field>

            <Field
              label="Лимит времени, мин"
              hint="По истечении задача прерывается."
              error={err('timeLimitMinutes')}
              htmlFor="zala-jobs-time-limit"
            >
                <Input
                  id="zala-jobs-time-limit"
                  componentId="zala.jobs.form.time_limit_minutes"
                  type="number"
                  min={1}
                  value={timeLimitMinutes}
                  placeholder="без лимита"
                  onChange={(e) => setTimeLimitMinutes(e.target.value)}
                  validationState={err('timeLimitMinutes') ? 'error' : undefined}
                />
            </Field>

            <Field
              label="System prompt"
              hint="Только для своих тасков."
              htmlFor="zala-jobs-system-prompt"
            >
              <Input
                id="zala-jobs-system-prompt"
                componentId="zala.jobs.form.system_prompt"
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="Пусто — промпт таска по умолчанию"
              />
            </Field>

            <Inline gap="sm">
              <Field label="Seed" error={err('seed')} htmlFor="zala-jobs-seed">
                <Input
                  id="zala-jobs-seed"
                  componentId="zala.jobs.form.seed"
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                  validationState={err('seed') ? 'error' : undefined}
                />
              </Field>
              <Field label="top_p" htmlFor="zala-jobs-top-p">
                <Input
                  id="zala-jobs-top-p"
                  componentId="zala.jobs.form.top_p"
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={topP}
                  onChange={(e) => setTopP(e.target.value)}
                />
              </Field>
              <Field label="top_k" htmlFor="zala-jobs-top-k">
                <Input
                  id="zala-jobs-top-k"
                  componentId="zala.jobs.form.top_k"
                  type="number"
                  min={0}
                  value={topK}
                  onChange={(e) => setTopK(e.target.value)}
                />
              </Field>
            </Inline>

          </section>
        ) : (
          <button
            type="button"
            data-component-id="zala.jobs.form.advanced_toggle"
            onClick={() => setAdvancedOpen(true)}
            css={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: t.space.sm,
              padding: t.space.md,
              background: t.color.surface,
              border: `1px solid ${t.color.border}`,
              borderRadius: t.radius,
              color: t.color.text,
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <Stack gap="xs">
              <Text bold size="label">
                Расширенные параметры
              </Text>
              <Text tone="muted" size="caption">
                Приоритет, лимит времени, роли моделей, system prompt
              </Text>
            </Stack>
            <Text tone="muted">▾</Text>
          </button>
        )}

        {submitError && (
          <Alert componentId="zala.jobs.submit_error" type="error" message="Задача не создана" description={submitError} />
        )}
      </div>

      <footer
        css={{
          position: 'sticky',
          bottom: 0,
          display: 'flex',
          flexDirection: 'column',
          gap: t.space.xs,
          padding: t.space.sm,
          background: t.color.bg,
          borderTop: `1px solid ${t.color.border}`,
        }}
      >
        <Text tone={errorCount > 0 ? 'danger' : 'muted'} size="caption">
          {errorCount > 0 ? `${errorCount} ошибок — исправьте перед запуском` : summary}
        </Text>
        <Button componentId="zala.jobs.submit" type="primary" onClick={onSubmit} disabled={!canSubmit}>
          {isSubmitting ? 'Ставим в очередь…' : 'Поставить в очередь'}
        </Button>
      </footer>
    </aside>
  );
};

export default JobComposer;
