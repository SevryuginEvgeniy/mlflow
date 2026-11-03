/**
 * ZALABench — валидация формы постановки задачи (Ф9, тикет T4).
 *
 * Чистые функции: строка/значение поля на входе, текст ошибки или `undefined`
 * на выходе. Агрегат `validateJobForm` собирает `Record<поле, текст>` —
 * ровно тот вид, который компонент принимает пропсом `errors` и раскладывает
 * по полям. `onSubmit` остаётся в `JobsPage.tsx` и вызывает те же функции.
 *
 * Контракт — спека `docs/specs/jobs-ui.md` §7 (E1–E10). Сообщения совпадают
 * с прежними текстами `JobsPage.tsx`, чтобы не менять поведение отправки.
 */

/** Поле формы → текст ошибки. Пустой объект — ошибок нет. */
export type ValidationErrors = Record<string, string>;

/** Значения формы, которые участвуют в валидации. */
export interface JobFormValues {
  token: string;
  selection: string[];
  seed: string;
  epochs: string;
  priority: string;
  timeLimitMinutes: string;
  temperature: string;
  maxTokens: string;
  sampleLimit: string;
}

/**
 * Порядок полей в форме. По нему выбирается поле для фокуса (E10) —
 * первый по разметке, а не первый по алфавиту.
 */
export const FIELD_ORDER = [
  'token',
  'selection',
  'seed',
  'epochs',
  'priority',
  'timeLimitMinutes',
  'temperature',
  'maxTokens',
  'sampleLimit',
] as const;

/** E1: пустой токен — отправка не идёт. */
export const validateToken = (token: string): string | undefined =>
  token.trim() === '' ? 'введите токен' : undefined;

/** E9: пустой выбор датасетов/тасков. */
export const validateSelection = (selection: string[]): string | undefined =>
  selection.length === 0 ? 'выберите датасет или служебный таск' : undefined;

/** E2: seed — целое; пустое поле сервис трактует как 0. */
export const validateSeed = (seed: string): string | undefined =>
  Number.isInteger(Number(seed)) ? undefined : 'seed: ожидалось целое число';

/** E3: epochs — целое >= 1. */
export const validateEpochs = (epochs: string): string | undefined => {
  const value = Number(epochs);
  return Number.isInteger(value) && value >= 1 ? undefined : 'epochs: ожидалось целое число >= 1';
};

/** E4: приоритет — целое 0..10; пустое поле = 0. */
export const validatePriority = (priority: string): string | undefined => {
  const value = priority.trim() === '' ? 0 : Number(priority);
  return Number.isInteger(value) && value >= 0 && value <= 10 ? undefined : 'приоритет: целое 0..10';
};

/** E5: лимит времени — пусто (без лимита) или целое >= 1 мин. */
export const validateTimeLimit = (minutes: string): string | undefined => {
  if (minutes.trim() === '') {
    return undefined;
  }
  const value = Number(minutes);
  return Number.isInteger(value) && value >= 1
    ? undefined
    : 'лимит времени: пусто (без лимита) или целое >= 1 мин';
};

/** E6: temperature — число 0.0..2.0. */
export const validateTemperature = (temperature: string): string | undefined => {
  const value = Number(temperature);
  if (temperature.trim() === '' || !Number.isFinite(value)) {
    return 'temperature: ожидалось число';
  }
  return value >= 0 && value <= 2 ? undefined : 'temperature: диапазон 0.0–2.0';
};

/** E7: max_tokens — пусто (без лимита) или целое >= 1. */
export const validateMaxTokens = (maxTokens: string): string | undefined => {
  if (maxTokens.trim() === '') {
    return undefined;
  }
  const value = Number(maxTokens);
  return Number.isInteger(value) && value >= 1
    ? undefined
    : 'max_tokens: пусто (без лимита) или целое >= 1';
};

/** E8: лимит сэмплов — пусто (весь датасет) или целое >= 1. */
export const validateSampleLimit = (limit: string): string | undefined => {
  if (limit.trim() === '') {
    return undefined;
  }
  const value = Number(limit);
  return Number.isInteger(value) && value >= 1
    ? undefined
    : 'лимит сэмплов: пусто (весь датасет) или целое >= 1';
};

/**
 * E10: все ошибки сразу. Поля без ошибки в результат не попадают, поэтому
 * `Object.keys(errors).length` — это и есть «N ошибок» в сводке.
 */
export const validateJobForm = (values: JobFormValues): ValidationErrors => {
  const errors: ValidationErrors = {};
  const checks: Array<[string, string | undefined]> = [
    ['token', validateToken(values.token)],
    ['selection', validateSelection(values.selection)],
    ['seed', validateSeed(values.seed)],
    ['epochs', validateEpochs(values.epochs)],
    ['priority', validatePriority(values.priority)],
    ['timeLimitMinutes', validateTimeLimit(values.timeLimitMinutes)],
    ['temperature', validateTemperature(values.temperature)],
    ['maxTokens', validateMaxTokens(values.maxTokens)],
    ['sampleLimit', validateSampleLimit(values.sampleLimit)],
  ];
  for (const [field, message] of checks) {
    if (message) {
      errors[field] = message;
    }
  }
  return errors;
};

/** E10: поле, на которое переводится фокус — первое по порядку разметки. */
export const firstErrorField = (errors: ValidationErrors): string | undefined =>
  FIELD_ORDER.find((field) => Boolean(errors[field]));
