/**
 * ZALABench — лист сравнения прогонов (§3.7–§3.8, T5).
 *
 * Открывается поверх пояса инспектора (ширина = ширина инспектора), список
 * остаётся слева. Состав сверху вниз: шапка, вердикт-заголовок, панель
 * условий (только когда штампы разошлись, E5), переключатели, таблица
 * метрик по секциям §3.1, футер.
 *
 * Вся семантика — в `compare.ts`: `Δ = B − A`, направление метрики,
 * значимость по непересечению CI, скрытие метрик, которых нет у одного из
 * прогонов (E6), `insufficient_data` (E7). Компонент только раскладывает.
 *
 * Пустой лист (E12) — не пустая таблица, а состояние с действием
 * «Сравнить с базой».
 */

import { Fragment, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Table,
  TableCell,
  TableHeader,
  TableRow,
  Typography,
  useDesignSystemTheme,
} from '@databricks/design-system';

import type { CompareRun, Verdict } from './compare';
import { commonSections, compareRows, conditionsDiff, formatDelta, verdict } from './compare';
import CompareRow, { COMPARE_COLUMNS } from './CompareRow';
import ConditionsPanel from './ConditionsPanel';

export interface CompareSheetProps {
  /** База (A); `null` — сравнивать не с чем (E12). */
  a: CompareRun | null;
  /** Второй прогон (B); `null` — сравнивать не с чем (E12). */
  b: CompareRun | null;
  onClose: () => void;
  /** «Ссылка» — копирует текущий URL целиком (§3.3). */
  onCopyLink?: () => void;
  /** Скопирована ли ссылка — подпись кнопки. */
  linkCopied?: boolean;
  /** «Показать сэмплы, где B лучше →». */
  onShowSamples?: (side: 'a' | 'b') => void;
  /** «Выровнять условия» — планировщик с предзаполненным датасетом. */
  onAlignConditions?: () => void;
  /** «Сравнить с базой» для пустого листа (E12). */
  onCompareWithBase?: () => void;
}

/** Заголовок вердикта и его цвет по виду (§3.7). */
export const verdictHeadline = (
  result: Verdict,
  a: CompareRun,
  b: CompareRun,
): { text: string; tone: 'success' | 'danger' | 'warning' | 'muted' } => {
  const winnerName = result.winner === 'a' ? a.runName : b.runName;
  switch (result.kind) {
    case 'winner':
      return {
        text: `${winnerName} лучше: ${result.metric} ${formatDelta(result.delta)}, CI не пересекаются (значимо)`,
        tone: 'success',
      };
    case 'equal':
      return { text: 'Различий нет: значения совпадают', tone: 'muted' };
    case 'not_significant':
      return { text: 'Различия не значимы: CI пересекаются — победителя нет', tone: 'muted' };
    case 'insufficient':
      return { text: 'Мало данных: значения предварительные, вердикт не выносится', tone: 'warning' };
    case 'no_data':
      return { text: 'Нет общих метрик: сравнивать нечего', tone: 'muted' };
    case 'incomparable':
    default:
      return { text: 'Сравнимо только общее: условия различаются, числа справочные', tone: 'warning' };
  }
};

/** Лист сравнения двух прогонов. */
export const CompareSheet = ({
  a,
  b,
  onClose,
  onCopyLink,
  linkCopied = false,
  onShowSamples,
  onAlignConditions,
  onCompareWithBase,
}: CompareSheetProps) => {
  const { theme } = useDesignSystemTheme();
  const [onlyDifferences, setOnlyDifferences] = useState(true);
  const [hideEmpty, setHideEmpty] = useState(false);
  const [onlySignificant, setOnlySignificant] = useState(false);
  const [commonOnly, setCommonOnly] = useState(false);

  const result = useMemo(() => (a && b ? compareRows(a, b) : null), [a, b]);
  const diff = useMemo(() => (a && b ? conditionsDiff(a.stamp, b.stamp) : null), [a, b]);
  const verdictResult = useMemo(() => (a && b ? verdict(a, b) : null), [a, b]);

  const sections = useMemo(() => {
    if (!result) {
      return [];
    }
    const comparable = commonOnly && diff ? commonSections(diff) : null;
    return result.sections
      .map((section) => ({
        name: section.name,
        rows: section.rows.filter((row) => {
          if (comparable && !comparable.has(row.section)) {
            return false;
          }
          // «Только различия» прячет и равные, и пустые строки. Пустая —
          // это `delta === null` без `insufficient_data` (E7 такие строки
          // сохраняет: «мало данных» — это различие, а не прочерк).
          const emptyRow =
            row.delta === null &&
            row.a?.status !== 'insufficient_data' &&
            row.b?.status !== 'insufficient_data';
          if (onlyDifferences && (row.delta === 0 || emptyRow)) {
            return false;
          }
          if (hideEmpty && row.a?.value == null && row.b?.value == null) {
            return false;
          }
          if (onlySignificant && !row.significant) {
            return false;
          }
          return true;
        }),
      }))
      .filter((section) => section.rows.length > 0);
  }, [result, diff, commonOnly, onlyDifferences, hideEmpty, onlySignificant]);

  const headline = a && b && verdictResult ? verdictHeadline(verdictResult, a, b) : null;
  const headlineColor =
    headline?.tone === 'success'
      ? theme.colors.textValidationSuccess
      : headline?.tone === 'danger'
        ? theme.colors.textValidationDanger
        : headline?.tone === 'warning'
          ? theme.colors.textValidationWarning
          : theme.colors.textSecondary;

  const samplesSide = verdictResult?.winner ?? null;

  return (
    <div
      data-component-id="zala.runs.compare_sheet"
      // P8-UI: лист — flex-колонка внутри прогона; без `flex`/`minHeight: 0`
      // тело не сжимается и низ листа обрезается `overflow: hidden`.
      // Инлайном, как в `RunRow.tsx`: css-проп emotion в jest не применяется,
      // и сжатие листа иначе нечем проверить.
      style={{ flex: 1, minHeight: 0 }}
      css={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        backgroundColor: theme.colors.backgroundPrimary,
        border: `1px solid ${theme.colors.border}`,
        borderRadius: theme.general.borderRadiusBase,
      }}
    >
      {/* Шапка: заголовок, кто с кем, «Ссылка», «Закрыть». */}
      <div
        css={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: theme.spacing.sm,
          padding: theme.spacing.md,
          borderBottom: `1px solid ${theme.colors.border}`,
        }}
      >
        <div css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs, minWidth: 0 }}>
          <Typography.Title level={4} css={{ marginBottom: 0 }}>
            Сравнение прогонов
          </Typography.Title>
          <Typography.Text color="secondary" size="sm" css={{ wordBreak: 'break-word' }}>
            {a && b ? `A · ${a.model} ${a.runName} → B · ${b.model} ${b.runName}` : 'Прогоны не выбраны'}
          </Typography.Text>
        </div>
        <div css={{ display: 'flex', gap: theme.spacing.xs, flexShrink: 0 }}>
          <Button componentId="zala.runs.compare_sheet.link" size="small" onClick={onCopyLink} disabled={!onCopyLink}>
            {linkCopied ? 'Скопировано' : 'Ссылка'}
          </Button>
          <Button componentId="zala.runs.compare_sheet.close" size="small" onClick={onClose}>
            Закрыть
          </Button>
        </div>
      </div>

      {!a || !b || !result || !diff || !verdictResult || !headline ? (
        /* E12: сравнение пустое — состояние с действием, а не пустая таблица. */
        <div
          data-component-id="zala.runs.compare_sheet.empty"
          css={{
            display: 'flex',
            flex: 1,
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: theme.spacing.sm,
            padding: theme.spacing.lg,
            textAlign: 'center',
          }}
        >
          <Typography.Title level={5} css={{ marginBottom: 0 }}>
            Сравнение пустое
          </Typography.Title>
          <Typography.Text color="secondary">
            Отметьте второй прогон в списке или сравните этот прогон с базой.
          </Typography.Text>
          <Button
            componentId="zala.runs.compare_sheet.compare_base"
            onClick={onCompareWithBase}
            disabled={!onCompareWithBase}
          >
            Сравнить с базой
          </Button>
        </div>
      ) : (
        <>
          <div
            data-component-id="zala.runs.compare_sheet.body"
            // P8-UI: тело забирает остаток высоты и прокручивается само.
            style={{ flex: 1, minHeight: 0 }}
            css={{
              display: 'flex',
              flexDirection: 'column',
              gap: theme.spacing.md,
              padding: theme.spacing.md,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
            }}
          >
            {/* Вердикт-заголовок: кто лучше, на сколько, значимо ли. */}
            <div
              data-component-id="zala.runs.compare_sheet.verdict"
              css={{ display: 'flex', flexDirection: 'column', gap: theme.spacing.xs }}
            >
              <span css={{ color: headlineColor, fontWeight: 600, fontSize: theme.typography.fontSizeLg }}>
                {headline.text}
              </span>
              {verdictResult.counts.total > 0 && (
                <Typography.Text color="secondary" size="sm">
                  {`B лучше на ${verdictResult.counts.better} из ${verdictResult.counts.total} метрик с направлением`}
                  {verdictResult.reference ? ' · числа справочные' : ''}
                </Typography.Text>
              )}
            </div>

            <ConditionsPanel
              diff={diff}
              onAlignConditions={onAlignConditions}
              onCommonOnly={() => setCommonOnly((value) => !value)}
              commonOnly={commonOnly}
            />

            {/* Переключатели таблицы. */}
            <div css={{ display: 'flex', flexWrap: 'wrap', gap: theme.spacing.md }}>
              <label css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, cursor: 'pointer' }}>
                <Checkbox
                  componentId="zala.runs.compare_sheet.only_differences"
                  isChecked={onlyDifferences}
                  onChange={setOnlyDifferences}
                  aria-label="Только различия"
                />
                <Typography.Text size="sm">Только различия</Typography.Text>
              </label>
              <label css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, cursor: 'pointer' }}>
                <Checkbox
                  componentId="zala.runs.compare_sheet.hide_empty"
                  isChecked={hideEmpty}
                  onChange={setHideEmpty}
                  aria-label="Скрыть пустые"
                />
                <Typography.Text size="sm">Скрыть пустые</Typography.Text>
              </label>
              <label css={{ display: 'flex', alignItems: 'center', gap: theme.spacing.xs, cursor: 'pointer' }}>
                <Checkbox
                  componentId="zala.runs.compare_sheet.only_significant"
                  isChecked={onlySignificant}
                  onChange={setOnlySignificant}
                  aria-label="Только значимые"
                />
                <Typography.Text size="sm">Только значимые</Typography.Text>
              </label>
            </div>

            {/* Таблица: секции §3.1, колонки §3.7. */}
            {sections.length === 0 ? (
              <Typography.Text color="secondary">
                Нет метрик под текущими переключателями — снимите «Только различия» или «Только значимые».
              </Typography.Text>
            ) : (
              <Table
                noMinHeight
                css={{
                  border: `1px solid ${theme.colors.border}`,
                  borderRadius: theme.general.borderRadiusBase,
                  overflow: 'hidden',
                }}
              >
                <TableRow isHeader>
                  {COMPARE_COLUMNS.map((column) => (
                    <TableHeader
                      key={column.key}
                      componentId="zala.runs.compare_sheet.header"
                      css={{ flex: column.flex }}
                    >
                      {column.label}
                    </TableHeader>
                  ))}
                </TableRow>
                {sections.map((section) => (
                  <Fragment key={section.name}>
                    <TableRow data-component-id="zala.runs.compare_sheet.section">
                      <TableCell css={{ flex: 1 }}>
                        <span css={{ fontWeight: 600, color: theme.colors.textSecondary }}>{section.name}</span>
                      </TableCell>
                    </TableRow>
                    {section.rows.map((row) => (
                      <CompareRow key={row.name} row={row} />
                    ))}
                  </Fragment>
                ))}
              </Table>
            )}
          </div>

          {/* Футер: скрытые метрики (E6), сэмплы, расшифровка Δ. */}
          <div
            css={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: theme.spacing.sm,
              padding: theme.spacing.sm,
              borderTop: `1px solid ${theme.colors.border}`,
              backgroundColor: theme.colors.backgroundSecondary,
            }}
          >
            <div css={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing.sm }}>
              {result.hiddenCount > 0 && (
                <Typography.Text
                  color="secondary"
                  size="sm"
                  title={`Нет у одного из прогонов: ${result.hidden.join(', ')}`}
                >
                  {`скрыто ${result.hiddenCount} метрик`}
                </Typography.Text>
              )}
              <Typography.Text color="secondary" size="sm">
                Δ = B − A · больше не всегда лучше: направление задаёт метрика
              </Typography.Text>
            </div>
            <Button
              componentId="zala.runs.compare_sheet.samples"
              size="small"
              onClick={() => onShowSamples?.(samplesSide ?? 'b')}
              disabled={!onShowSamples || !samplesSide}
            >
              {`Показать сэмплы, где ${samplesSide === 'a' ? 'A' : 'B'} лучше →`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
};

export default CompareSheet;
