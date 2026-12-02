import { isCalendarDate, shanghaiToday } from './rank-progress.mjs';

export const TOKEN_TOOLS = ['Codex', 'Claude Code', 'WorkBuddy', 'Cursor', 'Gemini CLI', 'OpenCode', '其他'];
export const TOKEN_MODELS = ['GPT-5', 'Claude Sonnet', 'Gemini 2.5 Pro', '其他模型'];
export const RECOMMENDED_COLLECTOR_VERSION = '0.6.1';

const DAY_MILLISECONDS = 86_400_000;
const MIN_COLLECT_DATE = '2000-01-01';
const MAX_COLLECTOR_ROWS = 2_000;
const MAX_TOKEN_COUNT = 10_000_000_000_000;

const MODEL_PRICING = {
  'GPT-5': [1.25, 10, 0.125, 1.25],
  'Claude Sonnet': [3, 15, 0.3, 3.75],
  'Gemini 2.5 Pro': [1.25, 10, 0.125, 1.25],
  '其他模型': [2, 10, 0.2, 2],
};

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

export function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

export function normalizeDisplayName(value) {
  return value.toLocaleLowerCase('zh-CN');
}

export function normalizeRankRange(value) {
  if (value === undefined) return 'today';
  if (['today', 'yesterday', '3d', '7d', '30d'].includes(value)) return value;
  throw httpError(400, 'range 参数无效');
}

export function normalizeRankMetric(value) {
  if (value === undefined) return 'total';
  if (['total', 'direct', 'cost'].includes(value)) return value;
  throw httpError(400, 'metric 参数无效');
}

export function normalizeRankTool(value) {
  if (value === undefined || value === 'all') return 'all';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[\p{L}\p{N} ._:/-]{1,80}$/u.test(trimmed)) return trimmed;
  }
  throw httpError(400, 'tool 参数无效');
}

export function collectorUpgradeStatus(version) {
  const match = String(version ?? '')
    .trim()
    .match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return 'unknown';
  const parts = match.slice(1, 4).map(Number);
  if (!parts.every(Number.isSafeInteger)) return 'unknown';
  const target = RECOMMENDED_COLLECTOR_VERSION.split('.').map(Number);
  for (let i = 0; i < target.length; i += 1) {
    if (parts[i] < target[i]) return 'recommended';
    if (parts[i] > target[i]) return 'newer';
  }
  return match[4] ? 'recommended' : 'current';
}

export function shanghaiDate(timestamp = Date.now()) {
  return shanghaiToday(timestamp);
}

export function shiftDate(date, days) {
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return new Date(timestamp + days * DAY_MILLISECONDS).toISOString().slice(0, 10);
}

function isCollectDate(value, nowTimestamp) {
  if (typeof value !== 'string' || !isCalendarDate(value)) return false;
  const tomorrow = shiftDate(shanghaiDate(nowTimestamp), 1);
  return value >= MIN_COLLECT_DATE && value <= tomorrow;
}

function normalizeTool(value) {
  if (typeof value === 'string') {
    const matched = TOKEN_TOOLS.find((tool) => tool === value);
    if (matched) return matched;
  }
  return typeof value === 'string' && /^[\p{L}\p{N} ._:/-]{1,80}$/u.test(value.trim()) ? value.trim() : '其他';
}

function normalizeModel(value) {
  if (typeof value === 'string') {
    const matched = TOKEN_MODELS.find((model) => model === value);
    if (matched) return matched;
  }
  return typeof value === 'string' && /^[\p{L}\p{N} ._:/-]{1,160}$/u.test(value.trim()) ? value.trim() : '其他模型';
}

function requireTokenCount(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_TOKEN_COUNT) {
    throw httpError(400, 'Token 数据必须是非负安全整数');
  }
  return value;
}

function snapshotRowKey(date, tool, model) {
  return `${date}\u0000${tool}\u0000${model}`;
}

export function reportTotal(report) {
  return report.inputTokens + report.outputTokens + report.cacheReadTokens + report.cacheWriteTokens;
}

function modelPricing(model) {
  const matched = TOKEN_MODELS.find((item) => item === model);
  const category = /claude|sonnet|opus|haiku/i.test(model)
    ? 'Claude Sonnet'
    : /gemini/i.test(model)
      ? 'Gemini 2.5 Pro'
      : /gpt|codex/i.test(model)
        ? 'GPT-5'
        : '其他模型';
  return MODEL_PRICING[matched ?? category];
}

export function reportCost(report) {
  const pricing = modelPricing(report.model);
  return (
    (report.inputTokens * pricing[0]
      + report.outputTokens * pricing[1]
      + report.cacheReadTokens * pricing[2]
      + report.cacheWriteTokens * pricing[3])
    / 1_000_000
  );
}

function normalizeCollectorRow(row, windowStart, nowTimestamp) {
  if (!row || typeof row !== 'object' || !isCollectDate(row.date, nowTimestamp) || row.date < windowStart) {
    throw httpError(400, '采集日期不在允许的同步窗口内');
  }
  const normalized = {
    date: row.date,
    tool: normalizeTool(row.tool),
    model: normalizeModel(row.model),
    inputTokens: requireTokenCount(row.inputTokens),
    outputTokens: requireTokenCount(row.outputTokens),
    cacheReadTokens: requireTokenCount(row.cacheReadTokens),
    cacheWriteTokens: requireTokenCount(row.cacheWriteTokens),
  };
  if (!Number.isSafeInteger(reportTotal(normalized))) {
    throw httpError(400, '单条采集记录的 Token 合计超出安全整数范围');
  }
  return normalized;
}

export function normalizeCollectRequest(request, nowTimestamp = Date.now()) {
  const memberId = typeof request?.memberId === 'string' ? request.memberId.trim() : '';
  const apiKey = typeof request?.apiKey === 'string' ? request.apiKey.trim() : '';
  const deviceId = typeof request?.deviceId === 'string' ? request.deviceId.trim() : '';
  const clientVersion = cleanText(request?.clientVersion, 32) || 'unknown';
  const windowStart = request?.windowStart;
  const rawRows = Array.isArray(request?.rows) ? request.rows : [];

  if (!memberId || memberId.length > 64 || !apiKey || !deviceId || deviceId.length > 100) {
    throw httpError(400, '采集上报参数不完整');
  }
  if (!isCollectDate(windowStart, nowTimestamp)) {
    throw httpError(400, '同步窗口日期格式不正确');
  }
  if (!Array.isArray(request?.rows) || rawRows.length > MAX_COLLECTOR_ROWS) {
    throw httpError(400, `单次最多上报 ${MAX_COLLECTOR_ROWS} 条数据`);
  }

  const hasSnapshotSeq = request?.snapshotSeq !== undefined;
  const hasSnapshotId = request?.snapshotId !== undefined;
  if (hasSnapshotSeq !== hasSnapshotId) {
    throw httpError(400, 'snapshotSeq 和 snapshotId 必须同时提供');
  }

  let snapshotSeq = null;
  let snapshotId = null;
  if (hasSnapshotSeq && hasSnapshotId) {
    if (!Number.isSafeInteger(request.snapshotSeq) || Number(request.snapshotSeq) <= 0) {
      throw httpError(400, 'snapshotSeq 必须是正安全整数');
    }
    if (typeof request.snapshotId !== 'string') {
      throw httpError(400, 'snapshotId 格式不正确');
    }
    const candidate = request.snapshotId.trim();
    if (!candidate || candidate.length > 64) {
      throw httpError(400, 'snapshotId 格式不正确');
    }
    snapshotSeq = Number(request.snapshotSeq);
    snapshotId = candidate;
  }

  const rows = rawRows.map((row) => normalizeCollectorRow(row, windowStart, nowTimestamp));
  const logicalKeys = new Set();
  rows.forEach((row) => {
    const key = snapshotRowKey(row.date, row.tool, row.model);
    if (logicalKeys.has(key)) {
      throw httpError(400, '同一快照中存在重复的日期、工具和模型');
    }
    logicalKeys.add(key);
  });

  return { memberId, apiKey, deviceId, clientVersion, windowStart, snapshotSeq, snapshotId, rows };
}

function rangeBounds(range, nowTimestamp) {
  const today = shanghaiDate(nowTimestamp);
  if (range === 'yesterday') {
    const yesterday = shiftDate(today, -1);
    return { start: yesterday, end: yesterday };
  }
  const daysBack = range === '3d' ? 2 : range === '7d' ? 6 : range === '30d' ? 29 : 0;
  return { start: shiftDate(today, -daysBack), end: today };
}

function sortedBreakdown(values, limit) {
  const rows = [...values.entries()]
    .map(([name, tokens]) => ({ name, tokens }))
    .sort((left, right) => right.tokens - left.tokens || left.name.localeCompare(right.name, 'zh-CN'));
  return limit === undefined ? rows : rows.slice(0, limit);
}

function metricValue(totals, metric) {
  if (metric === 'direct') return totals.directTokens;
  if (metric === 'cost') return totals.estimatedCost;
  return totals.totalTokens;
}

function sortedLeaderToolBreakdown(values, limit) {
  const rows = [...values.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name, 'zh-CN'));
  return limit === undefined ? rows : rows.slice(0, limit);
}

function visibleReports(reports) {
  const hasRealReports = reports.some((report) => !report.isDemo);
  return {
    reports: reports.filter((report) => (hasRealReports ? !report.isDemo : report.isDemo)),
    demoMode: !hasRealReports,
  };
}

function latestTimestamp(reports, fallbackTimestamp) {
  let latest = null;
  reports.forEach((report) => {
    const timestamp = report.syncedAt instanceof Date ? report.syncedAt.getTime() : Date.parse(report.syncedAt);
    if (Number.isFinite(timestamp) && (latest === null || timestamp > latest)) {
      latest = timestamp;
    }
  });
  return new Date(latest ?? fallbackTimestamp).toISOString();
}

export function buildLeaderboardResponse(allReports, range, tool, metric, nowTimestamp = Date.now()) {
  const visibility = visibleReports(allReports);
  const bounds = rangeBounds(range, nowTimestamp);
  const accumulators = new Map();
  const globalToolTotals = new Map();

  visibility.reports.forEach((report) => {
    const totalTokens = reportTotal(report);
    globalToolTotals.set(report.tool, (globalToolTotals.get(report.tool) ?? 0) + totalTokens);

    if (report.reportDate < bounds.start || report.reportDate > bounds.end || (tool !== 'all' && report.tool !== tool)) {
      return;
    }
    const current = accumulators.get(report.memberId) ?? {
      memberId: report.memberId,
      displayName: report.displayName,
      manifesto: report.manifesto,
      isDemo: report.isDemo,
      totalTokens: 0,
      directTokens: 0,
      estimatedCost: 0,
      tools: new Map(),
      models: new Map(),
    };
    const directTokens = report.inputTokens + report.outputTokens;
    const estimatedCost = reportCost(report);
    current.totalTokens += totalTokens;
    current.directTokens += directTokens;
    current.estimatedCost += estimatedCost;
    const val = metricValue({ totalTokens, directTokens, estimatedCost }, metric);
    current.tools.set(report.tool, (current.tools.get(report.tool) ?? 0) + val);
    current.models.set(report.model, (current.models.get(report.model) ?? 0) + val);
    accumulators.set(report.memberId, current);
  });

  const unranked = [...accumulators.values()].map((item) => {
    const topModels = sortedLeaderToolBreakdown(item.models, 1);
    return {
      memberId: item.memberId,
      displayName: item.displayName,
      manifesto: item.manifesto,
      isDemo: item.isDemo,
      value: metricValue(item, metric),
      totalTokens: item.totalTokens,
      directTokens: item.directTokens,
      estimatedCost: item.estimatedCost,
      tools: sortedLeaderToolBreakdown(item.tools, 3),
      topModel: topModels[0]?.name ?? null,
    };
  });
  unranked.sort((left, right) => right.value - left.value || left.displayName.localeCompare(right.displayName, 'zh-CN'));
  const rows = unranked.map((row, index) => ({ ...row, rank: index + 1 }));

  const detectedTools = sortedBreakdown(globalToolTotals).map((item) => item.name);
  const availableTools = detectedTools.length
    ? detectedTools
    : [...TOKEN_TOOLS];

  return {
    rows,
    total: rows.reduce((sum, row) => sum + row.value, 0),
    participants: rows.length,
    demoMode: visibility.demoMode,
    availableTools,
    updatedAt: latestTimestamp(visibility.reports, nowTimestamp),
  };
}

function aggregateDailyUsage(allReports, usageDaysRows, today) {
  const hasRealReports = allReports.some((r) => !r.isDemo);
  const hasRealUsage = usageDaysRows.some((r) => !r.isDemo && r.totalTokens > 0);
  const useRealOnly = hasRealReports || hasRealUsage;

  // Map: memberId -> Map(date -> totalTokens)
  const memberDaily = new Map();
  const usageMembers = new Set();

  usageDaysRows.forEach((row) => {
    if (useRealOnly ? row.isDemo : !row.isDemo) return;
    if (!isCalendarDate(row.date) || row.date > today || row.totalTokens <= 0) return;
    usageMembers.add(row.memberId);
    let days = memberDaily.get(row.memberId);
    if (!days) {
      days = new Map();
      memberDaily.set(row.memberId, days);
    }
    days.set(row.date, (days.get(row.date) ?? 0) + row.totalTokens);
  });

  allReports.forEach((report) => {
    if (useRealOnly ? report.isDemo : !report.isDemo) return;
    if (usageMembers.has(report.memberId) || !isCalendarDate(report.reportDate) || report.reportDate > today) return;
    const total = reportTotal(report);
    if (total <= 0) return;
    let days = memberDaily.get(report.memberId);
    if (!days) {
      days = new Map();
      memberDaily.set(report.memberId, days);
    }
    days.set(report.reportDate, (days.get(report.reportDate) ?? 0) + total);
  });

  return { memberDaily, demoMode: !useRealOnly };
}

export function buildOverviewResponse(allReports, usageDaysRows, nowTimestamp = Date.now()) {
  const today = shanghaiDate(nowTimestamp);
  const start30d = shiftDate(today, -29);
  const { memberDaily, demoMode } = aggregateDailyUsage(allReports, usageDaysRows, today);

  let totalCumulativeTokens = 0;
  let totalMembers = 0;
  const byDateTokens = new Map();
  const byDateMembers = new Map();

  memberDaily.forEach((days, memberId) => {
    let memberSum = 0;
    days.forEach((tokens, date) => {
      if (tokens <= 0) return;
      memberSum += tokens;
      totalCumulativeTokens += tokens;
      if (date >= start30d && date <= today) {
        byDateTokens.set(date, (byDateTokens.get(date) ?? 0) + tokens);
        let set = byDateMembers.get(date);
        if (!set) {
          set = new Set();
          byDateMembers.set(date, set);
        }
        set.add(memberId);
      }
    });
    if (memberSum > 0) totalMembers += 1;
  });

  const dailySeries = Array.from({ length: 30 }, (_v, idx) => {
    const date = shiftDate(start30d, idx);
    return {
      date,
      totalTokens: byDateTokens.get(date) ?? 0,
      participants: byDateMembers.get(date)?.size ?? 0,
    };
  });

  const todayEntry = dailySeries[dailySeries.length - 1] ?? { totalTokens: 0, participants: 0 };
  const total30d = dailySeries.reduce((sum, item) => sum + item.totalTokens, 0);
  const active30dDays = dailySeries.filter((item) => item.totalTokens > 0).length;

  return {
    today,
    demoMode,
    totalCumulativeTokens,
    totalMembers,
    todayTokens: todayEntry.totalTokens,
    todayParticipants: todayEntry.participants,
    avgDaily30d: active30dDays > 0 ? Math.round(total30d / active30dDays) : 0,
    dailySeries,
    updatedAt: latestTimestamp(allReports, nowTimestamp),
  };
}

export function buildInsightsResponse(allReports, range, metric, nowTimestamp = Date.now()) {
  const visibility = visibleReports(allReports);
  const bounds = rangeBounds(range, nowTimestamp);
  const toolAcc = new Map();
  const modelAcc = new Map();

  const touch = (map, key, report, totals) => {
    const cur = map.get(key) ?? {
      name: key,
      totalTokens: 0,
      directTokens: 0,
      estimatedCost: 0,
      members: new Set(),
    };
    cur.totalTokens += totals.totalTokens;
    cur.directTokens += totals.directTokens;
    cur.estimatedCost += totals.estimatedCost;
    cur.members.add(report.memberId);
    map.set(key, cur);
  };

  visibility.reports.forEach((report) => {
    if (report.reportDate < bounds.start || report.reportDate > bounds.end) return;
    const totals = {
      totalTokens: reportTotal(report),
      directTokens: report.inputTokens + report.outputTokens,
      estimatedCost: reportCost(report),
    };
    touch(toolAcc, report.tool, report, totals);
    touch(modelAcc, report.model, report, totals);
  });

  const finalize = (map) => {
    const list = [...map.values()].map((item) => ({
      name: item.name,
      value: metricValue(item, metric),
      totalTokens: item.totalTokens,
      directTokens: item.directTokens,
      estimatedCost: item.estimatedCost,
      participants: item.members.size,
    }));
    list.sort((a, b) => b.value - a.value || b.participants - a.participants || a.name.localeCompare(b.name, 'zh-CN'));
    const grandTotal = list.reduce((sum, item) => sum + item.value, 0);
    return list.map((item, idx) => ({
      ...item,
      rank: idx + 1,
      percentage: grandTotal > 0 ? (item.value / grandTotal) * 100 : 0,
    }));
  };

  return {
    range,
    metric,
    demoMode: visibility.demoMode,
    tools: finalize(toolAcc),
    models: finalize(modelAcc),
    updatedAt: latestTimestamp(visibility.reports, nowTimestamp),
  };
}

export function buildRecordsResponse(allReports, usageDaysRows, membersById, nowTimestamp = Date.now()) {
  const today = shanghaiDate(nowTimestamp);
  const yesterday = shiftDate(today, -1);
  const { memberDaily, demoMode } = aggregateDailyUsage(allReports, usageDaysRows, today);

  const streaks = [];
  const peakDays = [];
  const peakMonths = [];

  memberDaily.forEach((days, memberId) => {
    const meta = membersById.get(memberId);
    if (!meta) return;

    const sortedDates = [...days.entries()]
      .filter(([, tokens]) => tokens > 0)
      .sort((a, b) => a[0].localeCompare(b[0]));
    if (!sortedDates.length) return;

    let bestDay = { date: sortedDates[0][0], tokens: sortedDates[0][1] };
    const monthTotals = new Map();
    let totalTokens = 0;

    let bestStreak = 0;
    let bestStart = sortedDates[0][0];
    let bestEnd = sortedDates[0][0];
    let runLen = 0;
    let runStart = sortedDates[0][0];
    let prevDate = null;

    for (const [date, tokens] of sortedDates) {
      totalTokens += tokens;
      if (tokens > bestDay.tokens) bestDay = { date, tokens };
      const month = date.slice(0, 7);
      monthTotals.set(month, (monthTotals.get(month) ?? 0) + tokens);

      if (prevDate && shiftDate(prevDate, 1) === date) {
        runLen += 1;
      } else {
        runLen = 1;
        runStart = date;
      }
      if (runLen > bestStreak || (runLen === bestStreak && date > bestEnd)) {
        bestStreak = runLen;
        bestStart = runStart;
        bestEnd = date;
      }
      prevDate = date;
    }

    const lastDate = sortedDates[sortedDates.length - 1][0];
    const currentStreak = lastDate === today || lastDate === yesterday ? runLen : 0;

    let bestMonth = { month: '', tokens: 0 };
    monthTotals.forEach((tokens, month) => {
      if (tokens > bestMonth.tokens) bestMonth = { month, tokens };
    });

    streaks.push({
      memberId,
      displayName: meta.displayName,
      manifesto: meta.manifesto,
      days: bestStreak,
      currentStreak,
      startDate: bestStart,
      endDate: bestEnd,
      totalTokens,
    });
    peakDays.push({
      memberId,
      displayName: meta.displayName,
      manifesto: meta.manifesto,
      tokens: bestDay.tokens,
      date: bestDay.date,
    });
    if (bestMonth.tokens > 0) {
      peakMonths.push({
        memberId,
        displayName: meta.displayName,
        manifesto: meta.manifesto,
        tokens: bestMonth.tokens,
        month: bestMonth.month,
      });
    }
  });

  streaks.sort((a, b) => b.days - a.days || b.currentStreak - a.currentStreak || b.totalTokens - a.totalTokens);
  peakDays.sort((a, b) => b.tokens - a.tokens || b.date.localeCompare(a.date));
  peakMonths.sort((a, b) => b.tokens - a.tokens || b.month.localeCompare(a.month));

  return {
    demoMode,
    participants: memberDaily.size,
    streak: streaks.slice(0, 50).map((row, idx) => ({ ...row, rank: idx + 1 })),
    peakDay: peakDays.slice(0, 50).map((row, idx) => ({ ...row, rank: idx + 1 })),
    peakMonth: peakMonths.slice(0, 50).map((row, idx) => ({ ...row, rank: idx + 1 })),
    updatedAt: latestTimestamp(allReports, nowTimestamp),
  };
}

function sumReports(reports) {
  return reports.reduce(
    (totals, report) => ({
      totalTokens: totals.totalTokens + reportTotal(report),
      directTokens: totals.directTokens + report.inputTokens + report.outputTokens,
      estimatedCost: totals.estimatedCost + reportCost(report),
    }),
    { totalTokens: 0, directTokens: 0, estimatedCost: 0 },
  );
}

function percentageBreakdown(values, totalTokens) {
  return sortedBreakdown(values).map((item) => ({
    ...item,
    percentage: totalTokens > 0 ? (item.tokens / totalTokens) * 100 : 0,
  }));
}

export function buildMemberStatsResponse(member, allReports, usageDays, usageRanking, nowTimestamp = Date.now()) {
  const today = shanghaiDate(nowTimestamp);
  const reports = allReports.filter((report) => report.memberId === member.id && report.reportDate <= today);
  const reportsByDate = new Map();
  const toolTotals = new Map();
  const modelTotals = new Map();

  reports.forEach((report) => {
    const tokens = reportTotal(report);
    reportsByDate.set(report.reportDate, [...(reportsByDate.get(report.reportDate) ?? []), report]);
    toolTotals.set(report.tool, (toolTotals.get(report.tool) ?? 0) + tokens);
    modelTotals.set(report.model, (modelTotals.get(report.model) ?? 0) + tokens);
  });

  const usageByDate = new Map();
  usageDays.forEach((day) => {
    if (!isCalendarDate(day.date) || day.date > today) return;
    const current = usageByDate.get(day.date) ?? { totalTokens: 0, directTokens: 0, estimatedCost: 0 };
    current.totalTokens += Math.max(0, day.totalTokens);
    current.directTokens += Math.max(0, day.directTokens);
    usageByDate.set(day.date, current);
  });
  reportsByDate.forEach((dateReports, date) => {
    const current = usageByDate.get(date);
    if (!current || current.totalTokens === 0) {
      usageByDate.set(date, sumReports(dateReports));
    }
  });

  const activeDates = [...usageByDate.entries()]
    .filter((entry) => entry[1].totalTokens > 0)
    .map((entry) => entry[0])
    .sort((left, right) => left.localeCompare(right));
  const startedOn = activeDates[0] ?? today;
  const days = Math.max(1, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${startedOn}T00:00:00Z`)) / DAY_MILLISECONDS) + 1);
  const daily = Array.from({ length: days }, (_v, index) => {
    const date = shiftDate(startedOn, index);
    const dateReports = reportsByDate.get(date) ?? [];
    const rTotals = sumReports(dateReports);
    const uTotals = usageByDate.get(date) ?? { totalTokens: 0, directTokens: 0, estimatedCost: 0 };
    const tools = new Map();
    dateReports.forEach((report) => {
      tools.set(report.tool, (tools.get(report.tool) ?? 0) + reportTotal(report));
    });
    return {
      date,
      totalTokens: uTotals.totalTokens,
      directTokens: uTotals.directTokens,
      estimatedCost: rTotals.estimatedCost,
      tools: sortedBreakdown(tools),
    };
  });

  const summary = daily.reduce(
    (totals, item) => ({
      totalTokens: totals.totalTokens + item.totalTokens,
      directTokens: totals.directTokens + item.directTokens,
      estimatedCost: totals.estimatedCost + item.estimatedCost,
    }),
    { totalTokens: 0, directTokens: 0, estimatedCost: 0 },
  );
  const peak = daily.reduce((current, item) => (!current || item.totalTokens > current.totalTokens ? item : current), null);

  const allTimeTotals = new Map();
  const usageMemberIds = new Set();
  usageRanking.forEach((row) => {
    if (!Number.isFinite(row.totalTokens) || row.totalTokens <= 0) return;
    allTimeTotals.set(row.memberId, { isDemo: row.isDemo, totalTokens: row.totalTokens });
    usageMemberIds.add(row.memberId);
  });
  allReports.forEach((report) => {
    if (report.reportDate > today || usageMemberIds.has(report.memberId)) return;
    const current = allTimeTotals.get(report.memberId) ?? { isDemo: report.isDemo, totalTokens: 0 };
    current.totalTokens += reportTotal(report);
    allTimeTotals.set(report.memberId, current);
  });

  const hasRealUsage = [...allTimeTotals.values()].some((item) => !item.isDemo && item.totalTokens > 0);
  const rankedMemberIds = [...allTimeTotals.entries()]
    .filter((entry) => entry[1].totalTokens > 0 && (hasRealUsage ? !entry[1].isDemo : entry[1].isDemo))
    .sort((left, right) => right[1].totalTokens - left[1].totalTokens || left[0].localeCompare(right[0]))
    .map((entry) => entry[0]);
  const rankIndex = rankedMemberIds.indexOf(member.id);
  const reportWindowTotal = sumReports(reports).totalTokens;

  return {
    member: {
      id: member.id,
      displayName: member.displayName,
      manifesto: member.manifesto,
      isDemo: Boolean(member.isDemo),
      joinedAt: member.joinedAt instanceof Date ? member.joinedAt.toISOString() : new Date(member.joinedAt).toISOString(),
    },
    range: 'all',
    days,
    rank: rankIndex >= 0 ? rankIndex + 1 : null,
    participants: rankedMemberIds.length,
    summary: {
      ...summary,
      todayTokens: usageByDate.get(today)?.totalTokens ?? 0,
      activeDays: daily.filter((item) => item.totalTokens > 0).length,
      peakTokens: peak?.totalTokens ?? 0,
      peakDate: peak && peak.totalTokens > 0 ? peak.date : null,
    },
    daily,
    tools: percentageBreakdown(toolTotals, reportWindowTotal),
    models: percentageBreakdown(modelTotals, reportWindowTotal),
    updatedAt: latestTimestamp(reports, member.updatedAt instanceof Date ? member.updatedAt.getTime() : Date.parse(member.updatedAt)),
  };
}

export function snapshotMatchesRows(expectedRows, storedRows) {
  if (expectedRows.length !== storedRows.length) return false;
  const storedByKey = new Map();
  storedRows.forEach((row) => {
    storedByKey.set(snapshotRowKey(row.reportDate, row.tool, row.model), row);
  });
  return expectedRows.every((expected) => {
    const stored = storedByKey.get(snapshotRowKey(expected.date, expected.tool, expected.model));
    return Boolean(
      stored
      && stored.inputTokens === expected.inputTokens
      && stored.outputTokens === expected.outputTokens
      && stored.cacheReadTokens === expected.cacheReadTokens
      && stored.cacheWriteTokens === expected.cacheWriteTokens,
    );
  });
}

export function preserveSnapshotHistory(incoming, previous, windowStart) {
  const history = previous
    .filter((row) => row.reportDate < windowStart)
    .map((row) => ({
      date: row.reportDate,
      tool: normalizeTool(row.tool),
      model: normalizeModel(row.model),
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheWriteTokens: row.cacheWriteTokens,
    }));
  return [...history, ...incoming];
}
