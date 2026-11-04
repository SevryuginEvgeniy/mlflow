/**
 * T3 — состояния пояса списка (§3.10: E1, E2, E3, E8, E11, E23).
 *
 * Каждое состояние проверяется на текст и действие, а не на «отрендерилось».
 * E8 — секция без метрик не рисуется; E23 — граница узкой раскладки и
 * выдвижная панель инспектора.
 */

import { jest, describe, it, expect } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import type { RunsFacets, RunsFilters } from '../runsApi';
import { ANY_VALUE, DEFAULT_FILTERS } from '../runsApi';
import {
  NarrowInspectorOverlay,
  RunsEmptyState,
  RunsLoadingState,
  RunsNoMatchState,
  RunsUnavailableState,
  Section,
  formatLastLoaded,
  isNarrowWidth,
  noMatchHint,
} from '../states';

const render = (node: JSX.Element) => renderWithIntl(<DesignSystemProvider>{node}</DesignSystemProvider>);

const FACETS: RunsFacets = {
  datasets: [
    { name: 'hle', count: 13, comparable_count: 4 },
    { name: 'math_notools', count: 13, comparable_count: 6 },
  ],
  models: [
    { name: 'GLM-CLUSTER', count: 20, comparable_count: 8 },
    { name: 'DS-CLUSTER', count: 6, comparable_count: 2 },
  ],
  statuses: [{ name: 'FINISHED', count: 26, comparable_count: 10 }],
};

describe('E1: прогонов нет', () => {
  it('показывает текст и ведёт в планировщик', async () => {
    const onOpenPlanner = jest.fn();
    render(<RunsEmptyState onOpenPlanner={onOpenPlanner} />);

    expect(screen.getByText('Прогонов пока нет')).toBeTruthy();
    await userEvent.click(screen.getByText('Открыть планировщик'));
    expect(onOpenPlanner).toHaveBeenCalledTimes(1);
  });
});

describe('E2: ничего не найдено', () => {
  it('показывает сброс фильтров и вызывает его', async () => {
    const onReset = jest.fn();
    render(<RunsNoMatchState hint={null} onReset={onReset} />);

    expect(screen.getByText('Ничего не найдено')).toBeTruthy();
    await userEvent.click(screen.getByText('Сбросить фильтры'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('подсказывает ближайшее совпадение по фасету другого измерения', () => {
    const filters: RunsFilters = { ...DEFAULT_FILTERS, model: 'GLM-CLUSTER' };
    expect(noMatchHint(filters, FACETS)).toBe('Ближайшее совпадение: модель «DS-CLUSTER» — 6 прогонов');
  });

  it('без активных измерений подсказки нет', () => {
    expect(noMatchHint(DEFAULT_FILTERS, FACETS)).toBeNull();
  });

  it('подсказка не повторяет текущее значение измерения', () => {
    const filters: RunsFilters = { ...DEFAULT_FILTERS, dataset: ANY_VALUE, model: ANY_VALUE };
    expect(noMatchHint(filters, FACETS)).toBeNull();
  });
});

describe('E3: MLflow недоступен', () => {
  it('показывает причину, время последней загрузки и повтор', async () => {
    const onRetry = jest.fn();
    const lastLoadedAt = new Date('2026-11-04T09:00:00');
    render(<RunsUnavailableState message="MLflow недоступен: timeout" lastLoadedAt={lastLoadedAt} onRetry={onRetry} />);

    expect(screen.getByText('MLflow недоступен')).toBeTruthy();
    expect(screen.getByText(/последняя удачная загрузка:/)).toBeTruthy();
    await userEvent.click(screen.getByText('Повторить'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('без удачной загрузки показывает прочерк', () => {
    expect(formatLastLoaded(null)).toBe('—');
    expect(formatLastLoaded(new Date('2026-11-04T09:05:07'))).toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});

describe('E8: секция без метрик не рисуется', () => {
  it('count=0 — пусто, без заголовка', () => {
    const { container } = render(
      <Section title="Судья" count={0}>
        <div>judge_score</div>
      </Section>,
    );
    expect(container.textContent).toBe('');
  });

  it('count>0 — заголовок и содержимое на месте', () => {
    render(
      <Section title="Судья" count={1}>
        <div>judge_score</div>
      </Section>,
    );
    expect(screen.getByText('Судья')).toBeTruthy();
    expect(screen.getByText('judge_score')).toBeTruthy();
  });
});

describe('E11: загрузка', () => {
  it('рисует скелетон строк и кнопку отмены', async () => {
    const onCancel = jest.fn();
    const { container } = render(<RunsLoadingState rows={3} onCancel={onCancel} />);

    expect(container.querySelectorAll('[data-component-id="zala.runs.skeleton.row"]')).toHaveLength(3);
    await userEvent.click(screen.getByText('Отменить загрузку'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('E23: узкая ширина', () => {
  it('граница 1280 px: 1279 — узко, 1280 — нет', () => {
    expect(isNarrowWidth(1279)).toBe(true);
    expect(isNarrowWidth(1280)).toBe(false);
    expect(isNarrowWidth(1600)).toBe(false);
  });

  it('закрытая панель не рисуется, открытая — с кнопкой закрытия', async () => {
    const onClose = jest.fn();
    const { container, rerender } = render(
      <NarrowInspectorOverlay open={false} onClose={onClose}>
        <div>детали прогона</div>
      </NarrowInspectorOverlay>,
    );
    expect(container.textContent).toBe('');

    rerender(
      <DesignSystemProvider>
        <NarrowInspectorOverlay open onClose={onClose}>
          <div>детали прогона</div>
        </NarrowInspectorOverlay>
      </DesignSystemProvider>,
    );
    expect(screen.getByText('Детали')).toBeTruthy();
    expect(screen.getByText('детали прогона')).toBeTruthy();
    await userEvent.click(screen.getByText('Закрыть'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
