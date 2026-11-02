import { isValidRatingRun, pickRatingRun } from './leaderboardApi';
import { describe, it, expect } from '@jest/globals';

const TAGS = {
  'zala.rating': 'true',
  'zala.judge.stamp': 'a'.repeat(64),
  'zala.rating.dataset': 'd',
  'zala.matrix.models': 'A,B',
  'zala.matrix.judges': 'J',
  'zala.matrix.samples': '40',
  'zala.matrix.run.A': 'ra',
  'zala.matrix.run.B': 'rb',
};
const M = {
  'zala.rating.A': 0.6,
  'zala.rating.A.ci_low': 0.5,
  'zala.rating.A.ci_high': 0.7,
  'zala.rating.B': 0.4,
  'zala.rating.B.ci_low': 0.3,
  'zala.rating.B.ci_high': 0.5,
};

it('расхождения: samples 5.5 и статус в нижнем регистре', () => {
  const half = isValidRatingRun(M, { ...TAGS, 'zala.matrix.samples': '5.5' });
  // eslint-disable-next-line no-console
  console.log('CLIENT_SAMPLES_5_5=' + JSON.stringify(half));
  const picked = pickRatingRun([
    { runId: 'r', startTime: 1, status: 'failed', metrics: M, tags: TAGS },
  ]);
  // eslint-disable-next-line no-console
  console.log('CLIENT_LOWER_STATUS=' + JSON.stringify({ run: picked.run?.runId, diag: picked.diagnostics }));
  expect(true).toBe(true);
});
