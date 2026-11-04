import { createMLflowRoutePath, createRouteElement, type DocumentTitleHandle } from '../common/utils/RoutingUtils';
import RunsPage from './runs/RunsPage';
import JobsPage from './JobsPage';
import DatasetsPage from './DatasetsPage';
import LeaderboardPage from './LeaderboardPage';

/**
 * ZALABench routes (аддитивные, UI-форк).
 */
export const getZalaRouteDefs = () => [
  {
    path: createMLflowRoutePath('/zala'),
    element: createRouteElement(RunsPage),
    pageId: 'zala.home',
    handle: { getPageTitle: () => 'ZALABench' } satisfies DocumentTitleHandle,
  },
  {
    path: createMLflowRoutePath('/zala/jobs'),
    element: createRouteElement(JobsPage),
    pageId: 'zala.jobs',
    handle: { getPageTitle: () => 'ZALABench · Планировщик' } satisfies DocumentTitleHandle,
  },
  {
    path: createMLflowRoutePath('/zala/datasets'),
    element: createRouteElement(DatasetsPage),
    pageId: 'zala.datasets',
    handle: { getPageTitle: () => 'ZALABench · Датасеты' } satisfies DocumentTitleHandle,
  },
  {
    path: createMLflowRoutePath('/zala/leaderboard'),
    element: createRouteElement(LeaderboardPage),
    pageId: 'zala.leaderboard',
    handle: { getPageTitle: () => 'ZALABench · Лидерборд' } satisfies DocumentTitleHandle,
  },
];
