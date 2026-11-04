/**
 * Таблица вердиктов сэмплов (§3.6, E32).
 *
 * Колонки `Сэмпл | Scorer (C/I/N или доля) | Судья (0–10) | Обоснование`;
 * строка раскрывается: вердикт судьи с типом, вердикт скорера с именем и
 * пояснением, эталон и ответ модели. `null` — «не оценивалось», а не ноль.
 *
 * Компонент чистый: данные приходят пропсом, `onJudge` открывает модалку
 * судьи (её рисует вызывающая сторона).
 */
import { Fragment, useState } from 'react';
import {
  Button,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import type { ZalaRunSample } from '../jobsApi';

/** Подпись для отсутствующей оценки: `null` — это не ноль. */
export const NOT_EVALUATED = 'не оценивалось';

/** Число в компактном виде: доля — до 2 знаков, иначе до 1. */
export const formatScore = (value: number): string => {
  if (Math.abs(value) < 1) {
    return String(Number(value.toFixed(2)));
  }
  return String(Number(value.toFixed(1)));
};

/** Буква вердикта скорера (`C`/`I`/`N`), если она есть в `verdict`. */
const verdictLetter = (verdict: unknown): string | null => {
  if (typeof verdict !== 'object' || verdict === null || Array.isArray(verdict)) {
    return null;
  }
  const score = (verdict as { score?: unknown }).score;
  return typeof score === 'string' && score.trim() ? score.trim() : null;
};

/**
 * Вердикт скорера для колонки: `{"score": "C"}` -> `C (0.8)`, иначе число.
 *
 * Буква без нормализованной доли показывается одна; отсутствие обоих —
 * «не оценивалось».
 */
export const scorerVerdictText = (sample: ZalaRunSample): string => {
  const letter = verdictLetter(sample.verdict);
  const numeric = sample.score === null || sample.score === undefined ? null : formatScore(sample.score);
  if (letter) {
    return numeric === null ? letter : `${letter} (${numeric})`;
  }
  return numeric ?? NOT_EVALUATED;
};

/** Вердикт судьи (0–10) либо «не оценивалось». */
export const judgeVerdictText = (sample: ZalaRunSample): string =>
  sample.judgeScore === null || sample.judgeScore === undefined ? NOT_EVALUATED : formatScore(sample.judgeScore);

export interface SamplesTableProps {
  samples: ZalaRunSample[];
  onJudge?: () => void;
}

/** Раскрытая строка: оба вердикта, эталон и ответ модели. */
const SampleDetails = ({ sample }: { sample: ZalaRunSample }) => {
  const { theme } = useDesignSystemTheme();
  const blockStyle = {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    border: `1px solid ${theme.colors.border}`,
    borderRadius: theme.general.borderRadiusBase,
    backgroundColor: theme.colors.backgroundSecondary,
  };
  const textStyle = {
    margin: 0,
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
    maxHeight: 240,
    overflowY: 'auto' as const,
  };
  return (
    <div
      data-component-id="zala.samples.details"
      css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm, padding: theme.spacing.sm }}
    >
      <div css={blockStyle}>
        <Typography.Text size="sm" color="secondary">
          Судья · {sample.judgeKind ?? '—'} · {judgeVerdictText(sample)}
        </Typography.Text>
        <Typography.Text css={textStyle}>{sample.judgeRationale || '—'}</Typography.Text>
      </div>
      <div css={blockStyle}>
        <Typography.Text size="sm" color="secondary">
          Скорер · {sample.scorerName ?? '—'} · {scorerVerdictText(sample)}
        </Typography.Text>
        <Typography.Text css={textStyle}>{sample.explanation || '—'}</Typography.Text>
      </div>
      <div css={blockStyle}>
        <Typography.Text size="sm" color="secondary">
          Эталон
        </Typography.Text>
        <Typography.Text css={textStyle}>{sample.target || '—'}</Typography.Text>
      </div>
      <div css={blockStyle}>
        <Typography.Text size="sm" color="secondary">
          Ответ модели
        </Typography.Text>
        <Typography.Text css={textStyle}>{sample.output || '—'}</Typography.Text>
      </div>
    </div>
  );
};

/** Таблица вердиктов сэмплов. */
export const SamplesTable = ({ samples, onJudge }: SamplesTableProps) => {
  const { theme } = useDesignSystemTheme();
  const [expanded, setExpanded] = useState<string | null>(null);

  const toggle = (sampleId: string) => setExpanded((current) => (current === sampleId ? null : sampleId));

  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      {onJudge && (
        <div>
          <Button componentId="zala.samples.judge_button" onClick={onJudge}>
            Оценить прогон
          </Button>
        </div>
      )}
      <Table
        data-component-id="zala.samples.table"
        noMinHeight
        css={{
          border: `1px solid ${theme.colors.border}`,
          borderRadius: theme.general.borderRadiusBase,
          overflow: 'hidden',
        }}
      >
        <TableRow isHeader>
          <TableHeader componentId="zala.samples.header.sample" css={{ flex: 1.2 }}>
            Сэмпл
          </TableHeader>
          <TableHeader componentId="zala.samples.header.scorer" css={{ flex: 1.2 }}>
            Scorer (C/I/N или доля)
          </TableHeader>
          <TableHeader componentId="zala.samples.header.judge" css={{ flex: 0.8 }}>
            Судья (0–10)
          </TableHeader>
          <TableHeader componentId="zala.samples.header.rationale" css={{ flex: 2 }}>
            Обоснование
          </TableHeader>
        </TableRow>
        {samples.map((sample) => {
          const isExpanded = expanded === sample.sampleId;
          return (
            <Fragment key={sample.sampleId}>
              <TableRow
                data-component-id="zala.samples.row"
                aria-expanded={isExpanded}
                tabIndex={0}
                onClick={() => toggle(sample.sampleId)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggle(sample.sampleId);
                  }
                }}
                css={{ cursor: 'pointer' }}
              >
                <TableCell css={{ flex: 1.2 }}>{sample.sampleId.slice(0, 8)}</TableCell>
                <TableCell data-component-id="zala.samples.scorer" css={{ flex: 1.2 }}>
                  {scorerVerdictText(sample)}
                </TableCell>
                <TableCell data-component-id="zala.samples.judge" css={{ flex: 0.8 }}>
                  {judgeVerdictText(sample)}
                </TableCell>
                <TableCell css={{ flex: 2 }}>{sample.judgeRationale || sample.explanation || '—'}</TableCell>
              </TableRow>
              {isExpanded && (
                <TableRow data-component-id="zala.samples.details_row">
                  <TableCell css={{ flex: 1 }}>
                    <SampleDetails sample={sample} />
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </Table>
      {samples.length === 0 && (
        <Typography.Text size="sm" color="secondary">
          Сэмплов пока нет
        </Typography.Text>
      )}
    </div>
  );
};

export default SamplesTable;
