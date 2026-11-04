import { describe, expect, test } from '@jest/globals';
import type { Location } from '../common/utils/RoutingUtils';
import { isZalaDatasetsActive, isZalaHomeActive, isZalaJobsActive, isZalaLeaderboardActive } from './sidebarActive';

const at = (pathname: string) => ({ pathname }) as Location;

const zalaItems = [
  { name: 'ZALABench', isActive: isZalaHomeActive },
  { name: 'Планировщик', isActive: isZalaJobsActive },
  { name: 'Датасеты', isActive: isZalaDatasetsActive },
  { name: 'Лидерборд', isActive: isZalaLeaderboardActive },
];

const activeNames = (pathname: string) =>
  zalaItems.filter(({ isActive }) => isActive(at(pathname))).map(({ name }) => name);

describe('ZALABench sidebar active state', () => {
  test('overview tab is active on /zala only', () => {
    expect(isZalaHomeActive(at('/zala'))).toBe(true);
    expect(isZalaHomeActive(at('/zala/'))).toBe(true);
    expect(isZalaHomeActive(at('/zala/jobs'))).toBe(false);
    expect(isZalaHomeActive(at('/zala/datasets'))).toBe(false);
    expect(isZalaHomeActive(at('/zala/leaderboard'))).toBe(false);
  });

  test('exactly one ZALABench row is active per page', () => {
    expect(activeNames('/zala')).toEqual(['ZALABench']);
    expect(activeNames('/zala/jobs')).toEqual(['Планировщик']);
    expect(activeNames('/zala/datasets')).toEqual(['Датасеты']);
    expect(activeNames('/zala/leaderboard')).toEqual(['Лидерборд']);
  });

  test('section tabs stay active on their own sub-routes', () => {
    expect(isZalaJobsActive(at('/zala/jobs/123'))).toBe(true);
    expect(isZalaDatasetsActive(at('/zala/datasets/math_tooluse'))).toBe(true);
    expect(isZalaLeaderboardActive(at('/zala/leaderboard/2026-11'))).toBe(true);
  });

  test('section tabs are not active on sibling sections or prefix look-alikes', () => {
    expect(isZalaJobsActive(at('/zala/datasets'))).toBe(false);
    expect(isZalaDatasetsActive(at('/zala/jobs'))).toBe(false);
    expect(isZalaLeaderboardActive(at('/zala/jobs'))).toBe(false);
    expect(isZalaJobsActive(at('/zala/jobs-archive'))).toBe(false);
    expect(isZalaDatasetsActive(at('/zala/datasets2'))).toBe(false);
  });

  test('no ZALABench row is active outside the section', () => {
    expect(activeNames('/')).toEqual([]);
    expect(activeNames('/experiments')).toEqual([]);
    expect(activeNames('/zala-other')).toEqual([]);
  });
});
