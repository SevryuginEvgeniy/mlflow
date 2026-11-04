/**
 * ZALABench — состояния пояса списка (§3.10, E1–E3, E8, E11, E23).
 *
 * Каждое состояние — текст и действие, а не пустой экран. E8 (секция без
 * метрик не рисуется) и E23 (узкая ширина — инспектор выдвижной) живут
 * здесь же: это не данные, а правила раскладки.
 */

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Button, Empty, Typography, useDesignSystemTheme } from '@databricks/design-system';

import type { FacetItem, RunsFacets, RunsFilters } from './runsApi';
import { ANY_VALUE } from './runsApi';

/** Порог узкой раскладки: ниже 1280 px инспектор уезжает в выдвижную панель. */
export const NARROW_BREAKPOINT = 1280;

/** Узкая ли ширина (§3.4: `< 1280px`). */
export const isNarrowWidth = (width: number, breakpoint: number = NARROW_BREAKPOINT): boolean => width < breakpoint;

/** Подпись измерения фасета для подсказки E2. */
const FACET_LABELS: Record<'dataset' | 'model' | 'status', string> = {
  dataset: 'датасет',
  model: 'модель',
  status: 'статус',
};

/**
 * Подсказка ближайшего совпадения для E2 (§3.10).
 *
 * Фасеты считаются без собственного измерения (§3.2), поэтому в них видно,
 * что осталось бы, если снять текущий фильтр. Берём первое измерение,
 * где есть другой непустой вариант.
 */
export const noMatchHint = (filters: RunsFilters, facets: RunsFacets | null): string | null => {
  if (!facets) {
    return null;
  }
  const dimensions: Array<{ key: 'dataset' | 'model' | 'status'; current: string; items: FacetItem[] }> = [
    { key: 'dataset', current: filters.dataset, items: facets.datasets },
    { key: 'model', current: filters.model, items: facets.models },
    { key: 'status', current: filters.status, items: facets.statuses },
  ];
  for (const dimension of dimensions) {
    if (dimension.current === ANY_VALUE) {
      continue;
    }
    const other = dimension.items.find((item) => item.name !== dimension.current && item.count > 0);
    if (other) {
      return `Ближайшее совпадение: ${FACET_LABELS[dimension.key]} «${other.name}» — ${other.count} прогонов`;
    }
  }
  return null;
};

/** Время последней удачной загрузки для E3 (`—`, если ещё не было). */
export const formatLastLoaded = (value: Date | null): string => {
  if (!value) {
    return '—';
  }
  return value.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

/** Центрированное пустое состояние по правилу форка (CLAUDE.md). */
const CenteredEmpty = ({
  title,
  description,
  action,
}: {
  title: string;
  description: ReactNode;
  action: ReactNode;
}) => (
  <div
    css={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100%',
      minHeight: 320,
      width: '100%',
      '& > div': {
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
      },
    }}
  >
    <Empty title={title} description={description} button={action} />
  </div>
);

/** E1: прогонов нет вовсе. */
export const RunsEmptyState = ({ onOpenPlanner }: { onOpenPlanner: () => void }) => (
  <CenteredEmpty
    title="Прогонов пока нет"
    description="Запустите бенчмарк — прогоны появятся здесь после публикации в MLflow."
    action={
      <Button componentId="zala.runs.empty.open_planner" type="primary" onClick={onOpenPlanner}>
        Открыть планировщик
      </Button>
    }
  />
);

/** E2: фильтр без совпадений — сброс и подсказка ближайшего совпадения. */
export const RunsNoMatchState = ({ hint, onReset }: { hint: string | null; onReset: () => void }) => (
  <CenteredEmpty
    title="Ничего не найдено"
    description={hint ?? 'Измените условия или сбросьте фильтры — в выборке нет ни одного прогона.'}
    action={
      <Button componentId="zala.runs.no_match.reset" onClick={onReset}>
        Сбросить фильтры
      </Button>
    }
  />
);

/** E3: MLflow недоступен — повтор и время последней удачной загрузки. */
export const RunsUnavailableState = ({
  message,
  lastLoadedAt,
  onRetry,
}: {
  message: string;
  lastLoadedAt: Date | null;
  onRetry: () => void;
}) => (
  <div css={{ padding: 16 }} data-component-id="zala.runs.unavailable">
    <Alert
      componentId="zala.runs.unavailable.alert"
      type="error"
      message="MLflow недоступен"
      description={`${message} · последняя удачная загрузка: ${formatLastLoaded(lastLoadedAt)}`}
      actions={[{ componentId: 'zala.runs.unavailable.retry', children: 'Повторить', onClick: onRetry }]}
    />
  </div>
);

/** E11: загрузка — скелетон строк и отмена. */
export const RunsLoadingState = ({ rows = 8, onCancel }: { rows?: number; onCancel?: () => void }) => {
  const { theme } = useDesignSystemTheme();
  return (
    <div aria-busy="true" data-component-id="zala.runs.loading" css={{ padding: theme.spacing.sm }}>
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          data-component-id="zala.runs.skeleton.row"
          css={{
            height: 44,
            marginBottom: theme.spacing.xs,
            borderRadius: 4,
            backgroundColor: theme.colors.backgroundSecondary,
            border: `1px solid ${theme.colors.border}`,
          }}
        />
      ))}
      <div css={{ display: 'flex', justifyContent: 'center', marginTop: theme.spacing.sm }}>
        <Typography.Text color="secondary">Загрузка прогонов…</Typography.Text>
        {onCancel && (
          <Button
            componentId="zala.runs.loading.cancel"
            size="small"
            css={{ marginLeft: theme.spacing.sm }}
            onClick={onCancel}
          >
            Отменить загрузку
          </Button>
        )}
      </div>
    </div>
  );
};

/**
 * E8: секция без единой метрики не рисуется вовсе.
 *
 * Обёртка для кластеров списка и будущих секций инспектора: `count <= 0`
 * возвращает `null`, а не пустой блок с заголовком.
 */
export const Section = ({ title, count, children }: { title: string; count: number; children: ReactNode }) => {
  const { theme } = useDesignSystemTheme();
  if (count <= 0) {
    return null;
  }
  return (
    <section data-component-id="zala.runs.section" css={{ marginBottom: theme.spacing.md }}>
      <Typography.Title level={5} css={{ marginBottom: theme.spacing.xs }}>
        {title}
      </Typography.Title>
      {children}
    </section>
  );
};

/**
 * E23: узкая раскладка (§3.4).
 *
 * `matchMedia` — основной путь; `innerWidth` и `resize` — запасной для
 * окружений без `matchMedia` (jsdom).
 */
export const useNarrowLayout = (breakpoint: number = NARROW_BREAKPOINT): boolean => {
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window === 'undefined' ? false : isNarrowWidth(window.innerWidth, breakpoint),
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia(`(max-width: ${breakpoint - 1}px)`) : null;
    const update = () => setNarrow(media ? media.matches : isNarrowWidth(window.innerWidth, breakpoint));
    update();
    if (media) {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [breakpoint]);

  return narrow;
};

/** E23: выдвижная панель инспектора поверх списка при узкой ширине. */
export const NarrowInspectorOverlay = ({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) => {
  const { theme } = useDesignSystemTheme();
  if (!open) {
    return null;
  }
  return (
    <div
      data-component-id="zala.runs.narrow.overlay"
      css={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        justifyContent: 'flex-end',
        backgroundColor: theme.colors.overlayOverlay,
      }}
      onClick={onClose}
    >
      <div
        css={{
          width: 'min(480px, 100vw)',
          height: '100vh',
          overflowY: 'auto',
          backgroundColor: theme.colors.backgroundPrimary,
          borderLeft: `1px solid ${theme.colors.border}`,
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          css={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: theme.spacing.sm,
            borderBottom: `1px solid ${theme.colors.border}`,
          }}
        >
          <Typography.Title level={5} css={{ marginBottom: 0 }}>
            Детали
          </Typography.Title>
          <Button componentId="zala.runs.narrow.close" size="small" onClick={onClose}>
            Закрыть
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
};
