import { isMemberStatsResponse } from '@/pages/rank/rank-utils';
import type {
  CreateMemberRequest,
  CreateMemberResponse,
  InsightsResponse,
  LeaderboardResponse,
  MemberStatsResponse,
  OverviewResponse,
  RankMetric,
  RankRange,
  RecordsResponse,
  SetMemberGoalRequest,
  SetMemberGoalResponse,
  SetupInfo,
  VerifiedMemberResponse,
} from '@shared/api.interface';

export const APP_BASE_PATH = '/tokenrank';

export interface LeaderboardParams {
  range: RankRange;
  tool: string;
  metric: RankMetric;
}

interface RequestOptions {
  signal?: AbortSignal;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error('网络连接失败，请检查网络后重试');
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const msg =
      payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `请求失败 (${response.status})`;
    throw new ApiError(response.status, msg);
  }
  return payload as T;
}

export const getRankApiErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

export async function getSetupInfo(options: RequestOptions = {}): Promise<SetupInfo> {
  return requestJson<SetupInfo>(`${APP_BASE_PATH}/api/setup`, { signal: options.signal });
}

export async function getLeaderboard(
  params: LeaderboardParams,
  options: RequestOptions = {},
): Promise<LeaderboardResponse> {
  const qs = new URLSearchParams({
    range: params.range,
    tool: params.tool,
    metric: params.metric,
  });
  const payload = await requestJson<LeaderboardResponse>(
    `${APP_BASE_PATH}/api/leaderboard?${qs.toString()}`,
    { signal: options.signal },
  );
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.rows)) {
    throw new Error('榜单返回的数据格式不正确，请稍后重试');
  }
  return payload;
}

export async function getOverview(options: RequestOptions = {}): Promise<OverviewResponse> {
  return requestJson<OverviewResponse>(`${APP_BASE_PATH}/api/overview`, { signal: options.signal });
}

export async function getInsights(
  params: { range: RankRange; metric: RankMetric },
  options: RequestOptions = {},
): Promise<InsightsResponse> {
  const qs = new URLSearchParams({ range: params.range, metric: params.metric });
  return requestJson<InsightsResponse>(`${APP_BASE_PATH}/api/insights?${qs.toString()}`, {
    signal: options.signal,
  });
}

export async function getRecords(options: RequestOptions = {}): Promise<RecordsResponse> {
  return requestJson<RecordsResponse>(`${APP_BASE_PATH}/api/records`, { signal: options.signal });
}

export async function getMemberStats(
  memberId: string,
  options: RequestOptions = {},
): Promise<MemberStatsResponse> {
  const payload = await requestJson<MemberStatsResponse>(
    `${APP_BASE_PATH}/openapi/members/${encodeURIComponent(memberId)}/stats`,
    { signal: options.signal },
  );
  if (!isMemberStatsResponse(payload)) {
    throw new Error('个人记录返回的数据格式不正确，请稍后重试');
  }
  return payload;
}

export async function createMember(payload: CreateMemberRequest): Promise<CreateMemberResponse> {
  return requestJson<CreateMemberResponse>(`${APP_BASE_PATH}/openapi/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function verifyMemberIdentity(
  memberId: string,
  apiKey: string,
): Promise<VerifiedMemberResponse> {
  return requestJson<VerifiedMemberResponse>(
    `${APP_BASE_PATH}/openapi/members/${encodeURIComponent(memberId)}/verify`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    },
  );
}

export async function setMemberGoal(
  memberId: string,
  payload: SetMemberGoalRequest,
): Promise<SetMemberGoalResponse> {
  return requestJson<SetMemberGoalResponse>(
    `${APP_BASE_PATH}/openapi/members/${encodeURIComponent(memberId)}/goal`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
}

export async function communityApi<T>(
  path: string,
  identity: CreateMemberResponse | null = null,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (identity) {
    headers.set('x-rank-member', identity.memberId);
    headers.set('Authorization', `Bearer ${identity.apiKey}`);
  }
  return requestJson<T>(`${APP_BASE_PATH}/api/community${path}`, { ...init, headers });
}
