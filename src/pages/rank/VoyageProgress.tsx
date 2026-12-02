import React, { useMemo, useState } from 'react';
import { getRankApiErrorMessage, setMemberGoal } from '@/api/rank';
import type { RankIdentity } from './RankDialogs';
import { formatTokens } from './rank-utils';
import type { MemberStatsResponse, MemberVoyageProgress, MileageSealProgress } from '@shared/api.interface';

interface VoyageProgressProps {
  data: MemberStatsResponse;
  identity: RankIdentity | null;
  onProgressChange: (progress: MemberVoyageProgress) => void;
  onShare: () => void;
  onNotice: (text: string) => void;
}

interface DailyTargetPreset {
  key: 'easy' | 'steady' | 'sprint';
  name: string;
  multiplier: number;
  dailyTargetTokens: number;
}

const MINIMUM_GOAL_BASE = 100_000;
const MAXIMUM_GOAL_TARGET = 1_000_000_000_000_000;

const DAILY_TARGET_PRESET_DEFINITIONS: ReadonlyArray<Pick<DailyTargetPreset, 'key' | 'name' | 'multiplier'>> = [
  { key: 'easy', name: '轻装出发', multiplier: 0.8 },
  { key: 'steady', name: '保持节奏', multiplier: 1 },
  { key: 'sprint', name: '破浪冲刺', multiplier: 1.2 },
];

const DURATION_PRESETS: readonly number[] = [7, 10, 21, 30];

const clampPercentage = (value: number): number =>
  Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));

const friendlyRoundUp = (value: number): number => {
  const safeValue = Math.min(MAXIMUM_GOAL_TARGET, Math.max(MINIMUM_GOAL_BASE, value));
  const magnitude = 10 ** Math.floor(Math.log10(safeValue));
  const step = Math.max(10_000, magnitude / 10);
  return Math.min(MAXIMUM_GOAL_TARGET, Math.ceil(safeValue / step) * step);
};

const parseTokenAmount = (value: string): number | null => {
  const normalized = value.trim().replace(/[,，\s]/g, '').replace(/tokens?/gi, '');
  const match = normalized.match(/^(\d+(?:[.]\d+)?)(万|亿)?$/u);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2] ?? '';
  const multiplier = unit === '亿' ? 100_000_000 : unit === '万' ? 10_000 : 1;
  const result = Math.round(amount * multiplier);
  return Number.isSafeInteger(result) ? result : null;
};

export const VoyageProgress: React.FC<VoyageProgressProps> = ({
  data,
  identity,
  onProgressChange,
  onShare,
  onNotice,
}) => {
  const { progress } = data;
  const suggestedDailyTarget = friendlyRoundUp(Math.max(progress.sevenDayDirectTokens / 7, MINIMUM_GOAL_BASE));
  const [periodInput, setPeriodInput] = useState(String(progress.goal?.periodDays ?? 7));
  const [dailyTargetInput, setDailyTargetInput] = useState(String(progress.goal?.dailyTargetTokens ?? suggestedDailyTarget));
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalError, setGoalError] = useState('');
  const isOwner = identity?.memberId === data.member.id;

  const dailyTargetPresets: DailyTargetPreset[] = useMemo(
    () =>
      DAILY_TARGET_PRESET_DEFINITIONS.map((preset) => ({
        ...preset,
        dailyTargetTokens: friendlyRoundUp(suggestedDailyTarget * preset.multiplier),
      })),
    [suggestedDailyTarget],
  );

  const saveGoal = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!identity || identity.memberId !== data.member.id || savingGoal) return;

    const periodDays = Number(periodInput);
    const dailyTargetTokens = parseTokenAmount(dailyTargetInput);
    if (!Number.isSafeInteger(periodDays) || periodDays < 1 || periodDays > 365) {
      setGoalError('挑战天数请填 1 到 365 之间的整数');
      return;
    }
    if (dailyTargetTokens === null || dailyTargetTokens < 10_000 || dailyTargetTokens * periodDays > MAXIMUM_GOAL_TARGET) {
      setGoalError('每日目标可填数字、“万”或“亿”，且不能低于 1 万 Token');
      return;
    }

    setSavingGoal(true);
    setGoalError('');
    try {
      const response = await setMemberGoal(data.member.id, {
        apiKey: identity.apiKey,
        dailyTargetTokens,
        periodDays,
      });
      onProgressChange(response.progress);
      onNotice(`新航程已开启：${periodDays} 天，每天 ${formatTokens(dailyTargetTokens)} Token`);
    } catch (caught) {
      setGoalError(getRankApiErrorMessage(caught, '目标设置失败，请稍后重试'));
    } finally {
      setSavingGoal(false);
    }
  };

  const levelProgress = clampPercentage(progress.level.progressPercentage);
  const nextSealRemaining = progress.nextSeal
    ? Math.max(0, progress.nextSeal.threshold - progress.lifetimeTotalTokens)
    : null;

  return (
    <section className="voyage-progress-card" aria-labelledby="voyage-progress-title">
      <header className="voyage-progress-header">
        <div className="voyage-progress-heading">
          <p className="voyage-progress-kicker">PERSONAL VOYAGE</p>
          <h2 id="voyage-progress-title">瓯越航程</h2>
          <p className="voyage-progress-headline">{progress.shareHeadline}</p>
        </div>
        <div className="voyage-progress-level-badge">
          <span className="voyage-progress-level-label">当前等级</span>
          <strong className="voyage-progress-level-name">{progress.level.name}</strong>
          <small className="voyage-progress-level-number">等级 {progress.level.level}</small>
        </div>
      </header>

      <div className="voyage-progress-level-panel">
        <div className="voyage-progress-level-summary">
          <span className="voyage-progress-points-label">航程点数</span>
          <strong className="voyage-progress-points-value">
            {new Intl.NumberFormat('zh-CN').format(progress.voyagePoints)}
          </strong>
          <small className="voyage-progress-next-level">
            {progress.level.nextName ? `距「${progress.level.nextName}」还差 ${progress.level.pointsToNext} 点` : '已抵达当前最高等级'}
          </small>
        </div>
        <progress
          className="voyage-progress-level-meter"
          max={100}
          value={levelProgress}
          aria-label={progress.level.nextName ? `前往${progress.level.nextName}的进度 ${levelProgress}%` : '已抵达当前最高等级'}
        />
      </div>

      <dl className="voyage-progress-stats">
        <div className="voyage-progress-stat">
          <dt className="voyage-progress-stat-label">航程累计直消</dt>
          <dd className="voyage-progress-stat-value">
            {formatTokens(progress.lifetimeDirectTokens)}
            <small className="voyage-progress-stat-unit"> Token</small>
          </dd>
        </div>
        <div className="voyage-progress-stat">
          <dt className="voyage-progress-stat-label">航程活跃天</dt>
          <dd className="voyage-progress-stat-value">
            {progress.lifetimeActiveDays}
            <small className="voyage-progress-stat-unit"> 天</small>
          </dd>
        </div>
        <div className="voyage-progress-stat">
          <dt className="voyage-progress-stat-label">近 7 天直消</dt>
          <dd className="voyage-progress-stat-value">
            {formatTokens(progress.sevenDayDirectTokens)}
            <small className="voyage-progress-stat-unit"> Token</small>
          </dd>
        </div>
        <div className="voyage-progress-stat">
          <dt className="voyage-progress-stat-label">近 7 天活跃天</dt>
          <dd className="voyage-progress-stat-value">
            {progress.sevenDayActiveDays}
            <small className="voyage-progress-stat-unit"> 天</small>
          </dd>
        </div>
      </dl>

      <section className="voyage-progress-seals" aria-labelledby="voyage-progress-seals-title">
        <div className="voyage-progress-section-heading">
          <div className="voyage-progress-section-copy">
            <h3 id="voyage-progress-seals-title">里程印</h3>
            <p>里程印按含缓存总量计算，包含输入、输出与缓存读写。</p>
          </div>
          <span className="voyage-progress-seal-count">
            {progress.mileageSeals.filter((seal: MileageSealProgress) => seal.earned).length} / {progress.mileageSeals.length}
          </span>
        </div>
        <ul className="voyage-progress-seal-list">
          {progress.mileageSeals.map((seal) => (
            <li
              className={seal.earned ? 'voyage-progress-seal voyage-progress-seal-earned' : 'voyage-progress-seal voyage-progress-seal-pending'}
              key={seal.name}
            >
              <span className="voyage-progress-seal-mark" aria-hidden="true">{seal.earned ? '已得' : '待取'}</span>
              <strong className="voyage-progress-seal-name">{seal.name}</strong>
              <small className="voyage-progress-seal-threshold">{formatTokens(seal.threshold)} Token</small>
            </li>
          ))}
        </ul>
        <div className="voyage-progress-next-seal">
          <span className="voyage-progress-next-seal-label">下一枚印</span>
          {progress.nextSeal && nextSealRemaining !== null ? (
            <p className="voyage-progress-next-seal-copy">
              <strong>{progress.nextSeal.name}</strong>
              <span>还差 {formatTokens(nextSealRemaining)} 含缓存 Token · 目标里程 {formatTokens(progress.nextSeal.threshold)} Token</span>
            </p>
          ) : (
            <p className="voyage-progress-next-seal-copy">
              <strong>全部里程印已获得</strong>
              <span>继续留下你的真实航迹。</span>
            </p>
          )}
        </div>
      </section>

      {progress.goal && (
        <section className="voyage-progress-goal" aria-labelledby="voyage-progress-goal-title">
          <div className="voyage-progress-section-heading">
            <div className="voyage-progress-section-copy">
              <h3 id="voyage-progress-goal-title">当前目标</h3>
              <p>
                {progress.goal.startedOn} 至 {progress.goal.endsOn} · {progress.goal.periodDays} 天挑战，每天直消 {formatTokens(progress.goal.dailyTargetTokens)} Token
              </p>
            </div>
            <strong className="voyage-progress-goal-percentage">
              {clampPercentage(progress.goal.percentage).toFixed(Number.isInteger(progress.goal.percentage) ? 0 : 1)}%
            </strong>
          </div>
          <div className="voyage-progress-goal-numbers">
            <span className="voyage-progress-goal-current">{formatTokens(progress.goal.currentTokens)} Token</span>
            <span className="voyage-progress-goal-target">目标 {formatTokens(progress.goal.targetTokens)} Token</span>
          </div>
          <progress
            className="voyage-progress-goal-meter"
            max={100}
            value={clampPercentage(progress.goal.percentage)}
            aria-label={`当前目标进度 ${clampPercentage(progress.goal.percentage)}%`}
          />
          <dl className="voyage-progress-goal-daily">
            <div>
              <dt>今日进度</dt>
              <dd>{formatTokens(progress.goal.todayTokens)} / {formatTokens(progress.goal.dailyTargetTokens)}</dd>
            </div>
            <div>
              <dt>已达标</dt>
              <dd>{progress.goal.completedDays} / {progress.goal.elapsedDays} 天</dd>
            </div>
            <div>
              <dt>剩余航程</dt>
              <dd>{progress.goal.remainingDays} 天</dd>
            </div>
          </dl>
          <p className="voyage-progress-goal-encouragement">{progress.goal.encouragement}</p>
        </section>
      )}

      {isOwner && (
        <section className="voyage-progress-goal-settings" aria-labelledby="voyage-progress-set-goal-title">
          <div className="voyage-progress-section-copy">
            <h3 id="voyage-progress-set-goal-title">发起我的自我挑战</h3>
            <p>你来定挑战几天、每天用多少。保存后从今天重新起航。</p>
          </div>
          <form className="voyage-progress-challenge-form" onSubmit={(event) => void saveGoal(event)}>
            <label className="voyage-progress-field">
              <span>挑战天数</span>
              <input
                data-slot="input"
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                step={1}
                value={periodInput}
                disabled={savingGoal}
                onChange={(event) => setPeriodInput(event.target.value)}
              />
              <small>可自定义 1–365 天</small>
            </label>
            <label className="voyage-progress-field">
              <span>每日直消目标</span>
              <input
                data-slot="input"
                type="text"
                inputMode="decimal"
                value={dailyTargetInput}
                disabled={savingGoal}
                placeholder="例如 1000万或 1.2亿"
                onChange={(event) => setDailyTargetInput(event.target.value)}
              />
              <small>按输入 + 输出计算，不含缓存</small>
            </label>
            <button className="voyage-progress-challenge-submit" type="submit" disabled={savingGoal}>
              {savingGoal ? '正在开启…' : '开启这段航程'}
            </button>
          </form>
          <div className="voyage-progress-quick-settings">
            <div className="voyage-progress-quick-group">
              <span>快速选天数</span>
              <div>
                {DURATION_PRESETS.map((days) => (
                  <button type="button" key={days} disabled={savingGoal} onClick={() => setPeriodInput(String(days))}>
                    {days} 天
                  </button>
                ))}
              </div>
            </div>
            <div className="voyage-progress-quick-group">
              <span>根据近 7 天节奏建议</span>
              <div>
                {dailyTargetPresets.map((preset) => (
                  <button
                    type="button"
                    key={preset.key}
                    disabled={savingGoal}
                    onClick={() => setDailyTargetInput(String(preset.dailyTargetTokens))}
                  >
                    {preset.name} · {formatTokens(preset.dailyTargetTokens)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {goalError && <p className="voyage-progress-goal-error" role="alert">{goalError}</p>}
        </section>
      )}

      <footer className="voyage-progress-footer">
        <button className="voyage-progress-share" type="button" onClick={onShare}>
          生成我的航程战报
        </button>
      </footer>
    </section>
  );
};
