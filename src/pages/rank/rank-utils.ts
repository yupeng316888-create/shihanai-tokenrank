import {
  TOKEN_TOOLS,
  type MemberStatsResponse,
  type MemberStatsSummary,
  type RankMetric,
  type RankRange,
  type TokenTool,
} from '@shared/api.interface';

export const PUBLIC_SHARE_BASE_URL = 'https://www.shihanai.com/tokenrank';

const INVALID_MEMBER_ROUTE_PARAMS: ReadonlySet<string> = new Set([
  ':memberid',
  'memberid',
  '{memberid}',
  '[memberid]',
  'undefined',
  'null',
]);

export const RANGES: ReadonlyArray<readonly [RankRange, string]> = [
  ['today', '今天'],
  ['yesterday', '昨天'],
  ['3d', '近 3 天'],
  ['7d', '近 7 天'],
  ['30d', '近 30 天'],
];

export const METRICS: ReadonlyArray<readonly [RankMetric, string]> = [
  ['total', '含缓存'],
  ['direct', '不含缓存'],
  ['cost', '估算费用'],
];

export const formatTokens = (value: number): string => {
  if (value >= 100_000_000) {
    return `${(value / 100_000_000).toFixed(value >= 1_000_000_000 ? 1 : 2)} 亿`;
  }
  if (value >= 10_000) {
    return `${(value / 10_000).toFixed(value >= 10_000_000 ? 0 : 1)} 万`;
  }
  return new Intl.NumberFormat('zh-CN').format(Math.round(value));
};

export const formatMetricValue = (value: number, metric: RankMetric): string =>
  metric === 'cost' ? `$${value.toFixed(2)}` : formatTokens(value);

export const getMemberShareMetrics = (
  summary?: Pick<MemberStatsSummary, 'totalTokens' | 'todayTokens'>,
): { lifetimeTokens: number; todayTokens: number } => ({
  lifetimeTokens: summary?.totalTokens ?? 0,
  todayTokens: summary?.todayTokens ?? 0,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const isMemberStatsResponse = (value: unknown): value is MemberStatsResponse => {
  if (!isObject(value)) return false;
  const member: unknown = value.member;
  const summary: unknown = value.summary;
  const progress: unknown = value.progress;
  if (!isObject(member) || !isObject(summary) || !isObject(progress)) return false;
  const level: unknown = progress.level;

  return (
    typeof member.id === 'string'
    && member.id.length > 0
    && typeof member.displayName === 'string'
    && typeof member.manifesto === 'string'
    && typeof member.isDemo === 'boolean'
    && typeof member.joinedAt === 'string'
    && typeof summary.totalTokens === 'number'
    && typeof summary.todayTokens === 'number'
    && typeof summary.activeDays === 'number'
    && Array.isArray(value.daily)
    && Array.isArray(value.tools)
    && Array.isArray(value.models)
    && isObject(level)
    && typeof level.level === 'number'
    && typeof level.name === 'string'
    && typeof value.updatedAt === 'string'
  );
};

export const isInvalidMemberRouteParam = (value?: string): boolean => {
  if (!value?.trim()) return true;
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return true;
  }
  return INVALID_MEMBER_ROUTE_PARAMS.has(decoded.trim().toLowerCase());
};

export const shortDate = (date: string): string => {
  const [, month = '', day = ''] = date.split('-');
  return `${Number(month)}月${Number(day)}日`;
};

export const initials = (name: string): string =>
  name
    .replace(/^发起人[：:]?/, '')
    .replace(/\s/g, '')
    .slice(0, 2)
    .toUpperCase();

export const avatarTone = (index: number): string =>
  ['ink', 'vermillion', 'jade', 'ochre', 'blue'][index % 5] ?? 'ink';

export interface RankFilters {
  range: RankRange;
  tool: TokenTool | 'all';
  metric: RankMetric;
}

const DEFAULT_FILTERS: RankFilters = { range: 'today', tool: 'all', metric: 'total' };

export const readRankFilters = (search: string): RankFilters => {
  const params = new URLSearchParams(search);
  const rangeValue = params.get('range');
  const toolValue = params.get('tool');
  const metricValue = params.get('metric');
  const range: RankRange = RANGES.some(([value]) => value === rangeValue)
    ? (rangeValue as RankRange)
    : DEFAULT_FILTERS.range;
  const tool: TokenTool | 'all' = toolValue === 'all' || TOKEN_TOOLS.some((value) => value === toolValue)
    ? (toolValue as TokenTool | 'all')
    : DEFAULT_FILTERS.tool;
  const metric: RankMetric = METRICS.some(([value]) => value === metricValue)
    ? (metricValue as RankMetric)
    : DEFAULT_FILTERS.metric;
  return { range, tool, metric };
};

export const buildRankSearch = (
  { range, tool, metric }: RankFilters,
  sourceSearch = '',
): string => {
  const params = new URLSearchParams();
  if (range !== DEFAULT_FILTERS.range) params.set('range', range);
  if (tool !== DEFAULT_FILTERS.tool) params.set('tool', tool);
  if (metric !== DEFAULT_FILTERS.metric) params.set('metric', metric);
  const sourceParams = new URLSearchParams(sourceSearch);
  const from = sourceParams.get('from');
  const ref = sourceParams.get('ref');
  if (from && from.length <= 40) params.set('from', from);
  if (ref && ref.length <= 64) params.set('ref', ref);
  const search = params.toString();
  return search ? `?${search}` : '';
};

export const hasJoinIntent = (search: string): boolean =>
  new URLSearchParams(search).get('join') === '1';

export const buildPublicShareUrl = (path: string): string => {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/tokenrank`
      : PUBLIC_SHARE_BASE_URL;
  return `${base}${normalizedPath}`;
};

const copyWithLegacyCommand = (url: string): boolean => {
  if (typeof document === 'undefined' || !document.body || typeof document.execCommand !== 'function') {
    return false;
  }
  const textArea = document.createElement('textarea');
  textArea.value = url;
  textArea.setAttribute('readonly', '');
  textArea.style.position = 'fixed';
  textArea.style.left = '-9999px';
  textArea.style.opacity = '0';
  document.body.appendChild(textArea);
  textArea.select();
  textArea.setSelectionRange(0, url.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textArea.remove();
  }
};

export const copyShareUrl = async (url: string): Promise<boolean> => {
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // fallback below
    }
  }
  return copyWithLegacyCommand(url);
};
