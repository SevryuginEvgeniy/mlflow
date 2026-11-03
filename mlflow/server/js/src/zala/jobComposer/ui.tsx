/**
 * ZALABench — презентационные примитивы планировщика (Ф9, тикет T3).
 *
 * Только раскладка и стили: ни логики, ни сетевых вызовов, ни состояния.
 * Все значения стилей берутся из `tokens` — объекта, который переводит
 * семантические имена в переменные дизайн-системы MLflow (Du Bois dark).
 *
 * Имена цветов темы — из `theme/_generated/ValidSemanticColors.d.ts`:
 * `textWarning`/`textSuccess` там нет, есть `textValidationWarning` /
 * `textValidationSuccess` (GOTCHAS п.199).
 *
 * Метка `componentId` на контейнерах-`div` ставится как `data-component-id`
 * (GOTCHAS п.201); на компонентах дизайн-системы — пропсом `componentId`.
 */
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import {
  Button,
  Checkbox,
  CheckCircleIcon,
  ClockIcon,
  DangerIcon,
  Empty,
  InfoIcon,
  Spinner as DesignSystemSpinner,
  useDesignSystemTheme,
  WarningIcon,
  XCircleIcon,
} from '@databricks/design-system';

/**
 * Карта токенов: семантическое имя → ключ в `theme` дизайн-системы.
 * Значения — только ключи, разрешённые значения даёт `useTokens()`.
 */
export const tokens = {
  color: {
    bg: 'backgroundPrimary',
    surface: 'backgroundSecondary',
    surface2: 'actionDefaultBackgroundHover',
    border: 'border',
    borderStrong: 'borderAccessible',
    text: 'textPrimary',
    muted: 'textSecondary',
    accent: 'actionLinkDefault',
    accentSoft: 'tableBackgroundSelectedDefault',
    primary: 'actionPrimaryBackgroundDefault',
    primaryText: 'actionPrimaryTextDefault',
    ok: 'textValidationSuccess',
    okSoft: 'backgroundSuccess',
    danger: 'textValidationDanger',
    dangerSoft: 'backgroundDanger',
    dangerBorder: 'borderDanger',
    warn: 'textValidationWarning',
    warnSoft: 'backgroundWarning',
  },
  space: {
    xs: 'xs',
    sm: 'sm',
    md: 'md',
    lg: 'lg',
    xl: 'xl',
  },
  radius: 'borderRadiusBase',
  fontSize: {
    caption: 'fontSizeSm',
    label: 'fontSizeSm',
    body: 'fontSizeBase',
    title: 'fontSizeLg',
  },
  fontWeight: {
    regular: 'typographyRegularFontWeight',
    bold: 'typographyBoldFontWeight',
  },
} as const;

/** Размеры иконок из спеки §3 (12–16 px). В теме их нет — держим здесь. */
export const iconSize = {
  sm: 12,
  md: 14,
  lg: 16,
} as const;

export type Tokens = {
  color: Record<keyof typeof tokens.color, string>;
  space: Record<keyof typeof tokens.space, number>;
  radius: number;
  fontSize: Record<keyof typeof tokens.fontSize, number>;
  fontWeight: Record<keyof typeof tokens.fontWeight, number>;
};

/** Разрешает `tokens` в конкретные значения активной темы. */
export const useTokens = (): Tokens => {
  const { theme } = useDesignSystemTheme();
  return useMemo(
    () => ({
      color: {
        bg: theme.colors[tokens.color.bg],
        surface: theme.colors[tokens.color.surface],
        surface2: theme.colors[tokens.color.surface2],
        border: theme.colors[tokens.color.border],
        borderStrong: theme.colors[tokens.color.borderStrong],
        text: theme.colors[tokens.color.text],
        muted: theme.colors[tokens.color.muted],
        accent: theme.colors[tokens.color.accent],
        accentSoft: theme.colors[tokens.color.accentSoft],
        primary: theme.colors[tokens.color.primary],
        primaryText: theme.colors[tokens.color.primaryText],
        ok: theme.colors[tokens.color.ok],
        okSoft: theme.colors[tokens.color.okSoft],
        danger: theme.colors[tokens.color.danger],
        dangerSoft: theme.colors[tokens.color.dangerSoft],
        dangerBorder: theme.colors[tokens.color.dangerBorder],
        warn: theme.colors[tokens.color.warn],
        warnSoft: theme.colors[tokens.color.warnSoft],
      },
      space: {
        xs: theme.spacing[tokens.space.xs],
        sm: theme.spacing[tokens.space.sm],
        md: theme.spacing[tokens.space.md],
        lg: theme.spacing[tokens.space.lg],
        xl: theme.spacing[tokens.space.xl],
      },
      radius: theme.general[tokens.radius],
      fontSize: {
        caption: theme.typography[tokens.fontSize.caption],
        label: theme.typography[tokens.fontSize.label],
        body: theme.typography[tokens.fontSize.body],
        title: theme.typography[tokens.fontSize.title],
      },
      fontWeight: {
        regular: theme.typography[tokens.fontWeight.regular],
        bold: theme.typography[tokens.fontWeight.bold],
      },
    }),
    [theme],
  );
};

/** Волосяная рамка — законное исключение из правила «никаких пикселей» (GOTCHAS п.199). */
const hairline = (color: string): string => `1px solid ${color}`;

const focusRing = (color: string) => ({ outline: `2px solid ${color}`, outlineOffset: 2 });

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

export interface SectionProps {
  componentId?: string;
  title: ReactNode;
  hint?: ReactNode;
  /** Акцент ошибки: красная рамка секции (P-S2). */
  error?: boolean;
  children?: ReactNode;
}

/** Карточка секции: заголовок, необязательная подсказка, слот детей. */
export const Section = ({
  componentId = 'zala.jobs.ui.section',
  title,
  hint,
  error = false,
  children,
}: SectionProps) => {
  const t = useTokens();
  return (
    <section
      data-component-id={componentId}
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: t.space.sm,
        padding: t.space.md,
        background: t.color.surface,
        border: hairline(error ? t.color.dangerBorder : t.color.border),
        borderRadius: t.radius,
      }}
    >
      <div css={{ display: 'flex', flexDirection: 'column', gap: t.space.xs }}>
        <h3
          css={{
            margin: 0,
            fontSize: t.fontSize.title,
            fontWeight: t.fontWeight.bold,
            color: t.color.text,
          }}
        >
          {title}
        </h3>
        {hint ? <p css={{ margin: 0, fontSize: t.fontSize.caption, color: t.color.muted }}>{hint}</p> : null}
      </div>
      {children}
    </section>
  );
};

// ---------------------------------------------------------------------------
// Field
// ---------------------------------------------------------------------------

export interface FieldProps {
  componentId?: string;
  label: ReactNode;
  hint?: ReactNode;
  /** Текст ошибки поля; включает красную рамку вокруг контрола. */
  error?: ReactNode;
  htmlFor?: string;
  children?: ReactNode;
}

/** Подпись + контрол (слот) + необязательная подсказка + необязательный текст ошибки. */
export const Field = ({ componentId = 'zala.jobs.ui.field', label, hint, error, htmlFor, children }: FieldProps) => {
  const t = useTokens();
  return (
    <div
      data-component-id={componentId}
      css={{ display: 'flex', flexDirection: 'column', gap: t.space.xs, flex: '1 1 0', minWidth: 0 }}
    >
      <label
        htmlFor={htmlFor}
        css={{
          fontSize: t.fontSize.label,
          fontWeight: t.fontWeight.bold,
          color: t.color.muted,
        }}
      >
        {label}
      </label>
      <div
        css={{
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          border: hairline(error ? t.color.dangerBorder : 'transparent'),
          borderRadius: t.radius,
        }}
      >
        {children}
      </div>
      {hint && !error ? <span css={{ fontSize: t.fontSize.caption, color: t.color.muted }}>{hint}</span> : null}
      {error ? <span css={{ fontSize: t.fontSize.caption, color: t.color.danger }}>{error}</span> : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// CheckboxRow
// ---------------------------------------------------------------------------

export interface CheckboxRowProps {
  componentId?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  /** Счётчик справа (сэмплы, задачи). */
  count?: ReactNode;
  disabled?: boolean;
  ariaLabel?: string;
}

/** Строка списка: чекбокс, подпись, счётчик справа, акцентная заливка при выборе. */
export const CheckboxRow = ({
  componentId = 'zala.jobs.ui.checkbox_row',
  checked,
  onChange,
  label,
  count,
  disabled = false,
  ariaLabel,
}: CheckboxRowProps) => {
  const t = useTokens();
  return (
    <label
      data-component-id={componentId}
      css={{
        display: 'flex',
        alignItems: 'center',
        gap: t.space.sm,
        padding: `${t.space.xs}px ${t.space.sm}px`,
        background: checked ? t.color.accentSoft : 'transparent',
        border: hairline(checked ? t.color.accent : 'transparent'),
        borderRadius: t.radius,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        '&:focus-within': focusRing(t.color.accent),
      }}
    >
      <Checkbox
        componentId={componentId}
        isChecked={checked}
        isDisabled={disabled}
        onChange={onChange}
        aria-label={ariaLabel}
      />
      <span
        css={{
          flex: 1,
          minWidth: 0,
          fontSize: t.fontSize.body,
          color: checked ? t.color.text : t.color.muted,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </span>
      {count !== undefined && count !== null ? (
        <span css={{ fontSize: t.fontSize.caption, color: t.color.muted, flexShrink: 0 }}>{count}</span>
      ) : null}
    </label>
  );
};

// ---------------------------------------------------------------------------
// GroupTabs
// ---------------------------------------------------------------------------

export interface GroupTab {
  id: string;
  label: ReactNode;
  count?: ReactNode;
}

export interface GroupTabsProps {
  componentId?: string;
  tabs: GroupTab[];
  active: string;
  onChange: (id: string) => void;
}

/** Вкладки групп: активная — акцентная заливка, акцентный текст и акцентная рамка. */
export const GroupTabs = ({ componentId = 'zala.jobs.ui.group_tabs', tabs, active, onChange }: GroupTabsProps) => {
  const t = useTokens();
  return (
    <div data-component-id={componentId} role="tablist" css={{ display: 'flex', gap: t.space.xs, flexWrap: 'wrap' }}>
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-component-id={`${componentId}.${tab.id}`}
            onClick={() => onChange(tab.id)}
            css={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: t.space.xs,
              padding: `${t.space.xs}px ${t.space.sm}px`,
              font: 'inherit',
              fontSize: t.fontSize.label,
              fontWeight: isActive ? t.fontWeight.bold : t.fontWeight.regular,
              color: isActive ? t.color.accent : t.color.muted,
              background: isActive ? t.color.accentSoft : 'transparent',
              border: hairline(isActive ? t.color.accent : t.color.border),
              borderRadius: t.radius,
              cursor: 'pointer',
              '&:hover': { color: t.color.text },
              '&:focus-visible': focusRing(t.color.accent),
            }}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count !== null ? (
              <span css={{ color: t.color.muted, fontWeight: t.fontWeight.regular }}>{tab.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

export type BannerVariant = 'info' | 'danger' | 'warn' | 'success';

export interface BannerProps {
  componentId?: string;
  variant: BannerVariant;
  /** Необязательное действие справа (кнопка «Повторить», «Ввести токен»). */
  action?: ReactNode;
  children?: ReactNode;
}

/** Плашка состояния: иконка + текст + необязательное действие. */
export const Banner = ({ componentId = 'zala.jobs.ui.banner', variant, action, children }: BannerProps) => {
  const t = useTokens();
  const palette: Record<BannerVariant, { icon: ReactNode; fg: string; bg: string; border: string }> = {
    info: {
      icon: <InfoIcon size={iconSize.md} style={{ color: t.color.accent }} />,
      fg: t.color.text,
      bg: t.color.accentSoft,
      border: t.color.accent,
    },
    danger: {
      icon: <DangerIcon size={iconSize.md} style={{ color: t.color.danger }} />,
      fg: t.color.text,
      bg: t.color.dangerSoft,
      border: t.color.dangerBorder,
    },
    warn: {
      icon: <WarningIcon size={iconSize.md} style={{ color: t.color.warn }} />,
      fg: t.color.text,
      bg: t.color.warnSoft,
      border: t.color.warn,
    },
    success: {
      icon: <CheckCircleIcon size={iconSize.md} style={{ color: t.color.ok }} />,
      fg: t.color.text,
      bg: t.color.okSoft,
      border: t.color.ok,
    },
  };
  const { icon, fg, bg, border } = palette[variant];
  return (
    <div
      data-component-id={componentId}
      role={variant === 'danger' ? 'alert' : 'status'}
      css={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: t.space.sm,
        padding: t.space.sm,
        background: bg,
        border: hairline(border),
        borderRadius: t.radius,
        fontSize: t.fontSize.caption,
        color: fg,
      }}
    >
      <span css={{ display: 'inline-flex', flexShrink: 0, paddingTop: 1 }}>{icon}</span>
      <div css={{ flex: 1, minWidth: 0 }}>{children}</div>
      {action ? <div css={{ flexShrink: 0 }}>{action}</div> : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// StatusBadge
// ---------------------------------------------------------------------------

export type JobStatus = 'done' | 'failed' | 'running' | 'pending' | 'cancelled' | 'partial' | 'retrying';

export interface StatusBadgeProps {
  componentId?: string;
  status: JobStatus;
  /** Переопределение текста; по умолчанию — русская подпись статуса. */
  label?: ReactNode;
}

const STATUS_LABELS: Record<JobStatus, string> = {
  done: 'готово',
  failed: 'ошибка',
  running: 'идёт',
  pending: 'в очереди',
  cancelled: 'отменена',
  partial: 'частично',
  retrying: 'повтор',
};

/** Бейдж статуса задачи: точка + подпись на фоне состояния. */
export const StatusBadge = ({ componentId = 'zala.jobs.ui.status_badge', status, label }: StatusBadgeProps) => {
  const t = useTokens();
  const palette: Record<JobStatus, { fg: string; bg: string; icon: ReactNode }> = {
    done: { fg: t.color.ok, bg: t.color.okSoft, icon: <CheckCircleIcon size={iconSize.sm} /> },
    failed: { fg: t.color.danger, bg: t.color.dangerSoft, icon: <XCircleIcon size={iconSize.sm} /> },
    running: { fg: t.color.accent, bg: t.color.accentSoft, icon: <DesignSystemSpinner size="small" /> },
    pending: { fg: t.color.muted, bg: t.color.surface2, icon: <ClockIcon size={iconSize.sm} /> },
    cancelled: { fg: t.color.muted, bg: t.color.surface2, icon: <XCircleIcon size={iconSize.sm} /> },
    partial: { fg: t.color.warn, bg: t.color.warnSoft, icon: <WarningIcon size={iconSize.sm} /> },
    retrying: { fg: t.color.warn, bg: t.color.warnSoft, icon: <ClockIcon size={iconSize.sm} /> },
  };
  const { fg, bg, icon } = palette[status];
  return (
    <span
      data-component-id={componentId}
      css={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: t.space.xs,
        padding: `0 ${t.space.xs}px`,
        fontSize: t.fontSize.caption,
        color: fg,
        background: bg,
        border: hairline(bg),
        borderRadius: t.radius,
        whiteSpace: 'nowrap',
      }}
    >
      <span css={{ display: 'inline-flex', flexShrink: 0 }}>{icon}</span>
      <span>{label ?? STATUS_LABELS[status]}</span>
    </span>
  );
};

// ---------------------------------------------------------------------------
// Spinner
// ---------------------------------------------------------------------------

export interface SpinnerProps {
  componentId?: string;
  label?: ReactNode;
  size?: 'small' | 'default' | 'large';
}

/** Индикатор загрузки с необязательной подписью. */
export const Spinner = ({ componentId = 'zala.jobs.ui.spinner', label, size = 'default' }: SpinnerProps) => {
  const t = useTokens();
  return (
    <div
      data-component-id={componentId}
      css={{ display: 'inline-flex', alignItems: 'center', gap: t.space.sm, color: t.color.muted }}
    >
      <DesignSystemSpinner size={size} />
      {label ? <span css={{ fontSize: t.fontSize.caption }}>{label}</span> : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

export interface EmptyStateProps {
  componentId?: string;
  icon?: ReactNode;
  title?: ReactNode;
  description: ReactNode;
  /** Необязательная кнопка действия («Сбросить поиск»). */
  action?: ReactNode;
}

/** Пустое состояние: иконка, заголовок, подпись, необязательная кнопка. */
export const EmptyState = ({
  componentId = 'zala.jobs.ui.empty_state',
  icon,
  title,
  description,
  action,
}: EmptyStateProps) => {
  const t = useTokens();
  return (
    <div
      data-component-id={componentId}
      css={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        minHeight: 160,
        padding: t.space.lg,
        '& > div': {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: t.space.xs,
        },
      }}
    >
      <Empty
        image={icon ? <>{icon}</> : <InfoIcon size={iconSize.lg} style={{ color: t.color.muted }} />}
        title={title}
        description={<span css={{ color: t.color.muted, fontSize: t.fontSize.caption }}>{description}</span>}
        button={action}
      />
    </div>
  );
};

// ---------------------------------------------------------------------------
// Мелочи, которые нужны следующим тикетам
// ---------------------------------------------------------------------------

export interface InlineProps {
  componentId?: string;
  gap?: keyof typeof tokens.space;
  children?: ReactNode;
}

/** Горизонтальный ряд с шагом из токенов. */
export const Inline = ({ componentId = 'zala.jobs.ui.inline', gap = 'sm', children }: InlineProps) => {
  const t = useTokens();
  return (
    <div
      data-component-id={componentId}
      css={{ display: 'flex', alignItems: 'center', gap: t.space[gap], flexWrap: 'wrap', minWidth: 0 }}
    >
      {children}
    </div>
  );
};

export interface StackProps {
  componentId?: string;
  gap?: keyof typeof tokens.space;
  children?: ReactNode;
}

/** Вертикальный столбец с шагом из токенов. */
export const Stack = ({ componentId = 'zala.jobs.ui.stack', gap = 'sm', children }: StackProps) => {
  const t = useTokens();
  return (
    <div
      data-component-id={componentId}
      css={{ display: 'flex', flexDirection: 'column', gap: t.space[gap], minWidth: 0 }}
    >
      {children}
    </div>
  );
};

export interface TextProps {
  componentId?: string;
  tone?: 'text' | 'muted' | 'accent' | 'danger' | 'ok' | 'warn';
  size?: keyof typeof tokens.fontSize;
  bold?: boolean;
  children?: ReactNode;
}

/** Строка текста в одной из ролей токенов. */
export const Text = ({
  componentId = 'zala.jobs.ui.text',
  tone = 'text',
  size = 'body',
  bold = false,
  children,
}: TextProps) => {
  const t = useTokens();
  return (
    <span
      data-component-id={componentId}
      css={{
        fontSize: t.fontSize[size],
        color: t.color[tone],
        fontWeight: bold ? t.fontWeight.bold : t.fontWeight.regular,
      }}
    >
      {children}
    </span>
  );
};

export interface ActionButtonProps {
  componentId?: string;
  onClick?: () => void;
  disabled?: boolean;
  type?: 'primary' | 'tertiary' | 'link';
  danger?: boolean;
  children?: ReactNode;
}

/** Кнопка действия на компоненте дизайн-системы. */
export const ActionButton = ({
  componentId = 'zala.jobs.ui.action_button',
  onClick,
  disabled = false,
  type = 'tertiary',
  danger = false,
  children,
}: ActionButtonProps) => (
  <Button componentId={componentId} type={type} danger={danger} disabled={disabled} onClick={onClick}>
    {children}
  </Button>
);
