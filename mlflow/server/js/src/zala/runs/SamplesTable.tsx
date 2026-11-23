/**
 * Таблица вердиктов сэмплов (§3.6, E32; телеметрия — Ф11 §4.1).
 *
 * Колонки `Сэмпл | Начало | Обрезка | Reasoning | Scorer (C/I/N или доля) |
 * Судья (0–10) | Обоснование`; строка раскрывается: вердикт судьи с типом,
 * вердикт скорера с именем и пояснением, эталон и ответ модели. `null` —
 * «не оценивалось», а не ноль.
 *
 * Оценка reasoning показывается как `≈N` с подсказкой «оценка», точное
 * значение провайдера — без `≈`: оценку нельзя выдавать за точное поле.
 *
 * Компонент чистый: данные приходят пропсом, `onJudge` открывает модалку
 * судьи (её рисует вызывающая сторона).
 *
 * D7-F: сэмплов у прогона может быть больше страницы (D7-36). Тогда компонент
 * показывает «показано N из M» и кнопку «Показать ещё» — обрезка видна, а не
 * молчит. При M ≤ N разметка прежняя: ни счётчика, ни кнопки. Оборванный лог
 * (`has_more=false`, а объявлено больше) помечается отдельно: иначе «показано
 * 120 из 295» без кнопки — тупик.
 */
import { Fragment, useState } from 'react';
import {
  Button,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Tag,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import type { RunSampleData } from './runsApi';

/** Подпись для отсутствующей оценки: `null` — это не ноль. */
export const NOT_EVALUATED = 'не оценивалось';

/** Прочерк для отсутствующей телеметрии. */
export const NO_VALUE = '—';

/** Время начала сэмпла: `09:14:07`; неизвестное/битое — прочерк. */
export const formatStartedAt = (ms: number | null): string => {
  if (ms === null || !Number.isFinite(ms)) {
    return NO_VALUE;
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return NO_VALUE;
  }
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

/** Полная дата начала сэмпла — подсказка к колонке «Начало». */
export const startedAtTitle = (ms: number | null): string | undefined => {
  if (ms === null || !Number.isFinite(ms)) {
    return undefined;
  }
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString();
};

/**
 * Reasoning: точное значение провайдера — `N`, оценка — `≈N`.
 *
 * Оценка никогда не подмешивается в точное поле (Ф11 §2.2).
 */
export const reasoningText = (sample: RunSampleData): string => {
  if (sample.reasoningTokens !== null && sample.reasoningTokens !== undefined) {
    return String(sample.reasoningTokens);
  }
  if (sample.reasoningTokensEstimated !== null && sample.reasoningTokensEstimated !== undefined) {
    return `≈${sample.reasoningTokensEstimated}`;
  }
  return NO_VALUE;
};

/** Подсказка к reasoning: точное это значение или оценка. */
export const reasoningTitle = (sample: RunSampleData): string | undefined => {
  if (sample.reasoningTokens !== null && sample.reasoningTokens !== undefined) {
    return 'точное значение от провайдера';
  }
  if (sample.reasoningTokensEstimated !== null && sample.reasoningTokensEstimated !== undefined) {
    return 'оценка по тексту reasoning';
  }
  return undefined;
};

/** Признак обрезки: `обрезано` либо прочерк. */
export const truncationText = (sample: RunSampleData): string => (sample.truncated ? 'обрезано' : NO_VALUE);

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
export const scorerVerdictText = (sample: RunSampleData): string => {
  const letter = verdictLetter(sample.verdict);
  const numeric = sample.score === null || sample.score === undefined ? null : formatScore(sample.score);
  if (letter) {
    return numeric === null ? letter : `${letter} (${numeric})`;
  }
  return numeric ?? NOT_EVALUATED;
};

/** Вердикт судьи (0–10) либо «не оценивалось». */
export const judgeVerdictText = (sample: RunSampleData): string =>
  sample.judgeScore === null || sample.judgeScore === undefined ? NOT_EVALUATED : formatScore(sample.judgeScore);

export interface SamplesTableProps {
  samples: RunSampleData[];
  onJudge?: () => void;
  /** Сколько сэмплов у прогона всего (D7-36); не задано — считаем по странице. */
  total?: number;
  /** За показанными есть ещё сэмплы (D7-36); не задано — по `total`. */
  hasMore?: boolean;
  /** Догрузить следующую страницу; без него долистывания нет. */
  onLoadMore?: () => void;
  /** Страница уже грузится — кнопка не шлёт второй запрос. */
  loadingMore?: boolean;
}

/** Раскрытая строка: оба вердикта, эталон и ответ модели. */
const SampleDetails = ({ sample }: { sample: RunSampleData }) => {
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
          Телеметрия
        </Typography.Text>
        <Typography.Text size="sm">
          начало {formatStartedAt(sample.startedAt)} · остановка {sample.stopReason ?? NO_VALUE} · reasoning{' '}
          {reasoningText(sample)}
          {sample.reasoningChars !== null && sample.reasoningChars !== undefined
            ? ` (${sample.reasoningChars} символов)`
            : ''}
        </Typography.Text>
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
export const SamplesTable = ({ samples, onJudge, total, hasMore, onLoadMore, loadingMore }: SamplesTableProps) => {
  const { theme } = useDesignSystemTheme();
  const [expanded, setExpanded] = useState<string | null>(null);

  const toggle = (sampleId: string) => setExpanded((current) => (current === sampleId ? null : sampleId));

  // D7-F: счётчик и кнопка — только когда данных больше, чем показано.
  // `total` — из заголовка лога (D7-36) и меньше показанного быть не может:
  // иначе счётчик врал бы вниз. `has_more` — отдельный сигнал сервиса, он
  // главнее `total`: не даёт счётчику исчезнуть, когда объявлено меньше, чем
  // уже прочитано.
  const shown = samples.length;
  const knownTotal = typeof total === 'number' && Number.isFinite(total) ? total : shown;
  const totalCount = Math.max(knownTotal, shown);
  const truncated = totalCount > shown || hasMore === true;
  const canLoadMore = onLoadMore !== undefined && hasMore === true;
  /** Лог оборван: заголовок объявил больше, чем в нём читается (D7-36). */
  const torn = hasMore === false && totalCount > shown;

  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.sm }}>
      {onJudge && (
        <div>
          <Button componentId="zala.samples.judge_button" onClick={onJudge}>
            Оценить прогон
          </Button>
        </div>
      )}
      {truncated && (
        <div data-component-id="zala.samples.counter">
          <Typography.Text size="sm" color="secondary">
            {totalCount > shown ? `показано ${shown} из ${totalCount}` : `показано ${shown}, есть ещё`}
          </Typography.Text>
        </div>
      )}
      {torn && (
        <div data-component-id="zala.samples.torn">
          <Typography.Text size="sm" color="secondary">
            лог оборван: объявлено {totalCount}, прочитано {shown}
          </Typography.Text>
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
          <TableHeader componentId="zala.samples.header.started_at" css={{ flex: 0.9 }}>
            Начало
          </TableHeader>
          <TableHeader componentId="zala.samples.header.truncated" css={{ flex: 0.7 }}>
            Обрезка
          </TableHeader>
          <TableHeader componentId="zala.samples.header.reasoning" css={{ flex: 0.8 }}>
            Reasoning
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
                <TableCell data-component-id="zala.samples.started_at" css={{ flex: 0.9 }}>
                  <span title={startedAtTitle(sample.startedAt)}>{formatStartedAt(sample.startedAt)}</span>
                </TableCell>
                <TableCell data-component-id="zala.samples.truncated" css={{ flex: 0.7 }}>
                  {sample.truncated ? (
                    <span title={sample.stopReason ?? undefined}>
                      <Tag componentId="zala.samples.truncated_tag" color="coral">
                        {truncationText(sample)}
                      </Tag>
                    </span>
                  ) : (
                    NO_VALUE
                  )}
                </TableCell>
                <TableCell data-component-id="zala.samples.reasoning" css={{ flex: 0.8 }}>
                  <span title={reasoningTitle(sample)}>{reasoningText(sample)}</span>
                </TableCell>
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
      {truncated && canLoadMore && (
        <div>
          <Button componentId="zala.samples.load_more" onClick={onLoadMore} disabled={loadingMore === true}>
            {loadingMore ? 'Загрузка…' : 'Показать ещё'}
          </Button>
        </div>
      )}
      {samples.length === 0 && (
        <Typography.Text size="sm" color="secondary">
          Сэмплов пока нет
        </Typography.Text>
      )}
    </div>
  );
};

export default SamplesTable;
