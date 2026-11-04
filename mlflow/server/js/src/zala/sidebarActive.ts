import type { Location } from '../common/utils/RoutingUtils';

/**
 * Active-state predicates for the ZALABench sidebar section.
 *
 * The overview tab has to match `/zala` exactly: a prefix match kept it
 * highlighted on every nested ZALABench page, so two rows carried
 * `aria-current="page"` at once (B-183). Section tabs still match their
 * sub-routes (`/zala/jobs/<id>`), but never a sibling section.
 */
const normalizePathname = (pathname: string) => {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
};

/** True when `pathname` is `basePath` itself or lives under it. */
export const isZalaSectionActive = (pathname: string, basePath: string) => {
  const normalizedPath = normalizePathname(pathname);
  const normalizedBase = normalizePathname(basePath);
  return normalizedPath === normalizedBase || normalizedPath.startsWith(`${normalizedBase}/`);
};

/** Overview tab: `/zala` only, never a nested ZALABench page. */
export const isZalaHomeActive = (location: Location) => normalizePathname(location.pathname) === '/zala';

export const isZalaJobsActive = (location: Location) => isZalaSectionActive(location.pathname, '/zala/jobs');

export const isZalaDatasetsActive = (location: Location) => isZalaSectionActive(location.pathname, '/zala/datasets');

export const isZalaLeaderboardActive = (location: Location) =>
  isZalaSectionActive(location.pathname, '/zala/leaderboard');
