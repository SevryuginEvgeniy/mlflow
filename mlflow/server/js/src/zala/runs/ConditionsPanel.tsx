/**
 * ZALABench — панель различий условий сравнения (§3.7–§3.8, E5, T5).
 *
 * Показывает чипы разошедшихся полей штампа N-X (`dataset`, `scoring`,
 * `judge`, `ground_truth`, `prompts`) и два действия: «Выровнять условия»
 * (ведёт в планировщик с предзаполненным датасетом) и «Сравнить только
 * общее» (оставляет в таблице метрики, сравнимые при разных условиях).
 *
 * Числа при расхождении штампа не скрываются — они помечаются справочными:
 * пользователь должен видеть, что именно разошлось (E5).
 */

import { Button, Tag, Typography, useDesignSystemTheme } from '@databricks/design-system';

import type { ConditionsDiff } from './compare';

export interface ConditionsPanelProps {
  diff: ConditionsDiff;
  /** Включён ли режим «только общее» — подсветка кнопки-переключателя. */
  commonOnly?: boolean;
  onAlignConditions?: () => void;
  onCommonOnly?: () => void;
}

/** Чипы различий штампа + действия выравнивания условий. */
export const ConditionsPanel = ({
  diff,
  commonOnly = false,
  onAlignConditions,
  onCommonOnly,
}: ConditionsPanelProps) => {
  const { theme } = useDesignSystemTheme();

  if (diff.comparable) {
    return null;
  }

  return (
    <section
      data-component-id="zala.runs.compare.conditions"
      css={{
        display: 'flex',
        flexDirection: 'column',
        gap: theme.spacing.sm,
        padding: theme.spacing.md,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
        backgroundColor: theme.colors.backgroundSecondary,
      }}
    >
      <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}>
        <Typography.Text css={{ fontWeight: 600 }}>Условия различаются — часть чисел справочно</Typography.Text>
        <Typography.Text color="secondary" size="sm">
          Качество сравнимо только при совпадении всех полей штампа N-X.
        </Typography.Text>
      </div>

      <div css={{ display: 'flex', flexWrap: 'wrap', gap: theme.spacing.xs }}>
        {diff.diffs.map((item) => (
          <Tag
            key={item.field}
            componentId="zala.runs.compare.condition_chip"
            color="lemon"
            title={`A: ${item.a || '—'} · B: ${item.b || '—'}`}
          >
            {item.label} ≠
          </Tag>
        ))}
        {diff.judgeStampDiffers && (
          <Tag componentId="zala.runs.compare.judge_stamp_chip" color="lemon">
            судейский штамп ≠
          </Tag>
        )}
      </div>

      <div css={{ display: 'flex', flexWrap: 'wrap', gap: theme.spacing.sm }}>
        <Button
          componentId="zala.runs.compare.align_conditions"
          size="small"
          onClick={onAlignConditions}
          disabled={!onAlignConditions}
        >
          Выровнять условия
        </Button>
        <Button
          componentId="zala.runs.compare.common_only"
          size="small"
          type={commonOnly ? 'primary' : 'tertiary'}
          onClick={onCommonOnly}
          disabled={!onCommonOnly}
        >
          Сравнить только общее
        </Button>
      </div>
    </section>
  );
};

export default ConditionsPanel;
