/**
 * T6 — матрица прогонов (§3.11, E24).
 *
 * Проверяется то, что нельзя увидеть глазами в диффе: колонки — пересечение
 * фактических метрик строк, порядок колонок по секциям §3.1, тепло
 * относительно базы с учётом направления метрики и два действия строки
 * (клик — новая база, Ctrl+клик — в лоток).
 */

import { jest, describe, it, expect } from '@jest/globals';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { CompareMetric } from '../compare';
import { RunsMatrix, heatCell, matrixColumns, sortMetricNames, withAlpha } from '../RunsMatrix';
import type { MatrixRun, RunsMatrixProps } from '../RunsMatrix';

const metric = (name: string, value: number | null, status = 'ok'): CompareMetric => ({
  name,
  value,
  ciLower: null,
  ciUpper: null,
  status,
});

const run = (overrides: Partial<MatrixRun> = {}): MatrixRun => ({
  runId: 'run-a',
  runName: 'GLM run',
  model: 'GLM',
  metrics: [],
  ...overrides,
});

const buildProps = (overrides: Partial<RunsMatrixProps> = {}): RunsMatrixProps => ({
  runs: [],
  baseId: null,
  trayIds: [],
  onSelectBase: jest.fn(),
  onToggleTray: jest.fn(),
  ...overrides,
});

const renderMatrix = (overrides: Partial<RunsMatrixProps> = {}) => {
  const props = buildProps(overrides);
  renderWithIntl(
    <DesignSystemProvider>
      <RunsMatrix {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

describe('E24: колонки матрицы — пересечение метрик', () => {
  it('оставляет только метрики, которые есть у каждого прогона', () => {
    const runs = [
      run({ runId: 'a', metrics: [metric('pass_at_k', 0.5), metric('tokens_total', 100), metric('judge_score', 4)] }),
      run({ runId: 'b', metrics: [metric('pass_at_k', 0.6), metric('tokens_total', 120)] }),
    ];

    expect(matrixColumns(runs)).toEqual(['pass_at_k', 'tokens_total']);
  });

  it('не рисует колонку, которой нет хотя бы у одного прогона', () => {
    renderMatrix({
      runs: [
        run({ runId: 'a', metrics: [metric('pass_at_k', 0.5), metric('judge_score', 4)] }),
        run({ runId: 'b', metrics: [metric('pass_at_k', 0.6)] }),
      ],
    });

    expect(screen.getByText('pass_at_k')).toBeTruthy();
    expect(screen.queryByText('judge_score')).toBeNull();
  });

  it('метрика без значения не считается присутствующей', () => {
    const runs = [
      run({ runId: 'a', metrics: [metric('pass_at_k', 0.5), metric('judge_score', null, 'insufficient_data')] }),
      run({ runId: 'b', metrics: [metric('pass_at_k', 0.6), metric('judge_score', null, 'insufficient_data')] }),
    ];

    expect(matrixColumns(runs)).toEqual(['pass_at_k']);
  });

  it('незагруженные строки не участвуют в пересечении', () => {
    const runs = [run({ runId: 'a', metrics: [metric('pass_at_k', 0.5)] }), run({ runId: 'b', metrics: null })];

    expect(matrixColumns(runs)).toEqual(['pass_at_k']);
  });

  it('без общих метрик показывает текст, а не пустую таблицу', () => {
    renderMatrix({
      runs: [run({ runId: 'a', metrics: [metric('pass_at_k', 0.5)] }), run({ runId: 'b', metrics: [] })],
    });

    expect(screen.getByText('Общих метрик у прогонов датасета нет')).toBeTruthy();
  });
});

describe('порядок колонок §3.1', () => {
  it('сортирует по секциям, а внутри секции — по реестру, не по алфавиту', () => {
    expect(sortMetricNames(['tokens_total', 'pass_at_k', 'judge_score', 'exact_match'])).toEqual([
      'exact_match',
      'pass_at_k',
      'judge_score',
      'tokens_total',
    ]);
  });

  it('незнакомая метрика уходит в конец («Прочее»)', () => {
    expect(sortMetricNames(['brand_new_metric', 'pass_at_k'])).toEqual(['pass_at_k', 'brand_new_metric']);
  });

  it('R-14: «Детекторы» — точный порядок реестра', () => {
    expect(
      sortMetricNames([
        'tool_call_format_error',
        'seq_rep_3',
        'package_hallucination',
        'json_format_error',
        'distinct_3',
        'seq_rep_2',
        'distinct_2',
      ]),
    ).toEqual([
      'package_hallucination',
      'distinct_2',
      'distinct_3',
      'seq_rep_2',
      'seq_rep_3',
      'json_format_error',
      'tool_call_format_error',
    ]);
  });

  it('R-14: «Детекторы» идут перед «Прочим»', () => {
    expect(sortMetricNames(['brand_new_metric', 'package_hallucination'])).toEqual([
      'package_hallucination',
      'brand_new_metric',
    ]);
  });
});

describe('тепло относительно базы', () => {
  it('больше — лучше: значение выше базы красится как «лучше»', () => {
    expect(heatCell(0.6, 0.5, 'up')).toEqual({ level: 4, tone: 'better' });
    expect(heatCell(0.4, 0.5, 'up')).toEqual({ level: 4, tone: 'worse' });
  });

  it('меньше — лучше: значение ниже базы красится как «лучше»', () => {
    expect(heatCell(90, 100, 'down')).toEqual({ level: 3, tone: 'better' });
    expect(heatCell(120, 100, 'down')).toEqual({ level: 4, tone: 'worse' });
  });

  it('равенство и метрика без направления — без тепла (E19)', () => {
    expect(heatCell(0.5, 0.5, 'up')).toEqual({ level: 0, tone: 'none' });
    expect(heatCell(10, 5, 'none')).toEqual({ level: 0, tone: 'none' });
  });

  it('нет базы или значения — без тепла', () => {
    expect(heatCell(null, 0.5, 'up')).toEqual({ level: 0, tone: 'none' });
    expect(heatCell(0.5, null, 'up')).toEqual({ level: 0, tone: 'none' });
  });

  it('ступень растёт с относительным отклонением', () => {
    const levels = [0.505, 0.515, 0.53, 0.575, 0.7].map((value) => heatCell(value, 0.5, 'up').level);
    expect(levels).toEqual([1, 2, 3, 4, 5]);
  });

  it('альфа накладывается на токен темы, а не задаёт свой цвет', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(withAlpha('#f00', 0.25)).toBe('rgba(255, 0, 0, 0.25)');
  });
});

describe('действия строки', () => {
  it('клик делает прогон базой', async () => {
    const props = renderMatrix({
      runs: [run({ runId: 'run-a', metrics: [metric('pass_at_k', 0.5)] })],
    });

    await userEvent.click(screen.getByText('GLM'));
    expect(props.onSelectBase).toHaveBeenCalledWith('run-a');
    expect(props.onToggleTray).not.toHaveBeenCalled();
  });

  it('Ctrl+клик кладёт прогон в лоток, а не меняет базу', () => {
    const props = renderMatrix({
      runs: [run({ runId: 'run-a', metrics: [metric('pass_at_k', 0.5)] })],
    });

    fireEvent.click(screen.getByText('GLM'), { ctrlKey: true });
    expect(props.onToggleTray).toHaveBeenCalledWith('run-a');
    expect(props.onSelectBase).not.toHaveBeenCalled();
  });

  it('база помечена тегом и подсвечена', () => {
    renderMatrix({
      runs: [
        run({ runId: 'run-a', metrics: [metric('pass_at_k', 0.5)] }),
        run({ runId: 'run-b', model: 'DS', metrics: [metric('pass_at_k', 0.6)] }),
      ],
      baseId: 'run-a',
    });

    expect(screen.getByText('база')).toBeTruthy();
    expect(screen.getByText('0.5')).toBeTruthy();
    expect(screen.getByText('0.6')).toBeTruthy();
  });
});
