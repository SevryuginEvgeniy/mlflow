/**
 * Смоук примитивов планировщика (Ф9, тикет T3).
 *
 * Каждый примитив из `ui.tsx` рендерится в дизайн-системе и проверяется на:
 * попадание `componentId` в `data-component-id`, наличие обязательных слотов
 * и вызов колбэков. Стили не сверяются — только структура.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithIntl } from '@mlflow/mlflow/src/common/utils/TestUtils.react18';
import { DesignSystemProvider } from '@databricks/design-system';

import {
  ActionButton,
  Banner,
  CheckboxRow,
  EmptyState,
  Field,
  GroupTabs,
  Inline,
  Section,
  Spinner,
  Stack,
  StatusBadge,
  Text,
  iconSize,
  tokens,
  useTokens,
} from './ui';

const render = (ui: React.ReactElement) => renderWithIntl(<DesignSystemProvider>{ui}</DesignSystemProvider>);

const byComponentId = (componentId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-component-id="${componentId}"]`);
  expect(node).not.toBeNull();
  return node as HTMLElement;
};

describe('ui tokens', () => {
  it('переводит семантические имена в ключи темы дизайн-системы', () => {
    expect(tokens.color.bg).toBe('backgroundPrimary');
    expect(tokens.color.surface).toBe('backgroundSecondary');
    expect(tokens.color.surface2).toBe('actionDefaultBackgroundHover');
    expect(tokens.color.border).toBe('border');
    expect(tokens.color.borderStrong).toBe('borderAccessible');
    expect(tokens.color.text).toBe('textPrimary');
    expect(tokens.color.muted).toBe('textSecondary');
    expect(tokens.color.accent).toBe('actionLinkDefault');
    expect(tokens.color.accentSoft).toBe('tableBackgroundSelectedDefault');
    expect(tokens.color.primary).toBe('actionPrimaryBackgroundDefault');
    expect(tokens.color.primaryText).toBe('actionPrimaryTextDefault');
    expect(tokens.color.ok).toBe('textValidationSuccess');
    expect(tokens.color.danger).toBe('textValidationDanger');
    expect(tokens.color.dangerSoft).toBe('backgroundDanger');
    expect(tokens.color.warn).toBe('textValidationWarning');
    expect(tokens.color.warnSoft).toBe('backgroundWarning');
  });

  it('не содержит хардкод-цветов: все значения — ключи темы', () => {
    for (const value of Object.values(tokens.color)) {
      expect(value).not.toMatch(/^#|^rgba?\(/);
    }
  });

  it('useTokens отдаёт разрешённые значения темы', () => {
    const Probe = () => {
      const t = useTokens();
      return (
        <div data-component-id="probe">
          <span data-testid="color">{t.color.surface}</span>
          <span data-testid="space">{String(t.space.md)}</span>
          <span data-testid="radius">{String(t.radius)}</span>
          <span data-testid="font">{String(t.fontSize.body)}</span>
        </div>
      );
    };
    render(<Probe />);
    expect(screen.getByTestId('color').textContent).toMatch(/^#|^rgba?\(/);
    expect(Number(screen.getByTestId('space').textContent)).toBeGreaterThan(0);
    expect(Number(screen.getByTestId('radius').textContent)).toBeGreaterThan(0);
    expect(Number(screen.getByTestId('font').textContent)).toBeGreaterThan(0);
  });

  it('держит размеры иконок из спеки', () => {
    expect(iconSize.sm).toBe(12);
    expect(iconSize.md).toBe(14);
    expect(iconSize.lg).toBe(16);
  });
});

describe('Section', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('рендерит заголовок, подсказку и детей', () => {
    render(
      <Section componentId="zala.jobs.ui.section" title="Датасет" hint="Подсказка">
        <span>контрол</span>
      </Section>,
    );
    expect(byComponentId('zala.jobs.ui.section').tagName).toBe('SECTION');
    expect(screen.getByText('Датасет')).toBeTruthy();
    expect(screen.getByText('Подсказка')).toBeTruthy();
    expect(screen.getByText('контрол')).toBeTruthy();
  });

  it('без подсказки обходится заголовком', () => {
    render(<Section title="Модель" />);
    expect(screen.getByText('Модель')).toBeTruthy();
  });

  it('помечает ошибку секции', () => {
    render(<Section componentId="zala.jobs.ui.section.err" title="Датасет" error />);
    expect(byComponentId('zala.jobs.ui.section.err')).not.toBeNull();
  });
});

describe('Field', () => {
  it('рендерит подпись, контрол, подсказку и ошибку', () => {
    render(
      <Field componentId="zala.jobs.ui.field" label="Seed" hint="Целое число" error="ожидалось целое">
        <input aria-label="seed" />
      </Field>,
    );
    expect(byComponentId('zala.jobs.ui.field')).not.toBeNull();
    expect(screen.getByText('Seed')).toBeTruthy();
    expect(screen.getByText('ожидалось целое')).toBeTruthy();
    expect(screen.getByLabelText('seed')).toBeTruthy();
  });

  it('прячет подсказку, когда есть ошибка', () => {
    render(
      <Field label="Seed" hint="Целое число" error="ожидалось целое">
        <input aria-label="seed" />
      </Field>,
    );
    expect(screen.queryByText('Целое число')).toBeNull();
  });

  it('без ошибки и подсказки рендерит только подпись и контрол', () => {
    render(
      <Field label="Модель">
        <input aria-label="model" />
      </Field>,
    );
    expect(screen.getByLabelText('model')).toBeTruthy();
  });
});

describe('CheckboxRow', () => {
  it('рендерит подпись и счётчик, отдаёт переключение', async () => {
    const onChange = jest.fn();
    render(
      <CheckboxRow
        componentId="zala.jobs.ui.row"
        checked={false}
        onChange={onChange}
        label="hle"
        count="10 сэмплов"
        ariaLabel="hle"
      />,
    );
    expect(byComponentId('zala.jobs.ui.row')).not.toBeNull();
    expect(screen.getByText('hle')).toBeTruthy();
    expect(screen.getByText('10 сэмплов')).toBeTruthy();
    await userEvent.click(screen.getByLabelText('hle'));
    expect(onChange).toHaveBeenCalledWith(true, expect.anything());
  });

  it('рендерит выбранное состояние', () => {
    render(<CheckboxRow checked onChange={jest.fn()} label="hle" ariaLabel="hle" />);
    expect((screen.getByLabelText('hle') as HTMLInputElement).checked).toBe(true);
  });

  it('уважает disabled', () => {
    render(<CheckboxRow checked={false} disabled onChange={jest.fn()} label="hle" ariaLabel="hle" />);
    expect((screen.getByLabelText('hle') as HTMLInputElement).disabled).toBe(true);
  });
});

describe('GroupTabs', () => {
  const tabs = [
    { id: 'external', label: 'Внешние', count: 2 },
    { id: 'local', label: 'Локальные', count: 1 },
    { id: 'service', label: 'Служебные', count: 0 },
  ];

  it('рендерит вкладки и помечает активную', () => {
    render(<GroupTabs componentId="zala.jobs.ui.tabs" tabs={tabs} active="local" onChange={jest.fn()} />);
    expect(byComponentId('zala.jobs.ui.tabs')).not.toBeNull();
    expect(byComponentId('zala.jobs.ui.tabs.local').getAttribute('aria-selected')).toBe('true');
    expect(byComponentId('zala.jobs.ui.tabs.external').getAttribute('aria-selected')).toBe('false');
  });

  it('отдаёт переключение группы', async () => {
    const onChange = jest.fn();
    render(<GroupTabs tabs={tabs} active="external" onChange={onChange} />);
    await userEvent.click(screen.getByText('Локальные'));
    expect(onChange).toHaveBeenCalledWith('local');
  });
});

describe('Banner', () => {
  it.each(['info', 'danger', 'warn', 'success'] as const)('рендерит вариант %s', (variant) => {
    render(<Banner variant={variant}>текст</Banner>);
    expect(byComponentId('zala.jobs.ui.banner')).not.toBeNull();
    expect(screen.getByText('текст')).toBeTruthy();
  });

  it('ошибка получает role=alert, остальные — role=status', () => {
    render(
      <>
        <Banner componentId="zala.jobs.ui.banner.danger" variant="danger">
          сбой
        </Banner>
        <Banner componentId="zala.jobs.ui.banner.info" variant="info">
          инфо
        </Banner>
      </>,
    );
    expect(byComponentId('zala.jobs.ui.banner.danger').getAttribute('role')).toBe('alert');
    expect(byComponentId('zala.jobs.ui.banner.info').getAttribute('role')).toBe('status');
  });

  it('рендерит действие', async () => {
    const onClick = jest.fn();
    render(
      <Banner variant="danger" action={<ActionButton onClick={onClick}>Повторить</ActionButton>}>
        сбой
      </Banner>,
    );
    await userEvent.click(screen.getByText('Повторить'));
    expect(onClick).toHaveBeenCalled();
  });
});

describe('StatusBadge', () => {
  it.each(['done', 'failed', 'running', 'pending', 'cancelled', 'partial', 'retrying'] as const)(
    'рендерит статус %s',
    (status) => {
      render(<StatusBadge status={status} />);
      expect(byComponentId('zala.jobs.ui.status_badge')).not.toBeNull();
    },
  );

  it('подменяет подпись', () => {
    render(<StatusBadge status="pending" label="ждёт воркера" />);
    expect(screen.getByText('ждёт воркера')).toBeTruthy();
  });
});

describe('Spinner', () => {
  it('рендерит подпись', () => {
    render(<Spinner componentId="zala.jobs.ui.spinner" label="Обновляем…" />);
    expect(byComponentId('zala.jobs.ui.spinner')).not.toBeNull();
    expect(screen.getByText('Обновляем…')).toBeTruthy();
  });

  it('рендерится без подписи', () => {
    render(<Spinner />);
    expect(document.querySelector('[data-component-id="zala.jobs.ui.spinner"]')).not.toBeNull();
  });
});

describe('EmptyState', () => {
  it('рендерит заголовок, подпись и действие', async () => {
    const onClick = jest.fn();
    render(
      <EmptyState
        componentId="zala.jobs.ui.empty"
        title="Ничего не найдено"
        description="Попробуйте другой запрос"
        action={<ActionButton onClick={onClick}>Сбросить поиск</ActionButton>}
      />,
    );
    expect(byComponentId('zala.jobs.ui.empty')).not.toBeNull();
    expect(screen.getByText('Ничего не найдено')).toBeTruthy();
    expect(screen.getByText('Попробуйте другой запрос')).toBeTruthy();
    await userEvent.click(screen.getByText('Сбросить поиск'));
    expect(onClick).toHaveBeenCalled();
  });

  it('рендерится без действия', () => {
    render(<EmptyState description="Пусто" />);
    expect(screen.getByText('Пусто')).toBeTruthy();
  });
});

describe('раскладочные мелочи', () => {
  it('Inline и Stack держат детей', () => {
    render(
      <Stack componentId="zala.jobs.ui.stack">
        <Inline componentId="zala.jobs.ui.inline">
          <Text componentId="zala.jobs.ui.text" tone="muted" size="caption">
            текст
          </Text>
        </Inline>
      </Stack>,
    );
    expect(byComponentId('zala.jobs.ui.stack')).not.toBeNull();
    expect(byComponentId('zala.jobs.ui.inline')).not.toBeNull();
    expect(byComponentId('zala.jobs.ui.text').textContent).toBe('текст');
  });

  it('ActionButton отдаёт клик и disabled', async () => {
    const onClick = jest.fn();
    render(
      <>
        <ActionButton componentId="zala.jobs.ui.btn" onClick={onClick}>
          Действие
        </ActionButton>
        <ActionButton componentId="zala.jobs.ui.btn.off" disabled>
          Выключена
        </ActionButton>
      </>,
    );
    await userEvent.click(screen.getByText('Действие'));
    expect(onClick).toHaveBeenCalled();
    expect((screen.getByText('Выключена').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });
});
