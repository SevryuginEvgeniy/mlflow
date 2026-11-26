/**
 * Лист сравнения — рендер §3.7: вердикт-заголовок, панель условий (E5),
 * счётчик скрытых метрик (E6), «мало данных» (E7), пустое состояние (E12)
 * и переключатель «Только различия».
 */
import { describe, it, expect, jest } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { CompareMetric, CompareRun, CompareStamp } from '../compare';
import CompareSheet from '../CompareSheet';
import type { CompareSheetProps } from '../CompareSheet';

const stamp = (overrides: Partial<CompareStamp> = {}): CompareStamp => ({
  dataset: 'nx-dataset',
  scoring: 'nx-scoring',
  judge: 'nx-judge',
  ground_truth: 'nx-gt',
  prompts: 'nx-prompts',
  judge_stamp: 'judge-stamp',
  ...overrides,
});

const metric = (
  name: string,
  value: number | null,
  ciLower: number | null = null,
  ciUpper: number | null = null,
  status = 'ok',
): CompareMetric => ({ name, value, ciLower, ciUpper, status });

const run = (overrides: Partial<CompareRun> = {}): CompareRun => ({
  runId: 'run-a',
  runName: 'GLM run',
  model: 'GLM',
  dataset: 'math_notools',
  status: 'FINISHED',
  stamp: stamp(),
  metrics: [],
  ...overrides,
});

const buildProps = (overrides: Partial<CompareSheetProps> = {}): CompareSheetProps => ({
  a: run(),
  b: run({ runId: 'run-b', runName: 'DS run', model: 'DS-CLUSTER' }),
  onClose: jest.fn(),
  ...overrides,
});

const renderSheet = (overrides: Partial<CompareSheetProps> = {}) => {
  const props = buildProps(overrides);
  renderWithIntl(
    <DesignSystemProvider>
      <CompareSheet {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

const text = (value: string): HTMLElement => screen.getByText(value);
const matchText = (value: RegExp): HTMLElement => screen.getByText(value);

describe('CompareSheet', () => {
  it('вердикт: значимая разница называет победителя и метрику', () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] }),
      b: run({ runId: 'run-b', runName: 'DS run', metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)] }),
    });
    expect(matchText(/DS run лучше: pass_at_k \+0\.3/)).toBeTruthy();
    expect(text('значимо')).toBeTruthy();
  });

  it('E5: панель условий показывает чипы различий и пометку «справочно»', () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] }),
      b: run({
        runId: 'run-b',
        stamp: stamp({ prompts: 'other' }),
        metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)],
      }),
    });
    expect(text('Условия различаются — часть чисел справочно')).toBeTruthy();
    expect(text('prompts ≠')).toBeTruthy();
    expect(matchText(/Сравнимо только общее/)).toBeTruthy();
  });

  it('E6: метрика без пары — в футере «скрыто 1 метрик»', () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45), metric('exact_match', 0.9, 0.8, 0.95)] }),
      b: run({ runId: 'run-b', metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)] }),
    });
    expect(text('скрыто 1 метрик')).toBeTruthy();
  });

  it('E7: insufficient_data — «мало данных» и вердикт без победителя', () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] }),
      b: run({ runId: 'run-b', metrics: [metric('pass_at_k', null, null, null, 'insufficient_data')] }),
    });
    expect(screen.getAllByText('мало данных').length).toBeGreaterThan(0);
    expect(matchText(/Мало данных: значения предварительные/)).toBeTruthy();
  });

  it('E12: без второго прогона — пустое состояние с действием', async () => {
    const onCompareWithBase = jest.fn();
    renderSheet({ b: null, onCompareWithBase });
    expect(text('Сравнение пустое')).toBeTruthy();
    await userEvent.click(text('Сравнить с базой'));
    expect(onCompareWithBase).toHaveBeenCalledTimes(1);
  });

  it('«Только различия» включён по умолчанию и прячет равные строки', async () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.5, 0.4, 0.6), metric('exact_match', 0.9, 0.8, 0.95)] }),
      b: run({
        runId: 'run-b',
        metrics: [metric('pass_at_k', 0.5, 0.4, 0.6), metric('exact_match', 0.7, 0.6, 0.8)],
      }),
    });
    expect(screen.queryByText('pass_at_k')).toBeNull();
    expect(text('exact_match')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('Только различия'));
    expect(text('pass_at_k')).toBeTruthy();
  });

  it('D3: пустая метрика не рисуется прочерком', () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45), metric('compile_rate', null, null, null, 'not_applicable')] }),
      b: run({
        runId: 'run-b',
        metrics: [metric('pass_at_k', 0.7, 0.6, 0.8), metric('compile_rate', null, null, null, 'not_applicable')],
      }),
    });
    expect(text('pass_at_k')).toBeTruthy();
    expect(screen.queryByText('compile_rate')).toBeNull();
    expect(screen.queryByText('—')).toBeNull();
  });

  it('D9/D10: insufficient_data в ячейке и стрелка по знаку дельты', () => {
    renderSheet({
      a: run({
        metrics: [
          { ...metric('pass_at_k', null, null, null, 'insufficient_data'), n: '3' },
          metric('latency_p50', 2.1),
        ],
      }),
      b: run({
        runId: 'run-b',
        metrics: [
          { ...metric('pass_at_k', null, null, null, 'insufficient_data'), n: '3' },
          metric('latency_p50', 0.7),
        ],
      }),
    });
    expect(screen.getAllByText('мало данных: 3 из 5')).toHaveLength(2);
    expect(text('↓ -1.4')).toBeTruthy();
  });

  it('«Закрыть» зовёт onClose', async () => {
    const props = renderSheet();
    await userEvent.click(text('Закрыть'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

/**
 * P8-UI: лист — flex-колонка. Тело обязано забирать остаток высоты
 * (`flex: 1`) и сжиматься (`minHeight: 0`), иначе `overflow: hidden` корня
 * обрезает низ листа и прокрутка не работает.
 *
 * Свойства заданы инлайном (как в `RunRow.tsx`): css-проп emotion в jest не
 * применяется, поэтому сжатие листа проверяется по `style` узлов.
 */
describe('CompareSheet: раскладка листа (P8-UI)', () => {
  const byComponentId = (componentId: string): HTMLElement => {
    const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
    expect(node).not.toBeNull();
    return node as HTMLElement;
  };

  it('корень и тело сжимаются, тело прокручивается', () => {
    renderSheet({
      a: run({ metrics: [metric('pass_at_k', 0.4, 0.3, 0.45)] }),
      b: run({ runId: 'run-b', runName: 'DS run', metrics: [metric('pass_at_k', 0.7, 0.6, 0.8)] }),
    });

    const sheet = byComponentId('zala.runs.compare_sheet');
    expect(sheet.style.flex).toBe('1');
    expect(sheet.style.minHeight).toMatch(/^0(px)?$/);

    const body = byComponentId('zala.runs.compare_sheet.body');
    expect(body.style.flex).toBe('1');
    expect(body.style.minHeight).toMatch(/^0(px)?$/);
  });
});
