/**
 * Таблица вердиктов (E32, §3.6): колонки, раскрытие, «не оценивалось».
 *
 * Компонент чистый: данные приходят пропсом, сеть не нужна (GOTCHAS п.105).
 */
import { jest, describe, it, expect } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { RunSampleData } from './runsApi';
import { SamplesTable } from './SamplesTable';

const sample = (overrides: Partial<RunSampleData> = {}): RunSampleData => ({
  sampleId: 'sample-0001-aaaa',
  input: 'вопрос 1',
  output: 'ответ 1',
  target: null,
  score: null,
  scorerName: null,
  verdict: null,
  explanation: null,
  judgeModel: null,
  judgeScore: null,
  judgeRationale: null,
  judgeKind: null,
  judgeInputTokens: null,
  judgeOutputTokens: null,
  startedAt: null,
  stopReason: null,
  truncated: false,
  reasoningTokens: null,
  reasoningTokensEstimated: null,
  reasoningChars: null,
  ...overrides,
});

const renderTable = (samples: RunSampleData[], onJudge?: () => void) => {
  renderWithIntl(
    <DesignSystemProvider>
      <SamplesTable samples={samples} onJudge={onJudge} />
    </DesignSystemProvider>,
  );
};

const rows = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-component-id="zala.samples.row"]'));

describe('E32: таблица сэмплов', () => {
  it('E32: колонки Scorer/Судья/Обоснование на месте', () => {
    renderTable([sample()]);
    expect(screen.getByText('Сэмпл')).toBeTruthy();
    expect(screen.getByText('Scorer (C/I/N или доля)')).toBeTruthy();
    expect(screen.getByText('Судья (0–10)')).toBeTruthy();
    expect(screen.getByText('Обоснование')).toBeTruthy();
  });

  it('E32: null — «не оценивалось», а не ноль', () => {
    renderTable([sample()]);
    expect(screen.getAllByText('не оценивалось').length).toBe(2);
    expect(screen.queryByText('0')).toBeNull();
  });

  it('E32: раскрытие строки показывает тип судьи, скорера, эталон и ответ', async () => {
    renderTable([
      sample({
        target: 'эталонный ответ',
        output: 'ответ модели',
        score: 0.8,
        scorerName: 'exact_match',
        verdict: { score: 'C' },
        explanation: 'совпало с эталоном',
        judgeScore: 7.5,
        judgeRationale: 'ответ полный',
        judgeKind: 'single',
      }),
    ]);
    expect(document.querySelector('[data-component-id="zala.samples.details"]')).toBeNull();
    await userEvent.click(rows()[0] as HTMLElement);
    const details = document.querySelector('[data-component-id="zala.samples.details"]');
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain('single');
    expect(details?.textContent).toContain('exact_match');
    expect(details?.textContent).toContain('совпало с эталоном');
    expect(details?.textContent).toContain('эталонный ответ');
    expect(details?.textContent).toContain('ответ модели');
  });

  it('E32: вердикт скорера {"score": "C"} — буква и доля', () => {
    renderTable([sample({ score: 0.8, scorerName: 'exact_match', verdict: { score: 'C' } })]);
    expect(screen.getByText('C (0.8)')).toBeTruthy();
  });

  it('E32: числовой вердикт скорера — число', () => {
    renderTable([sample({ score: 0.62, scorerName: 'exact_match', verdict: 0.62 })]);
    expect(screen.getByText('0.62')).toBeTruthy();
  });

  it('Ф11 §4.1: колонки времени, обрезки и reasoning на месте', () => {
    renderTable([sample()]);
    expect(screen.getByText('Начало')).toBeTruthy();
    expect(screen.getByText('Обрезка')).toBeTruthy();
    expect(screen.getByText('Reasoning')).toBeTruthy();
  });

  it('Ф11 §4.1: время начала показывается, неизвестное — прочерк', () => {
    const started = new Date(2026, 10, 10, 9, 14, 7).getTime();
    renderTable([sample({ startedAt: started })]);
    expect(screen.getByText('09:14:07')).toBeTruthy();
    renderTable([sample({ sampleId: 'sample-0002-bbbb' })]);
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('Ф11 §4.1: обрезка помечается, причина остановки — в подсказке', () => {
    renderTable([sample({ truncated: true, stopReason: 'max_tokens' })]);
    const tag = screen.getByText('обрезано').closest('[title]');
    expect(tag?.getAttribute('title')).toBe('max_tokens');
  });

  it('Ф11 §4.1: точный reasoning без ≈, оценка — с ≈ и подсказкой', () => {
    renderTable([sample({ reasoningTokens: 123 })]);
    expect(screen.getByText('123').getAttribute('title')).toBe('точное значение от провайдера');
    renderTable([sample({ sampleId: 'sample-0002-bbbb', reasoningTokensEstimated: 456 })]);
    expect(screen.getByText('≈456').getAttribute('title')).toBe('оценка по тексту reasoning');
  });

  it('E32: кнопка «Оценить прогон» вызывает onJudge', async () => {
    const onJudge = jest.fn();
    renderTable([sample()], onJudge);
    await userEvent.click(screen.getByText('Оценить прогон'));
    expect(onJudge).toHaveBeenCalled();
  });

  it('E32: без onJudge кнопки нет', () => {
    renderTable([sample()]);
    expect(screen.queryByText('Оценить прогон')).toBeNull();
  });
});
