/**
 * Строка списка (§3.5): цвет дельты по направлению метрики (D8, §3.8) и
 * чип несравнимости — длинный перечень полей сокращается, чтобы строка не
 * расширялась за пояс списка (§3.5, последний абзац).
 */
import { describe, it, expect } from '@jest/globals';
import { screen } from '@testing-library/react';
import { DesignSystemProvider } from '@databricks/design-system';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';

import type { NXStamp, RunRowData } from '../runsApi';
import { RunRow, rowDeltaTone } from '../RunRow';

describe('rowDeltaTone (D8 — цвет по направлению, а не по знаку)', () => {
  it('up: рост — лучше, падение — хуже', () => {
    expect(rowDeltaTone('up', 0.2)).toBe('better');
    expect(rowDeltaTone('up', -0.2)).toBe('worse');
  });

  it('down: рост — хуже, падение — лучше', () => {
    expect(rowDeltaTone('down', 0.2)).toBe('worse');
    expect(rowDeltaTone('down', -0.2)).toBe('better');
  });

  it('ноль, пустая дельта и метрика без направления — без подсветки', () => {
    expect(rowDeltaTone('up', 0)).toBe('equal');
    expect(rowDeltaTone('up', null)).toBe('equal');
    expect(rowDeltaTone('none', 0.2)).toBe('equal');
  });
});

const stamp = (over: Partial<NXStamp> = {}): NXStamp => ({
  dataset: 'ds',
  scoring: 'sc',
  judge: 'jd',
  ground_truth: 'gt',
  prompts: 'pr',
  judge_stamp: 'js',
  ...over,
});

const runRow = (over: Partial<RunRowData> = {}): RunRowData => ({
  run_id: 'run-other',
  run_name: 'прогон',
  model: 'GLM-CLUSTER',
  dataset: 'ds',
  status: 'FINISHED',
  start_time: 0,
  stamp: stamp(),
  key_metric: 0.5,
  key_metric_name: 'exact_match',
  group_id: null,
  ...over,
});

const renderRow = (run: RunRowData, base: RunRowData | null): void => {
  renderWithIntl(
    <DesignSystemProvider>
      <RunRow
        run={run}
        base={base}
        isInTray={false}
        trayNonEmpty={false}
        isOutOfFilter={false}
        narrow={false}
        onOpen={() => undefined}
        onOpenDetails={() => undefined}
        onToggleTray={() => undefined}
      />
    </DesignSystemProvider>,
  );
};

const byComponentId = (componentId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
  expect(node).not.toBeNull();
  return node as HTMLElement;
};

describe('чип несравнимости (§3.5 — строка не расширяется за пояс)', () => {
  it('длинный перечень полей — короткая подпись, полный перечень в title', () => {
    renderRow(
      runRow(),
      runRow({ run_id: 'run-base', stamp: stamp({ dataset: 'x', scoring: 'x', ground_truth: 'x', prompts: 'x' }) }),
    );

    const chip = byComponentId('zala.runs.row.incomparable');
    expect(chip.textContent).toBe('≠ 4 полей');
    expect(chip.getAttribute('title')).toBe('dataset, scoring, ground_truth, prompts');
  });

  it('короткий перечень (1–2 поля) остаётся перечнем', () => {
    renderRow(runRow(), runRow({ run_id: 'run-base', stamp: stamp({ dataset: 'x', prompts: 'y' }) }));

    const chip = byComponentId('zala.runs.row.incomparable');
    expect(chip.textContent).toBe('≠ dataset, prompts');
    expect(chip.getAttribute('title')).toBe('dataset, prompts');
  });

  it('шесть разошедшихся полей — счётчик, а не перечень', () => {
    renderRow(
      runRow(),
      runRow({
        run_id: 'run-base',
        stamp: stamp({ dataset: 'x', scoring: 'x', judge: 'x', ground_truth: 'x', prompts: 'x', judge_stamp: 'x' }),
      }),
    );

    const chip = byComponentId('zala.runs.row.incomparable');
    expect(chip.textContent).toBe('≠ 6 полей');
    expect(chip.getAttribute('title')).toBe('dataset, scoring, judge, ground_truth, prompts, judge_stamp');
  });

  it('чип, тег группы и время не сжимаются, модель и имя — сжимаются с ellipsis', () => {
    renderRow(
      runRow({ group_id: 'g-1' }),
      runRow({ run_id: 'run-base', stamp: stamp({ dataset: 'x', scoring: 'x', judge: 'x' }) }),
    );

    expect(byComponentId('zala.runs.row.incomparable').style.flex).toBe('0 0 auto');
    expect(byComponentId('zala.runs.row.group').style.flex).toBe('0 0 auto');

    const model = screen.getByText('GLM-CLUSTER');
    expect(getComputedStyle(model).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(model).overflow).toBe('hidden');

    const name = screen.getByText('прогон');
    expect(getComputedStyle(name).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(name).overflow).toBe('hidden');
  });
});
