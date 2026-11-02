/** Проба верификатора: серверный и клиентский выбор рана на одном наборе. */
import { pickRatingRun } from './leaderboardApi';
import { describe, it, expect } from '@jest/globals';

const TAGS = {
  'zala.rating': 'true',
  'zala.judge.stamp': 'a'.repeat(64),
  'zala.rating.dataset': 'math_tooluse',
  'zala.matrix.models': 'A,B',
  'zala.matrix.judges': 'J1,J2',
  'zala.matrix.samples': '40',
  'zala.matrix.run.A': 'run-a',
  'zala.matrix.run.B': 'run-b',
};
const METRICS = {
  'zala.rating.A': 0.6,
  'zala.rating.A.ci_low': 0.5,
  'zala.rating.A.ci_high': 0.7,
  'zala.rating.B': 0.4,
  'zala.rating.B.ci_low': 0.3,
  'zala.rating.B.ci_high': 0.5,
};

const run = (runId: string, startTime: number, status = 'FINISHED') => ({
  runId,
  startTime,
  status,
  metrics: { ...METRICS },
  tags: { ...TAGS },
});

const SET = [
  run('r-old', 100),
  run('r-failed-fresh', 500, 'FAILED'),
  run('r-fresh', 300),
  { ...run('r-broken', 900), tags: { 'zala.rating': 'true' } },
  run('r-tie-a', 700),
  run('r-tie-b', 700),
];

it('клиент повторяет серверное правило §3.4', () => {
  const picked = pickRatingRun(SET);
  // eslint-disable-next-line no-console
  console.log('CLIENT_PICKED=' + String(picked.run?.runId));
  // eslint-disable-next-line no-console
  console.log('CLIENT_DIAG=' + JSON.stringify(picked.diagnostics));
  expect(picked.run?.runId).toBe('r-tie-b');
  expect(picked.diagnostics.map((d) => d.runId).sort()).toEqual([
    'r-broken',
    'r-failed-fresh',
  ]);
});
