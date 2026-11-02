/**
 * T6 (#37) — чистая логика страницы лидерборда (спека §3.3–§3.5, §3.8–§3.9).
 *
 * Проверяем швы без рендера: валидатор рейтингового рана, выбор рана,
 * подпись строки, схлопывание дублей, порядок строк, разбор абсолютных
 * метрик и сравнимость по штампу судьи. Компонент и сеть — не здесь.
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';

import {
  absoluteCell,
  buildLabel,
  collapseDuplicates,
  computeCalls,
  fetchRatingRuns,
  formatNumber,
  buildRatingRows,
  hasJudgeArtifacts,
  hasSelfPreference,
  isCeilingSaturated,
  isDatasetAvailable,
  isComparable,
  isValidRatingRun,
  orderRows,
  parseRatingRows,
  parseSelfPreference,
  pickRatingRun,
  toNumber,
} from './leaderboardApi';

const CANDIDATE = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  displayName: 'GLM-CLUSTER',
  config: { model: 'GLM-CLUSTER', quantization: 'none' },
  signatureHash: 'h1',
  isService: false,
  ...over,
});

const VALID_TAGS = {
  'zala.rating': 'true',
  'zala.judge.stamp': 'stamp-1',
  'zala.rating.dataset': 'mmlu_pro',
  'zala.matrix.models': 'GLM-CLUSTER,DS-CLUSTER',
  'zala.matrix.judges': 'Kimi-CLUSTER',
  'zala.matrix.samples': '40',
  'zala.matrix.run.GLM-CLUSTER': 'run-a',
  'zala.matrix.run.DS-CLUSTER': 'run-b',
} satisfies Record<string, string>;

const VALID_METRICS = {
  'zala.rating.GLM-CLUSTER': 0.6,
  'zala.rating.GLM-CLUSTER.ci_low': 0.5,
  'zala.rating.GLM-CLUSTER.ci_high': 0.7,
  'zala.rating.DS-CLUSTER': 0.4,
  'zala.rating.DS-CLUSTER.ci_low': 0.3,
  'zala.rating.DS-CLUSTER.ci_high': 0.5,
} satisfies Record<string, number>;

const tagsCopy = (over: Record<string, string> = {}): Record<string, string> => ({ ...VALID_TAGS, ...over });
const metricsCopy = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ ...VALID_METRICS, ...over });

const RUN = (over: Record<string, unknown> = {}) => ({
  runId: 'run-1',
  startTime: 100,
  status: 'FINISHED',
  metrics: { ...VALID_METRICS },
  tags: { ...VALID_TAGS },
  ...over,
});

describe('isValidRatingRun: схема §3.3', () => {
  it('полный набор тегов и конечные CI — валиден', () => {
    expect(isValidRatingRun(VALID_METRICS, VALID_TAGS).valid).toBe(true);
  });

  it('без тега zala.rating — невалиден с причиной', () => {
    const tags = tagsCopy();
    delete tags['zala.rating'];
    const result = isValidRatingRun(VALID_METRICS, tags);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('zala.rating');
  });

  it('без штампа судей — невалиден', () => {
    const tags = tagsCopy();
    delete tags['zala.judge.stamp'];
    expect(isValidRatingRun(VALID_METRICS, tags).valid).toBe(false);
  });

  it('без датасета расчёта — невалиден', () => {
    const tags = tagsCopy();
    delete tags['zala.rating.dataset'];
    expect(isValidRatingRun(VALID_METRICS, tags).valid).toBe(false);
  });

  it('без состава матрицы — невалиден', () => {
    const tags = tagsCopy();
    delete tags['zala.matrix.models'];
    expect(isValidRatingRun(VALID_METRICS, tags).valid).toBe(false);
  });

  it('без run_id кандидата — невалиден', () => {
    const tags = tagsCopy();
    delete tags['zala.matrix.run.DS-CLUSTER'];
    expect(isValidRatingRun(VALID_METRICS, tags).valid).toBe(false);
  });

  it('строковый "NaN" в границе CI — невалиден (GOTCHAS п.107)', () => {
    const metrics = metricsCopy({ 'zala.rating.DS-CLUSTER.ci_high': 'NaN' as unknown as number });
    expect(isValidRatingRun(metrics, VALID_TAGS).valid).toBe(false);
  });

  it('перевёрнутые границы CI — невалиден', () => {
    const metrics = metricsCopy({ 'zala.rating.DS-CLUSTER.ci_low': 0.9 });
    expect(isValidRatingRun(metrics, VALID_TAGS).valid).toBe(false);
  });

  it('неположительное число сэмплов — невалиден', () => {
    const tags = { ...VALID_TAGS, 'zala.matrix.samples': '0' };
    expect(isValidRatingRun(VALID_METRICS, tags).valid).toBe(false);
  });

  it('дробное число сэмплов — невалиден, как на сервере (B-176)', () => {
    const tags = { ...VALID_TAGS, 'zala.matrix.samples': '5.5' };
    expect(isValidRatingRun(VALID_METRICS, tags).valid).toBe(false);
  });
});

describe('pickRatingRun: правило §3.4', () => {
  it('берёт самый свежий валидный, невалидные уходят в диагностику', () => {
    const old = RUN({ runId: 'old', startTime: 100 });
    const fresh = RUN({ runId: 'fresh', startTime: 300 });
    const forged = RUN({ runId: 'forged', startTime: 500, tags: { 'zala.rating': 'true' } });
    const picked = pickRatingRun([old, fresh, forged]);
    expect(picked.run?.runId).toBe('fresh');
    expect(picked.diagnostics.map((item) => item.runId)).toEqual(['forged']);
    expect(picked.diagnostics[0].reason).toContain('zala.judge.stamp');
  });

  it('при равном start_time берёт больший run_id (E3)', () => {
    const a = RUN({ runId: 'aaa', startTime: 100 });
    const b = RUN({ runId: 'bbb', startTime: 100 });
    expect(pickRatingRun([a, b]).run?.runId).toBe('bbb');
  });

  it('статус failed в нижнем регистре тоже отбрасывается (B-163)', () => {
    const failed = RUN({ runId: 'failed', startTime: 500, status: 'failed' });
    const ok = RUN({ runId: 'ok', startTime: 100, status: 'FINISHED' });
    const picked = pickRatingRun([failed, ok]);
    expect(picked.run?.runId).toBe('ok');
    expect(picked.diagnostics[0].reason).toContain('FAILED');
  });

  it('статус Failed в смешанном регистре отбрасывается (B-163)', () => {
    const picked = pickRatingRun([RUN({ runId: 'x', status: 'Failed' })]);
    expect(picked.run).toBeNull();
  });

  it('валидных нет — null и причины по каждому (E1)', () => {
    const picked = pickRatingRun([RUN({ runId: 'x', tags: {} })]);
    expect(picked.run).toBeNull();
    expect(picked.diagnostics).toHaveLength(1);
  });

  it('упавший ран с полным набором тегов не выбирается (E31)', () => {
    const valid = RUN({ runId: 'valid', startTime: 100 });
    const failed = RUN({ runId: 'failed', startTime: 300, status: 'FAILED' });
    const picked = pickRatingRun([failed, valid]);
    expect(picked.run?.runId).toBe('valid');
    expect(picked.diagnostics.map((item) => item.runId)).toEqual(['failed']);
    expect(picked.diagnostics[0].reason).toContain('FAILED');
  });

  it('только упавшие — null и причина в диагностике (E31)', () => {
    const picked = pickRatingRun([RUN({ runId: 'failed', status: 'FAILED' })]);
    expect(picked.run).toBeNull();
    expect(picked.diagnostics.map((item) => item.runId)).toEqual(['failed']);
    expect(picked.diagnostics[0].reason).toContain('FAILED');
  });

  it('не упавший ран не отбрасывается', () => {
    const picked = pickRatingRun([RUN({ runId: 'done', status: 'FINISHED' })]);
    expect(picked.run?.runId).toBe('done');
    expect(picked.diagnostics).toEqual([]);
  });
});

describe('fetchRatingRuns: статус рана доходит до клиента', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('переносит статус из ответа MLflow (E31)', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        runs: [
          {
            info: { run_id: 'r1', status: 'FAILED', start_time: 5, experiment_id: '12' },
            data: { metrics: [], tags: [], params: [] },
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const runs = await fetchRatingRuns('12');

    expect(runs[0].status).toBe('FAILED');
  });
});

describe('buildLabel: §3.5', () => {
  it('имя-разметка показывается без угловых скобок (B-158)', () => {
    const all = [CANDIDATE({ displayName: '<img src=x onerror=alert(1)>' })];
    expect(buildLabel(all[0], all)).toBe('img src=x onerror=alert(1)');
  });

  it('имя с текстом вокруг метки не трогается', () => {
    const all = [CANDIDATE({ displayName: 'GLM <fast>' })];
    expect(buildLabel(all[0], all)).toBe('GLM <fast>');
  });

  it('уникальное имя — без суффикса', () => {
    const all = [CANDIDATE(), CANDIDATE({ id: 'c2', displayName: 'DS-CLUSTER' })];
    expect(buildLabel(all[0], all)).toBe('GLM-CLUSTER');
  });

  it('дубль имени — суффикс в фиксированном порядке, пустые поля пропущены', () => {
    const first = CANDIDATE({
      config: { model: 'GLM-CLUSTER', quantization: 'fp8', engine: 'vllm', temperature: 0.6 },
    });
    const all = [first, CANDIDATE({ id: 'c2' })];
    expect(buildLabel(first, all)).toBe('GLM-CLUSTER · quant=fp8 · engine=vllm · T=0.6');
  });

  it('нет display_name — подпись по id', () => {
    const empty = CANDIDATE({ id: 'abc', displayName: '' });
    expect(buildLabel(empty, [empty])).toBe('abc');
  });
});

describe('collapseDuplicates: §3.5', () => {
  it('одинаковая сигнатура — одна строка с числом записей', () => {
    const rows = collapseDuplicates([CANDIDATE(), CANDIDATE({ id: 'c2' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].records).toBe(2);
    expect(rows[0].ids).toEqual(['c1', 'c2']);
  });

  it('разные сигнатуры — разные строки', () => {
    const rows = collapseDuplicates([CANDIDATE(), CANDIDATE({ id: 'c2', signatureHash: 'h2' })]);
    expect(rows).toHaveLength(2);
    expect(rows[0].records).toBe(1);
  });
});

describe('orderRows: ручной топ приоритетнее авторанга', () => {
  const rows = [
    { candidateId: 'a', rating: 0.9 },
    { candidateId: 'b', rating: 0.5 },
    { candidateId: 'c', rating: 0.1 },
  ];

  it('без ручного топа — по убыванию рейтинга', () => {
    expect(orderRows(rows, []).map((row) => row.candidateId)).toEqual(['a', 'b', 'c']);
  });

  it('ручной топ идёт первым в своём порядке, остальные — по рейтингу', () => {
    expect(orderRows(rows, ['c', 'a']).map((row) => row.candidateId)).toEqual(['c', 'a', 'b']);
  });

  it('ручное место несуществующего кандидата игнорируется', () => {
    expect(orderRows(rows, ['zzz']).map((row) => row.candidateId)).toEqual(['a', 'b', 'c']);
  });
});

describe('toNumber / formatNumber: NaN приходит строкой', () => {
  it('"NaN" -> undefined, число строкой -> число', () => {
    expect(toNumber('NaN')).toBeUndefined();
    expect(toNumber('0.5')).toBe(0.5);
    expect(toNumber(null)).toBeUndefined();
  });

  it('undefined и NaN рисуются прочерком', () => {
    expect(formatNumber(undefined)).toBe('—');
    expect(formatNumber(Number.NaN)).toBe('—');
    expect(formatNumber(0.12345)).toBe('0.123');
  });
});

describe('computeCalls: §3.10', () => {
  it('кандидаты × судьи × сэмплы + кандидаты × сэмплы', () => {
    expect(computeCalls(9, 4, 40)).toBe(1800);
  });
});

describe('isComparable: §3.8', () => {
  it('штампы совпали — сравнимо', () => {
    expect(isComparable('s1', 's1')).toBe(true);
  });

  it('штампы разошлись — несравнимо', () => {
    expect(isComparable('s1', 's2')).toBe(false);
  });

  it('эталона нет — плашек нет (E12)', () => {
    expect(isComparable('s1', '')).toBe(true);
  });
});

describe('absoluteCell: §3.9', () => {
  const run = (metrics: Record<string, unknown>, tags: Record<string, string> = {}) => ({
    metrics,
    tags,
  });

  it('значение с n>=5 — не insufficient', () => {
    const cell = absoluteCell(
      run({ 'zala.metric.exact_match': 0.62 }, { 'zala.metric.exact_match.n': '40' }),
      'exact_match',
    );
    expect(cell.value).toBe(0.62);
    expect(cell.n).toBe(40);
    expect(cell.insufficient).toBe(false);
  });

  it('n<5 — insufficient', () => {
    const cell = absoluteCell(
      run({ 'zala.metric.exact_match': 0.62 }, { 'zala.metric.exact_match.n': '3' }),
      'exact_match',
    );
    expect(cell.insufficient).toBe(true);
  });

  it('нет n — insufficient (доказать >=5 нельзя)', () => {
    const cell = absoluteCell(run({ 'zala.metric.exact_match': 0.62 }), 'exact_match');
    expect(cell.insufficient).toBe(true);
  });

  it('"NaN" — значения нет, прочерк', () => {
    const cell = absoluteCell(run({ 'zala.metric.exact_match': 'NaN' as unknown as number }), 'exact_match');
    expect(cell.value).toBeUndefined();
  });

  it('статус insufficient_data — insufficient', () => {
    const cell = absoluteCell(
      run({ 'zala.metric.exact_match': 0.62 }, { 'zala.metric.exact_match.status': 'insufficient_data' }),
      'exact_match',
    );
    expect(cell.insufficient).toBe(true);
  });
});

describe('Δ самопредпочтения: §3.11 (B-164)', () => {
  it('разбирает Δ по кандидатам и общий Δ', () => {
    const metrics = metricsCopy({
      'zala.rating.self_preference.GLM-CLUSTER': 0.3,
      'zala.rating.self_preference.delta': 0.2,
    });
    const parsed = parseSelfPreference(metrics, VALID_TAGS);
    expect(parsed.get('GLM-CLUSTER')).toBe(0.3);
    expect(parsed.get('delta')).toBe(0.2);
  });

  it('колонка нужна, когда хоть у кого-то Δ не ноль', () => {
    expect(hasSelfPreference(new Map([['A', 0.3]]))).toBe(true);
  });

  it('колонка скрыта, когда Δ ноль у всех', () => {
    expect(hasSelfPreference(new Map([['A', 0], ['B', 0]]))).toBe(false);
  });

  it('колонка скрыта, когда Δ нет вовсе', () => {
    expect(hasSelfPreference(new Map())).toBe(false);
  });
});

describe('isCeilingSaturated: §3.11', () => {
  const metrics = (over: Record<string, unknown> = {}) => ({
    ...VALID_METRICS,
    'zala.rating.median.GLM-CLUSTER': 10,
    'zala.rating.median.DS-CLUSTER': 10,
    'zala.rating.self_preference.delta': 0,
    ...over,
  });

  it('все медианы 10 и Δ=0 — потолок', () => {
    expect(isCeilingSaturated(metrics(), VALID_TAGS)).toBe(true);
  });

  it('медиана ниже 10 — не потолок', () => {
    expect(isCeilingSaturated(metrics({ 'zala.rating.median.DS-CLUSTER': 9 }), VALID_TAGS)).toBe(false);
  });

  it('Δ не ноль — не потолок', () => {
    expect(isCeilingSaturated(metrics({ 'zala.rating.self_preference.delta': 0.3 }), VALID_TAGS)).toBe(false);
  });

  it('Δ = 0 у всех — потолок даже без медиан 10 (B-164: условие расширено)', () => {
    const withoutMedians = metricsCopy({
      'zala.rating.self_preference.delta': 0,
    });
    expect(isCeilingSaturated(withoutMedians, VALID_TAGS)).toBe(true);
  });

  it('Δ нет вовсе — не потолок', () => {
    expect(isCeilingSaturated(VALID_METRICS, VALID_TAGS)).toBe(false);
  });
});

describe('buildRatingRows: кандидат вне реестра (E4, B-166)', () => {
  const run = (tags: Record<string, string>) => ({ runId: 'r', startTime: 1, status: 'FINISHED', metrics: {}, tags });

  it('кандидат из рана без записи в реестре остаётся строкой с id и пометкой', () => {
    const parsed = [{ candidateId: 'ghost-model', value: 0.4, ciLower: 0.3, ciUpper: 0.5 }];
    const rows = buildRatingRows(parsed, [], run({ 'zala.matrix.run.ghost-model': 'run-g' }), new Map());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ candidateId: 'ghost-model', label: 'ghost-model', missing: true });
  });

  it('кандидат из реестра помечен как найденный', () => {
    const parsed = [{ candidateId: 'c1', value: 0.4, ciLower: 0.3, ciUpper: 0.5 }];
    const rows = buildRatingRows(parsed, [CANDIDATE()], run({ 'zala.matrix.run.c1': 'run-1' }), new Map());
    expect(rows[0]).toMatchObject({ candidateId: 'c1', missing: false });
    expect(rows[0].runs).toEqual([{ runId: 'run-1' }]);
  });
});

describe('isDatasetAvailable: датасет расчёта удалён из реестра (E29, B-168)', () => {
  it('датасета нет в реестре — недоступен', () => {
    expect(isDatasetAvailable('old_ds', ['math_tooluse', 'hle'])).toBe(false);
  });

  it('датасет есть — доступен', () => {
    expect(isDatasetAvailable('math_tooluse', ['math_tooluse'])).toBe(true);
  });

  it('пустое имя — недоступен', () => {
    expect(isDatasetAvailable('', ['math_tooluse'])).toBe(false);
  });
});

describe('parseRatingRows: строки только с конечным рейтингом', () => {
  it('разбирает кандидатов, значение и CI', () => {
    const rows = parseRatingRows(VALID_METRICS, VALID_TAGS);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ candidateId: 'GLM-CLUSTER', value: 0.6, ciLower: 0.5, ciUpper: 0.7 });
  });

  it('кандидат без конечного рейтинга в строки не попадает', () => {
    const metrics = metricsCopy({ 'zala.rating.DS-CLUSTER': 'NaN' as unknown as number });
    expect(parseRatingRows(metrics, VALID_TAGS).map((row) => row.candidateId)).toEqual(['GLM-CLUSTER']);
  });
});

describe('hasJudgeArtifacts: вкладка судей видна только при артефактах', () => {
  const run = (tags: Record<string, string>) => ({ runId: 'r', startTime: 1, status: 'FINISHED', metrics: {}, tags });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('артефакт отдаётся — вкладка нужна', async () => {
    global.fetch = jest.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    expect(await hasJudgeArtifacts(run({ 'zala.matrix.run.A': 'run-a' }))).toBe(true);
  });

  it('404 — вкладки нет', async () => {
    global.fetch = jest.fn(async () => ({ ok: false })) as unknown as typeof fetch;
    expect(await hasJudgeArtifacts(run({ 'zala.matrix.run.A': 'run-a' }))).toBe(false);
  });

  it('нет тега прогона — запрос не нужен', async () => {
    const spy = jest.fn();
    global.fetch = spy as unknown as typeof fetch;
    expect(await hasJudgeArtifacts(run({}))).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});
