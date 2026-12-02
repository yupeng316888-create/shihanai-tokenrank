import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  InsightRow,
  OverviewResponse,
  RankMetric,
  RecordsResponse,
} from '@shared/api.interface';
import { avatarTone, formatMetricValue, formatTokens, initials, shortDate } from './rank-utils';

export const OuyueIndexBar: React.FC<{ overview: OverviewResponse | null }> = ({ overview }) => {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  if (!overview) return null;
  const maxDaily = Math.max(...overview.dailySeries.map((d) => d.totalTokens), 1);

  return (
    <section className="ouyue-index wrap" aria-label="瓯越算力指数">
      <div className="ouyue-index-head">
        <p className="section-kicker">OUYUE AI INDEX · 瓯越算力指数</p>
        <div className="ouyue-index-metrics">
          <div>
            <span>全榜累计消耗</span>
            <strong>
              {formatTokens(overview.totalCumulativeTokens)}
              <small> tokens</small>
            </strong>
          </div>
          <div>
            <span>今日全员消耗</span>
            <strong>
              {formatTokens(overview.todayTokens)}
              <small> tokens</small>
            </strong>
          </div>
          <div>
            <span>活跃实干家</span>
            <strong>
              {overview.todayParticipants}
              <small> 今日 / {overview.totalMembers} 累计</small>
            </strong>
          </div>
        </div>
      </div>
      <div className="ouyue-index-chart" aria-label="近 30 天全榜算力趋势">
        <div className="ouyue-spark-bars" onMouseLeave={() => setActiveIdx(null)}>
          {overview.dailySeries.map((item, idx) => {
            const isToday = idx === overview.dailySeries.length - 1;
            const pct = item.totalTokens > 0 ? Math.max(8, (item.totalTokens / maxDaily) * 100) : 3;
            const amountLabel = formatTokens(item.totalTokens);
            const active = activeIdx === idx;
            return (
              <button
                key={item.date}
                type="button"
                className={`ouyue-spark-slot${active ? ' active' : ''}`}
                aria-label={`${shortDate(item.date)} ${amountLabel}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onFocus={() => setActiveIdx(idx)}
                onBlur={() => setActiveIdx((cur) => (cur === idx ? null : cur))}
              >
                {active && (
                  <span className="ouyue-spark-tip" role="tooltip">
                    {amountLabel}
                  </span>
                )}
                <i
                  aria-hidden="true"
                  className={`ouyue-spark-bar${isToday ? ' today' : ''}${item.totalTokens === 0 ? ' zero' : ''}`}
                  style={{ height: `${pct}%` }}
                />
              </button>
            );
          })}
        </div>
        <div className="ouyue-spark-caption">
          <span>近 30 天日均 {formatTokens(overview.avgDaily30d)}</span>
          <span>{shortDate(overview.dailySeries[0]?.date ?? overview.today)} — 今天</span>
        </div>
      </div>
    </section>
  );
};

interface InsightsBoardProps {
  kind: 'tools' | 'models';
  rows: InsightRow[];
  metric: RankMetric;
  loading: boolean;
  error: string;
  onRetry: () => void;
  onSelectTool?: (toolName: string) => void;
}

export const InsightsBoard: React.FC<InsightsBoardProps> = ({
  kind,
  rows,
  metric,
  loading,
  error,
  onRetry,
  onSelectTool,
}) => {
  if (loading) {
    return (
      <div className="loading-list" aria-label="榜单加载中" aria-busy="true">
        {[1, 2, 3, 4].map((item) => (
          <div key={item}>
            <i />
            <span />
            <b />
          </div>
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div className="empty-state rank-error-state" role="alert">
        <span>○</span>
        <h3>{kind === 'tools' ? '工具榜' : '模型榜'}暂时没有加载出来</h3>
        <p>{error}</p>
        <button className="primary-button compact" type="button" onClick={onRetry}>
          重新加载
        </button>
      </div>
    );
  }
  if (!rows.length) {
    return (
      <div className="empty-state">
        <span>○</span>
        <h3>这个时间段还没有{kind === 'tools' ? '工具' : '模型'}记录</h3>
        <p>切换时间范围（如近 7 天或近 30 天）试试看。</p>
      </div>
    );
  }

  return (
    <div className="insight-table">
      <div className="insight-head">
        <span>排名 / {kind === 'tools' ? 'AI 工具' : '模型名称'}</span>
        <span>占比分布</span>
        <span>使用人数</span>
        <span>{metric === 'cost' ? '估算费用' : 'Token 用量'}</span>
      </div>
      {rows.map((row, idx) => (
        <div className="insight-row" key={row.name}>
          <div className="insight-name">
            <b>{String(row.rank).padStart(2, '0')}</b>
            {kind === 'tools' && onSelectTool ? (
              <button
                type="button"
                className="insight-name-btn"
                onClick={() => onSelectTool(row.name)}
                title={`按 ${row.name} 筛选个人榜`}
              >
                <strong>{row.name}</strong>
                <small>点击看该工具排名 →</small>
              </button>
            ) : (
              <div>
                <strong>{row.name}</strong>
                <small>{row.percentage.toFixed(1)}% 份额</small>
              </div>
            )}
          </div>
          <div className="insight-bar-cell">
            <div className="insight-bar-track">
              <i style={{ width: `${Math.max(2, row.percentage)}%` }} data-tone={idx % 4} />
            </div>
            <span>{row.percentage.toFixed(1)}%</span>
          </div>
          <div className="insight-users">{row.participants} 人</div>
          <div className="insight-score">
            <strong>{formatMetricValue(row.value, metric)}</strong>
            <small>
              {metric === 'cost'
                ? `${formatTokens(row.totalTokens)} tokens`
                : `≈ $${row.estimatedCost.toFixed(2)}`}
            </small>
          </div>
        </div>
      ))}
    </div>
  );
};

type RecordSubTab = 'streak' | 'peakDay' | 'peakMonth';

interface RecordsBoardProps {
  data: RecordsResponse | null;
  loading: boolean;
  error: string;
  search: string;
  onRetry: () => void;
}

export const RecordsBoard: React.FC<RecordsBoardProps> = ({
  data,
  loading,
  error,
  search,
  onRetry,
}) => {
  const [subTab, setSubTab] = useState<RecordSubTab>('streak');

  if (loading) {
    return (
      <div className="loading-list" aria-label="纪录榜加载中" aria-busy="true">
        {[1, 2, 3, 4].map((item) => (
          <div key={item}>
            <i />
            <span />
            <b />
          </div>
        ))}
      </div>
    );
  }
  if (error || !data) {
    return (
      <div className="empty-state rank-error-state" role="alert">
        <span>○</span>
        <h3>纪录榜暂时没有加载出来</h3>
        <p>{error || '请稍后重试'}</p>
        <button className="primary-button compact" type="button" onClick={onRetry}>
          重新加载
        </button>
      </div>
    );
  }

  return (
    <div className="records-board">
      <div className="records-toolbar">
        <div className="metric-tabs" role="tablist" aria-label="纪录类型">
          {(
            [
              ['streak', '连续活跃'],
              ['peakDay', '单日纪录'],
              ['peakMonth', '单月纪录'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={subTab === value ? 'active' : ''}
              aria-selected={subTab === value}
              onClick={() => setSubTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="records-hint">
          {subTab === 'streak'
            ? '只要每天真实使用 AI 并同步，就能延续连胜纪录；新手也能凭坚持上榜。'
            : subTab === 'peakDay'
              ? '历史单日最高 Token 消耗纪录（含缓存）。'
              : '历史单自然月最高 Token 消耗纪录（含缓存）。'}
        </p>
      </div>

      {subTab === 'streak' && (
        <div className="rank-table">
          <div className="rank-head">
            <span>排名 / 使用者</span>
            <span>连胜区间</span>
            <span>最长连续活跃</span>
          </div>
          {data.streak.map((row, index) => (
            <Link
              key={row.memberId}
              className="rank-row"
              to={{ pathname: `/member/${encodeURIComponent(row.memberId)}`, search }}
            >
              <div className="rank-person">
                <b>{String(row.rank).padStart(2, '0')}</b>
                <div className={`avatar ${avatarTone(index)}`}>{initials(row.displayName)}</div>
                <div>
                  <strong>{row.displayName}</strong>
                  <small>{row.manifesto}</small>
                </div>
              </div>
              <div className="rank-tools">
                <span>
                  {shortDate(row.startDate)} – {shortDate(row.endDate)}
                </span>
                {row.currentStreak > 0 && (
                  <span className="streak-live-tag">当前连胜 {row.currentStreak} 天</span>
                )}
              </div>
              <div className="rank-score">
                <strong>
                  {row.days}
                  <small> 天</small>
                </strong>
                <small>累计 {formatTokens(row.totalTokens)}</small>
              </div>
            </Link>
          ))}
        </div>
      )}

      {subTab === 'peakDay' && (
        <div className="rank-table">
          <div className="rank-head">
            <span>排名 / 使用者</span>
            <span>达成日期</span>
            <span>单日最高用量</span>
          </div>
          {data.peakDay.map((row, index) => (
            <Link
              key={row.memberId}
              className="rank-row"
              to={{ pathname: `/member/${encodeURIComponent(row.memberId)}`, search }}
            >
              <div className="rank-person">
                <b>{String(row.rank).padStart(2, '0')}</b>
                <div className={`avatar ${avatarTone(index)}`}>{initials(row.displayName)}</div>
                <div>
                  <strong>{row.displayName}</strong>
                  <small>{row.manifesto}</small>
                </div>
              </div>
              <div className="rank-tools">
                <span>{row.date}</span>
              </div>
              <div className="rank-score">
                <strong>
                  {formatTokens(row.tokens)}
                  <small> tokens</small>
                </strong>
                <small>单日峰值</small>
              </div>
            </Link>
          ))}
        </div>
      )}

      {subTab === 'peakMonth' && (
        <div className="rank-table">
          <div className="rank-head">
            <span>排名 / 使用者</span>
            <span>达成月份</span>
            <span>单月最高用量</span>
          </div>
          {data.peakMonth.map((row, index) => (
            <Link
              key={row.memberId}
              className="rank-row"
              to={{ pathname: `/member/${encodeURIComponent(row.memberId)}`, search }}
            >
              <div className="rank-person">
                <b>{String(row.rank).padStart(2, '0')}</b>
                <div className={`avatar ${avatarTone(index)}`}>{initials(row.displayName)}</div>
                <div>
                  <strong>{row.displayName}</strong>
                  <small>{row.manifesto}</small>
                </div>
              </div>
              <div className="rank-tools">
                <span>{row.month}</span>
              </div>
              <div className="rank-score">
                <strong>
                  {formatTokens(row.tokens)}
                  <small> tokens</small>
                </strong>
                <small>单月峰值</small>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};
