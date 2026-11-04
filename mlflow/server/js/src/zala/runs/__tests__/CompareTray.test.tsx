/**
 * Лоток сравнения — E12 (один прогон) и E13 (переполнение), §3.7.
 *
 * E13 проверяется вместе с политикой `addToTray` из `compare.ts`: компонент
 * показывает то, что ему дали, а вытеснение самого старого — чистая функция.
 */
import { describe, it, expect, jest } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { CompareRun } from '../compare';
import { addToTray } from '../compare';
import CompareTray, { trayChipLabel } from '../CompareTray';
import type { CompareTrayProps, TrayItem } from '../CompareTray';

const item = (id: string, model = 'GLM'): TrayItem => ({ runId: id, model, runName: `run ${id}` });

const asCompareRun = (id: string): CompareRun => ({
  runId: id,
  runName: `run ${id}`,
  model: 'GLM',
  dataset: 'math_notools',
  status: 'FINISHED',
  stamp: {
    dataset: null,
    scoring: null,
    judge: null,
    ground_truth: null,
    prompts: null,
    judge_stamp: null,
  },
  metrics: [],
});

const buildProps = (overrides: Partial<CompareTrayProps> = {}): CompareTrayProps => ({
  runs: [],
  onRemove: jest.fn(),
  onCompare: jest.fn(),
  onClear: jest.fn(),
  ...overrides,
});

const renderTray = (overrides: Partial<CompareTrayProps> = {}) => {
  const props = buildProps(overrides);
  renderWithIntl(
    <DesignSystemProvider>
      <CompareTray {...props} />
    </DesignSystemProvider>,
  );
  return props;
};

const compareButton = () => screen.getByText('Сравнить').closest('button') as HTMLButtonElement;

/**
 * Чипы лотка. `Tag` дизайн-системы вешает `data-component-id` и на обёртку,
 * и на содержимое, поэтому берём только внешние узлы.
 */
const chips = (): HTMLElement[] =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-component-id="zala.runs.tray.chip"]')).filter(
    (node) => !node.parentElement?.closest('[data-component-id="zala.runs.tray.chip"]'),
  );

describe('CompareTray', () => {
  it('E12: один прогон — «Сравнить» неактивна и есть подсказка', () => {
    renderTray({ runs: [item('aaaaaaaa-1')] });
    expect(compareButton().disabled).toBe(true);
    expect(screen.getByText('Отметьте второй прогон, чтобы сравнить')).toBeTruthy();
    expect(chips()).toHaveLength(1);
  });

  it('E12: пустой лоток — подсказка «Отметьте два прогона»', () => {
    renderTray();
    expect(screen.getByText('Отметьте два прогона, чтобы сравнить')).toBeTruthy();
    expect(screen.queryByText('Сравнить')).toBeNull();
  });

  it('E13: четвёртый прогон вытесняет самый старый — в лотке B, C, D', () => {
    let tray: CompareRun[] = [];
    ['a', 'b', 'c', 'd'].forEach((id) => {
      tray = addToTray(tray, asCompareRun(id));
    });
    renderTray({ runs: tray });
    expect(chips()).toHaveLength(3);
    expect(chips().map((chip) => chip.textContent)).toEqual([
      trayChipLabel(item('b'), 0),
      trayChipLabel(item('c'), 1),
      trayChipLabel(item('d'), 2),
    ]);
    expect(screen.queryByText(/· GLM a/)).toBeNull();
  });

  it('два прогона — «Сравнить» активна, чипы A и B', () => {
    renderTray({ runs: [item('aaaaaaaa-1'), item('bbbbbbbb-2', 'DS-CLUSTER')] });
    expect(compareButton().disabled).toBe(false);
    expect(chips().map((chip) => chip.textContent)).toEqual(['A · GLM aaaaaaaa', 'B · DS-CLUSTER bbbbbbbb']);
  });

  it('«Сравнить» и «Очистить» зовут колбэки', async () => {
    const props = renderTray({ runs: [item('aaaaaaaa-1'), item('bbbbbbbb-2')] });
    await userEvent.click(compareButton());
    expect(props.onCompare).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByText('Очистить'));
    expect(props.onClear).toHaveBeenCalledTimes(1);
  });

  it('крестик чипа убирает прогон по runId', async () => {
    const props = renderTray({ runs: [item('aaaaaaaa-1'), item('bbbbbbbb-2')] });
    const close = chips()[0].querySelector('button');
    expect(close).not.toBeNull();
    await userEvent.click(close as HTMLElement);
    expect(props.onRemove).toHaveBeenCalledWith('aaaaaaaa-1');
  });
});
