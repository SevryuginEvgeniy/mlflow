/**
 * Юнит-тесты валидации формы постановки задачи (Ф9, тикет T4).
 *
 * Каждый E-case из спеки `docs/specs/jobs-ui.md` §7 получает тест
 * `test_<функция>_e<N>_<случай>`. Функции чистые: строка формы на входе,
 * `Record<поле, текст ошибки>` на выходе — без React и без сети.
 */
import { describe, it, expect } from '@jest/globals';

import {
  firstErrorField,
  validateEpochs,
  validateJobForm,
  validateMaxTokens,
  validatePriority,
  validateSampleLimit,
  validateSeed,
  validateSelection,
  validateTemperature,
  validateTimeLimit,
  validateToken,
} from './validation';

describe('validateToken', () => {
  it('test_validateToken_e1_empty', () => {
    expect(validateToken('')).toBe('введите токен');
    expect(validateToken('   ')).toBe('введите токен');
  });

  it('test_validateToken_e1_filled', () => {
    expect(validateToken('secret')).toBeUndefined();
  });
});

describe('validateSeed', () => {
  it('test_validateSeed_e2_not_integer', () => {
    expect(validateSeed('1.5')).toBe('seed: ожидалось целое число');
    expect(validateSeed('abc')).toBe('seed: ожидалось целое число');
  });

  it('test_validateSeed_e2_integer', () => {
    expect(validateSeed('42')).toBeUndefined();
    // Пустое поле сервис трактует как 0 — это не ошибка.
    expect(validateSeed('')).toBeUndefined();
  });
});

describe('validateEpochs', () => {
  it('test_validateEpochs_e3_less_than_one', () => {
    expect(validateEpochs('0')).toBe('epochs: ожидалось целое число >= 1');
    expect(validateEpochs('-3')).toBe('epochs: ожидалось целое число >= 1');
    expect(validateEpochs('1.5')).toBe('epochs: ожидалось целое число >= 1');
  });

  it('test_validateEpochs_e3_valid', () => {
    expect(validateEpochs('1')).toBeUndefined();
    expect(validateEpochs('10')).toBeUndefined();
  });
});

describe('validatePriority', () => {
  it('test_validatePriority_e4_out_of_range', () => {
    expect(validatePriority('11')).toBe('приоритет: целое 0..10');
    expect(validatePriority('-1')).toBe('приоритет: целое 0..10');
    expect(validatePriority('2.5')).toBe('приоритет: целое 0..10');
  });

  it('test_validatePriority_e4_in_range', () => {
    expect(validatePriority('0')).toBeUndefined();
    expect(validatePriority('10')).toBeUndefined();
    // Пустое поле = приоритет 0.
    expect(validatePriority('')).toBeUndefined();
  });
});

describe('validateTimeLimit', () => {
  it('test_validateTimeLimit_e5_zero', () => {
    expect(validateTimeLimit('0')).toBe('лимит времени: пусто (без лимита) или целое >= 1 мин');
    expect(validateTimeLimit('-5')).toBe('лимит времени: пусто (без лимита) или целое >= 1 мин');
  });

  it('test_validateTimeLimit_e5_empty_or_valid', () => {
    expect(validateTimeLimit('')).toBeUndefined();
    expect(validateTimeLimit('30')).toBeUndefined();
  });
});

describe('validateTemperature', () => {
  it('test_validateTemperature_e6_out_of_range', () => {
    expect(validateTemperature('2.5')).toBe('temperature: диапазон 0.0–2.0');
    expect(validateTemperature('-0.1')).toBe('temperature: диапазон 0.0–2.0');
  });

  it('test_validateTemperature_e6_not_a_number', () => {
    expect(validateTemperature('')).toBe('temperature: ожидалось число');
    expect(validateTemperature('abc')).toBe('temperature: ожидалось число');
  });

  it('test_validateTemperature_e6_in_range', () => {
    expect(validateTemperature('0')).toBeUndefined();
    expect(validateTemperature('0.8')).toBeUndefined();
    expect(validateTemperature('2')).toBeUndefined();
  });
});

describe('validateMaxTokens', () => {
  it('test_validateMaxTokens_e7_zero', () => {
    expect(validateMaxTokens('0')).toBe('max_tokens: пусто (без лимита) или целое >= 1');
    expect(validateMaxTokens('1.5')).toBe('max_tokens: пусто (без лимита) или целое >= 1');
  });

  it('test_validateMaxTokens_e7_empty_or_valid', () => {
    expect(validateMaxTokens('')).toBeUndefined();
    expect(validateMaxTokens('100')).toBeUndefined();
  });
});

describe('validateSampleLimit', () => {
  it('test_validateSampleLimit_e8_zero', () => {
    expect(validateSampleLimit('0')).toBe('лимит сэмплов: пусто (весь датасет) или целое >= 1');
    expect(validateSampleLimit('-2')).toBe('лимит сэмплов: пусто (весь датасет) или целое >= 1');
  });

  it('test_validateSampleLimit_e8_empty_or_valid', () => {
    expect(validateSampleLimit('')).toBeUndefined();
    expect(validateSampleLimit('10')).toBeUndefined();
  });
});

describe('validateSelection', () => {
  it('test_validateSelection_e9_empty', () => {
    expect(validateSelection([])).toBe('выберите датасет или служебный таск');
  });

  it('test_validateSelection_e9_filled', () => {
    expect(validateSelection(['hle'])).toBeUndefined();
  });
});

const validValues = {
  token: 'secret',
  selection: ['hle'],
  seed: '42',
  epochs: '1',
  priority: '0',
  timeLimitMinutes: '',
  temperature: '0.8',
  maxTokens: '',
  sampleLimit: '',
};

describe('validateJobForm', () => {
  it('test_validateJobForm_e10_multiple_errors', () => {
    const errors = validateJobForm({
      token: '',
      selection: [],
      seed: '1.5',
      epochs: '0',
      priority: '11',
      timeLimitMinutes: '0',
      temperature: '3',
      maxTokens: '0',
      sampleLimit: '0',
    });
    expect(Object.keys(errors).sort()).toEqual(
      ['epochs', 'maxTokens', 'priority', 'sampleLimit', 'seed', 'selection', 'temperature', 'timeLimitMinutes', 'token'].sort(),
    );
    // Фокус — на первом поле в порядке формы.
    expect(firstErrorField(errors)).toBe('token');
  });

  it('test_validateJobForm_e10_valid', () => {
    expect(validateJobForm(validValues)).toEqual({});
    expect(firstErrorField({})).toBeUndefined();
  });

  it('test_validateJobForm_e10_first_error_follows_field_order', () => {
    const errors = validateJobForm({ ...validValues, selection: [], temperature: '9' });
    expect(Object.keys(errors)).toEqual(['selection', 'temperature']);
    expect(firstErrorField(errors)).toBe('selection');
  });
});
