export const TOKEN_TOOLS = [
  'Codex',
  'Claude Code',
  'WorkBuddy',
  'Cursor',
  'Gemini CLI',
  'OpenCode',
  '其他',
] as const;

export const TOKEN_MODELS = [
  'GPT-5',
  'Claude Sonnet',
  'Gemini 2.5 Pro',
  '其他模型',
] as const;

export type TokenTool = (typeof TOKEN_TOOLS)[number];
export type TokenModel = (typeof TOKEN_MODELS)[number];
export type RankRange = 'today' | 'yesterday' | '3d' | '7d' | '30d';
export type MemberStatsRange = 'all';
export type RankMetric = 'total' | 'direct' | 'cost';

export interface TokenBreakdown {
  name: string;
  tokens: number;
}

export interface LeaderToolBreakdown {
  name: string;
  value: number;
}

export interface LeaderRow {
  rank: number;
  memberId: string;
  displayName: string;
  manifesto: string;
  isDemo: boolean;
  value: number;
  totalTokens: number;
  directTokens: number;
  estimatedCost: number;
  tools: LeaderToolBreakdown[];
  topModel?: string | null;
}

export interface LeaderboardResponse {
  rows: LeaderRow[];
  total: number;
  participants: number;
  demoMode: boolean;
  availableTools?: string[];
  updatedAt: string;
}

export interface OverviewDailyPoint {
  date: string;
  totalTokens: number;
  participants: number;
}

export interface OverviewResponse {
  today: string;
  demoMode: boolean;
  totalCumulativeTokens: number;
  totalMembers: number;
  todayTokens: number;
  todayParticipants: number;
  avgDaily30d: number;
  dailySeries: OverviewDailyPoint[];
  updatedAt: string;
}

export interface InsightRow {
  rank: number;
  name: string;
  value: number;
  totalTokens: number;
  directTokens: number;
  estimatedCost: number;
  participants: number;
  percentage: number;
}

export interface InsightsResponse {
  range: RankRange;
  metric: RankMetric;
  demoMode: boolean;
  tools: InsightRow[];
  models: InsightRow[];
  updatedAt: string;
}

export interface RecordStreakRow {
  rank: number;
  memberId: string;
  displayName: string;
  manifesto: string;
  days: number;
  currentStreak: number;
  startDate: string;
  endDate: string;
  totalTokens: number;
}

export interface RecordPeakDayRow {
  rank: number;
  memberId: string;
  displayName: string;
  manifesto: string;
  tokens: number;
  date: string;
}

export interface RecordPeakMonthRow {
  rank: number;
  memberId: string;
  displayName: string;
  manifesto: string;
  tokens: number;
  month: string;
}

export interface RecordsResponse {
  demoMode: boolean;
  participants: number;
  streak: RecordStreakRow[];
  peakDay: RecordPeakDayRow[];
  peakMonth: RecordPeakMonthRow[];
  updatedAt: string;
}

export interface CreateMemberRequest {
  displayName: string;
  manifesto?: string;
}

export interface CreateMemberResponse {
  memberId: string;
  displayName: string;
  manifesto: string;
  apiKey: string;
}

export interface MemberPublicProfile {
  id: string;
  displayName: string;
  manifesto: string;
  isDemo: boolean;
  joinedAt: string;
}

export interface MemberStatsSummary {
  totalTokens: number;
  directTokens: number;
  estimatedCost: number;
  todayTokens: number;
  activeDays: number;
  peakTokens: number;
  peakDate: string | null;
}

export interface MemberDailyStats {
  date: string;
  totalTokens: number;
  directTokens: number;
  estimatedCost: number;
  tools: TokenBreakdown[];
}

export interface MemberPercentageBreakdown extends TokenBreakdown {
  percentage: number;
}

export interface VoyageLevelProgress {
  level: number;
  name: string;
  points: number;
  currentThreshold: number;
  nextThreshold: number | null;
  nextName: string | null;
  progressPercentage: number;
  pointsToNext: number;
}

export interface MileageSealProgress {
  name: string;
  threshold: number;
  earned: boolean;
}

export interface MemberGoalProgress {
  targetTokens: number;
  dailyTargetTokens: number;
  currentTokens: number;
  todayTokens: number;
  periodDays: number;
  elapsedDays: number;
  remainingDays: number;
  completedDays: number;
  onTrack: boolean;
  startedOn: string;
  endsOn: string;
  percentage: number;
  reached: boolean;
  encouragement: string;
}

export interface MemberVoyageProgress {
  lifetimeTotalTokens: number;
  lifetimeDirectTokens: number;
  lifetimeActiveDays: number;
  voyagePoints: number;
  sevenDayDirectTokens: number;
  sevenDayActiveDays: number;
  level: VoyageLevelProgress;
  mileageSeals: MileageSealProgress[];
  nextSeal: MileageSealProgress | null;
  goal: MemberGoalProgress | null;
  shareHeadline: string;
}

export interface MemberCollectionStatus {
  deviceCount: number;
  upgradeDeviceCount: number;
  lastSyncedAt: string | null;
}

export interface MemberStatsResponse {
  collection?: MemberCollectionStatus;
  member: MemberPublicProfile;
  range: MemberStatsRange;
  days: number;
  rank: number | null;
  participants: number;
  summary: MemberStatsSummary;
  daily: MemberDailyStats[];
  tools: MemberPercentageBreakdown[];
  models: MemberPercentageBreakdown[];
  progress: MemberVoyageProgress;
  updatedAt: string;
}

export interface SetMemberGoalRequest {
  apiKey: string;
  dailyTargetTokens: number;
  periodDays: number;
  targetTokens?: number;
}

export interface SetMemberGoalResponse {
  progress: MemberVoyageProgress;
}

export type CollectorUpgradeStatus = 'recommended' | 'current' | 'newer' | 'unknown';

export interface VerifiedMemberResponse {
  memberId: string;
  displayName: string;
  manifesto: string;
  recommendedCollectorVersion: string;
  needsMigration?: boolean;
  devices: Array<{
    id: string;
    clientVersion: string;
    upgradeStatus: CollectorUpgradeStatus;
    lastSeenAt: string | null;
    syncedHere?: boolean;
    totalTokens: number;
    directTokens: number;
  }>;
}

export interface SetupInfo {
  server: string;
  assets: string;
  gatewayKey: string;
}

export interface CommunityPost {
  id: string;
  memberId: string;
  displayName: string;
  title: string;
  body: string;
  category: string;
  createdAt: string;
  updatedAt?: string;
  comments: number;
}

export interface CommunityComment {
  id: string;
  memberId: string;
  displayName: string;
  body: string;
  createdAt: string;
}
