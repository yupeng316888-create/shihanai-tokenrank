const DAY_MILLISECONDS = 86_400_000;

export const VOYAGE_LEVELS = [
  { name: '岸边', threshold: 0, headline: '从岸边出发，下一次真实开工就是新的航程。' },
  { name: '航灯', threshold: 15, headline: '第一盏航灯已经点亮。' },
  { name: '潮声', threshold: 45, headline: '潮声已到，航程正在展开。' },
  { name: '初帆', threshold: 105, headline: '初帆升起，AI 正在成为稳定的工作方式。' },
  { name: '瓯江', threshold: 225, headline: '穿过瓯江，真实开工正在累积。' },
  { name: '破浪', threshold: 450, headline: '进入破浪，Token 是航迹，做成事情才是目的。' },
  { name: '新港', threshold: 900, headline: '新港已开，AI 正在接入日常工作。' },
  { name: '远洋', threshold: 1_800, headline: '抵达远洋，靠的是一次次真实开工。' },
  { name: '领潮', threshold: 3_600, headline: '成为领潮者，只和昨天的自己比较。' },
  { name: '星港', threshold: 7_200, headline: '星港点亮，这条 AI 航线仍在向前。' },
];

export const MILEAGE_SEALS = [
  { name: '微光印', threshold: 100_000 },
  { name: '火种印', threshold: 1_000_000 },
  { name: '潮汐印', threshold: 10_000_000 },
  { name: '瓯江印', threshold: 100_000_000 },
  { name: '出海印', threshold: 1_000_000_000 },
  { name: '远洋印', threshold: 10_000_000_000 },
  { name: '星潮印', threshold: 100_000_000_000 },
  { name: '天际印', threshold: 1_000_000_000_000 },
];

export function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function dateTimestamp(value) {
  if (!isCalendarDate(value)) {
    throw new RangeError(`无效日期：${value}`);
  }
  return Date.parse(`${value}T00:00:00Z`);
}

function shiftDateLocal(date, days) {
  return new Date(dateTimestamp(date) + days * DAY_MILLISECONDS).toISOString().slice(0, 10);
}

export function shanghaiToday(timestamp = Date.now()) {
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .formatToParts(new Date(timestamp))
    .forEach((part) => {
      if (part.type === 'year' || part.type === 'month' || part.type === 'day') {
        parts[part.type] = part.value;
      }
    });
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function tokenCount(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value));
}

function addTokens(left, right) {
  return Math.min(Number.MAX_SAFE_INTEGER, left + right);
}

function dailyVoyagePoints(directTokens) {
  if (directTokens < 10_000) return 0;
  if (directTokens < 100_000) return 9;
  if (directTokens < 1_000_000) return 11;
  if (directTokens < 10_000_000) return 13;
  return 15;
}

function percentage(value, target) {
  if (target <= 0) return 0;
  return Math.min(100, Math.round((value / target) * 1_000) / 10);
}

function buildLevel(points) {
  let levelIndex = 0;
  VOYAGE_LEVELS.forEach((level, index) => {
    if (points >= level.threshold) levelIndex = index;
  });

  const current = VOYAGE_LEVELS[levelIndex];
  const next = VOYAGE_LEVELS[levelIndex + 1];
  const progressPercentage = next
    ? percentage(points - current.threshold, next.threshold - current.threshold)
    : 100;

  return {
    level: levelIndex,
    name: current.name,
    points,
    currentThreshold: current.threshold,
    nextThreshold: next?.threshold ?? null,
    nextName: next?.name ?? null,
    progressPercentage,
    pointsToNext: next ? Math.max(0, next.threshold - points) : 0,
  };
}

function goalPeriodDays(startedOn, endsOn) {
  const days = Math.round((dateTimestamp(endsOn) - dateTimestamp(startedOn)) / DAY_MILLISECONDS) + 1;
  if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
    throw new RangeError('航程目标周期必须在 1 到 365 天之间');
  }
  return days;
}

function goalEncouragement(currentTokens, targetTokens, todayTokens, dailyTargetTokens, onTrack, ended) {
  if (currentTokens >= targetTokens && targetTokens > 0) return '目标已抵达，这一程你把答案跑出来了。';
  if (ended) return '这一程已结束，带着真实节奏开启下一程。';
  if (currentTokens === 0) return '航程刚开始，先完成一次真实开工。';
  if (todayTokens >= dailyTargetTokens) return '今日目标已拿下，收工也可以，继续破浪也可以。';
  if (onTrack) return '节奏稳稳在线，今天再留下一段真实航迹。';
  return '今天还没掉队，开工一次就是向前一次。';
}

function buildGoal(goal, directTokensByDate, today) {
  if (!goal) return null;
  const periodDays = goalPeriodDays(goal.startedOn, goal.endsOn);
  const targetTokens = tokenCount(goal.targetTokens);
  const dailyTargetTokens = Math.max(1, Math.ceil(targetTokens / periodDays));
  const effectiveEnd = goal.endsOn < today ? goal.endsOn : today;
  let currentTokens = 0;
  let completedDays = 0;
  if (effectiveEnd >= goal.startedOn) {
    directTokensByDate.forEach((tokens, date) => {
      if (date >= goal.startedOn && date <= effectiveEnd) {
        currentTokens = addTokens(currentTokens, tokens);
        if (tokens >= dailyTargetTokens) completedDays += 1;
      }
    });
  }

  const elapsedDays = effectiveEnd >= goal.startedOn
    ? Math.min(periodDays, Math.round((dateTimestamp(effectiveEnd) - dateTimestamp(goal.startedOn)) / DAY_MILLISECONDS) + 1)
    : 0;
  const todayTokens = today >= goal.startedOn && today <= goal.endsOn
    ? directTokensByDate.get(today) ?? 0
    : 0;
  const onTrack = elapsedDays === 0 || currentTokens >= dailyTargetTokens * elapsedDays;
  const reached = targetTokens > 0 && currentTokens >= targetTokens;
  return {
    targetTokens,
    dailyTargetTokens,
    currentTokens,
    todayTokens,
    periodDays,
    elapsedDays,
    remainingDays: Math.max(0, periodDays - elapsedDays),
    completedDays,
    onTrack,
    startedOn: goal.startedOn,
    endsOn: goal.endsOn,
    percentage: percentage(currentTokens, targetTokens),
    reached,
    encouragement: goalEncouragement(currentTokens, targetTokens, todayTokens, dailyTargetTokens, onTrack, today > goal.endsOn),
  };
}

export function buildMemberVoyageProgress(days, goal, today = shanghaiToday(), activeSince = null) {
  dateTimestamp(today);
  const directTokensByDate = new Map();
  const totalTokensByDate = new Map();
  const activeStart = activeSince && isCalendarDate(activeSince) ? activeSince : null;

  days.forEach((day) => {
    if (!day || !isCalendarDate(day.date) || day.date > today) return;
    const directTokens = tokenCount(day.directTokens);
    directTokensByDate.set(day.date, addTokens(directTokensByDate.get(day.date) ?? 0, directTokens));
    totalTokensByDate.set(day.date, addTokens(totalTokensByDate.get(day.date) ?? 0, tokenCount(day.totalTokens)));
  });

  const sevenDayStart = shiftDateLocal(today, -6);
  let lifetimeTotalTokens = 0;
  let lifetimeDirectTokens = 0;
  let lifetimeActiveDays = 0;
  let voyagePoints = 0;
  let sevenDayDirectTokens = 0;
  let sevenDayActiveDays = 0;

  directTokensByDate.forEach((directTokens, date) => {
    lifetimeDirectTokens = addTokens(lifetimeDirectTokens, directTokens);
    const totalTokens = totalTokensByDate.get(date) ?? directTokens;
    lifetimeTotalTokens = addTokens(lifetimeTotalTokens, totalTokens);
    const isActiveVoyageDate = !activeStart || date >= activeStart;
    if (isActiveVoyageDate && totalTokens > 0) lifetimeActiveDays += 1;
    if (isActiveVoyageDate) voyagePoints += dailyVoyagePoints(directTokens);

    if (date >= sevenDayStart && date <= today) {
      sevenDayDirectTokens = addTokens(sevenDayDirectTokens, directTokens);
      if (isActiveVoyageDate && totalTokens > 0) sevenDayActiveDays += 1;
    }
  });

  const level = buildLevel(voyagePoints);
  const mileageSeals = MILEAGE_SEALS.map((seal) => ({
    name: seal.name,
    threshold: seal.threshold,
    earned: lifetimeTotalTokens >= seal.threshold,
  }));

  return {
    lifetimeTotalTokens,
    lifetimeDirectTokens,
    lifetimeActiveDays,
    voyagePoints,
    sevenDayDirectTokens,
    sevenDayActiveDays,
    level,
    mileageSeals,
    nextSeal: mileageSeals.find((seal) => !seal.earned) ?? null,
    goal: buildGoal(goal, directTokensByDate, today),
    shareHeadline: VOYAGE_LEVELS[level.level].headline,
  };
}
