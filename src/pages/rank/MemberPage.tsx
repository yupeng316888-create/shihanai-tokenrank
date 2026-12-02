import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { getMemberStats, getRankApiErrorMessage } from '@/api/rank';
import { SiteFooter, SiteTopbar } from '@/components/SiteChrome';
import { ConnectModal, JoinModal, RecoveryModal, RulesModal, type RankIdentity, type RankModal } from './RankDialogs';
import { clearRankIdentity, writeRankIdentity } from './rank-identity';
import { buildPublicShareUrl, formatTokens, initials, isInvalidMemberRouteParam, shortDate } from './rank-utils';
import { ShareCardDialog } from './ShareCardDialog';
import { ShareFallback } from './ShareFallback';
import { VoyageProgress } from './VoyageProgress';
import type {
  MemberDailyStats,
  MemberPercentageBreakdown,
  MemberStatsResponse,
  MemberVoyageProgress,
} from '@shared/api.interface';

const Stat: React.FC<{ label: string; value: string; suffix?: string; accent?: boolean }> = ({
  label,
  value,
  suffix,
  accent = false,
}) => (
  <div className={accent ? 'accent' : ''}>
    <span>{label}</span>
    <strong>{value}</strong>
    {suffix && <small>{suffix}</small>}
  </div>
);

const HistoryChart: React.FC<{ data: MemberStatsResponse }> = ({ data }) => {
  const chartDaily = data.daily.slice(-30);
  const max = Math.max(...chartDaily.map((item) => item.totalTokens), 1);
  const chartTotal = chartDaily.reduce((total, item) => total + item.totalTokens, 0);
  const average = chartTotal / Math.max(chartDaily.length, 1);
  const peak = chartDaily.reduce<MemberDailyStats | undefined>(
    (current, item) => (!current || item.totalTokens > current.totalTokens ? item : current),
    undefined,
  );

  return (
    <section className="history-card">
      <div className="card-heading">
        <div>
          <h3>每日趋势</h3>
          <p>
            近 30 天最高 {formatTokens(peak?.totalTokens ?? 0)}
            {peak?.date ? ` · ${shortDate(peak.date)}` : ''}
          </p>
        </div>
        <span>近 30 天日均 {formatTokens(average)}</span>
      </div>
      <div className="history-chart" aria-label="最近 30 天 Token 每日使用趋势">
        <div className="history-chart-track" style={{ width: `max(100%, ${Math.max(chartDaily.length, 1) * 12}px)` }}>
          <div className="chart-grid" aria-hidden="true">
            <i /><i /><i /><i />
          </div>
          <div className="bars" style={{ gridTemplateColumns: `repeat(${Math.max(chartDaily.length, 1)}, minmax(5px, 1fr))` }}>
            {chartDaily.map((item, index) => {
              const tooltipId = `daily-token-${index}`;
              const label = `${shortDate(item.date)}，${formatTokens(item.totalTokens)} Token`;
              return (
                <button
                  type="button"
                  className="bar-slot"
                  key={item.date}
                  aria-label={label}
                  aria-describedby={tooltipId}
                  title={label}
                >
                  <i
                    aria-hidden="true"
                    style={{ height: item.totalTokens ? `${Math.max(4, (item.totalTokens / max) * 100)}%` : '2px' }}
                    className={item.date === chartDaily.at(-1)?.date ? 'today' : ''}
                  />
                  <span className="chart-tooltip" role="tooltip" id={tooltipId}>
                    <b>{shortDate(item.date)}</b>
                    <strong>{formatTokens(item.totalTokens)} Token</strong>
                    <small>估算 ${item.estimatedCost.toFixed(2)}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="chart-axis">
        <span>{chartDaily[0]?.date ?? '—'}</span>
        <span>最近 30 天 · {chartDaily.at(-1)?.date ?? '—'}</span>
      </div>
    </section>
  );
};

const relativeSyncLabel = (value: string): string => {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '时间未知';
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000));
  if (elapsedMinutes < 1) return '刚刚';
  if (elapsedMinutes < 60) return `${elapsedMinutes} 分钟前`;
  if (elapsedMinutes < 1_440) return `${Math.floor(elapsedMinutes / 60)} 小时前`;
  return new Date(timestamp).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const ProfileSummary: React.FC<{ data: MemberStatsResponse }> = ({ data }) => {
  const today = data.daily.at(-1);
  const todayTokens = today?.totalTokens ?? data.summary.todayTokens;
  const todayCost = today?.estimatedCost ?? 0;

  return (
    <section className="profile-summary-card">
      <div className="profile-stats">
        <Stat label="累计用量" value={formatTokens(data.summary.totalTokens)} suffix="Token" accent />
        <Stat label="开工天数" value={`${data.summary.activeDays} 天`} />
        <Stat label="今日数据" value={formatTokens(todayTokens)} suffix={`${today?.date ?? '—'} · ≈ $${todayCost.toFixed(2)}`} />
        <Stat label="近期估算费用" value={`$${data.summary.estimatedCost.toFixed(2)}`} suffix="仅供参考" />
      </div>
      <div className="profile-summary-sync">
        <span><i aria-hidden="true" />最近同步 {relativeSyncLabel(data.updatedAt)}</span>
      </div>
    </section>
  );
};

const Breakdown: React.FC<{ title: string; rows: MemberPercentageBreakdown[]; empty: string }> = ({
  title,
  rows,
  empty,
}) => {
  const visibleRows = useMemo(() => rows.slice(0, 8), [rows]);
  return (
    <section className="breakdown-card">
      <div className="card-heading">
        <h3>{title}</h3>
        <span>{rows.length} 项</span>
      </div>
      {visibleRows.length ? (
        <div className="breakdown-list">
          {visibleRows.map((item, index) => (
            <div className="breakdown-row" key={item.name}>
              <div>
                <strong>{item.name}</strong>
                <span>{formatTokens(item.tokens)} · {item.percentage.toFixed(1)}%</span>
              </div>
              <div className="progress">
                <i style={{ width: `${Math.max(1, item.percentage)}%` }} data-tone={index % 4} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="breakdown-empty">{empty}</p>
      )}
    </section>
  );
};

const DailyTable: React.FC<{ data: MemberStatsResponse }> = ({ data }) => {
  const toolNames = useMemo(() => data.tools.map((item) => item.name), [data.tools]);
  const rows = data.daily.filter((item) => item.totalTokens > 0).reverse();

  return (
    <section className="daily-card">
      <div className="card-heading">
        <div>
          <h3>按天明细</h3>
          <p>自动采集后按日期、工具汇总</p>
        </div>
        <span>共 {data.summary.activeDays} 个开工日</span>
      </div>
      <div className="daily-table-wrap">
        <table className="daily-table">
          <thead>
            <tr>
              <th scope="col">日期</th>
              {toolNames.map((name) => <th scope="col" key={name}>{name}</th>)}
              <th scope="col">合计</th>
              <th scope="col">估算费用</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const tools = new Map(item.tools.map((tool) => [tool.name, tool.tokens]));
              return (
                <tr key={item.date}>
                  <td>{item.date}</td>
                  {toolNames.map((name) => {
                    const tokens = tools.get(name);
                    return <td key={name}>{tokens ? formatTokens(tokens) : '—'}</td>;
                  })}
                  <td><strong>{item.totalTokens ? formatTokens(item.totalTokens) : '—'}</strong></td>
                  <td>${item.estimatedCost.toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

interface MemberPageProps {
  identity: RankIdentity | null;
  onIdentityChange: (next: RankIdentity | null) => void;
}

export const MemberPage: React.FC<MemberPageProps> = ({ identity, onIdentityChange }) => {
  const location = useLocation();
  const { memberId } = useParams<{ memberId: string }>();
  const [data, setData] = useState<MemberStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manualShareUrl, setManualShareUrl] = useState('');
  const [modal, setModal] = useState<RankModal>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const invalidMemberRoute = isInvalidMemberRouteParam(memberId);

  useEffect(() => {
    if (invalidMemberRoute || !memberId) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    getMemberStats(memberId, { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setData(payload);
          document.title = `${payload.member.displayName} · 温州 Token Rank 榜`;
        }
      })
      .catch((caught) => {
        if (!controller.signal.aborted) {
          setError(getRankApiErrorMessage(caught, '个人记录加载失败，请稍后重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [invalidMemberRoute, memberId, retryVersion]);

  const share = () => {
    setManualShareUrl('');
    setShareOpen(true);
  };

  const completeManualShare = () => {
    setManualShareUrl('');
    setNotice('个人记录链接已复制，可直接发送');
  };

  const updateProgress = (progress: MemberVoyageProgress) => {
    setData((current) => (current ? { ...current, progress } : current));
  };

  const joined = (
    value: RankIdentity,
    mode: 'created' | 'imported' = 'created',
    needsMigration = false,
  ) => {
    writeRankIdentity(value);
    onIdentityChange(value);
    if (mode === 'imported' && needsMigration) {
      setModal('recover');
      setNotice(`欢迎回来，${value.displayName}！请按提示将采集器切换到新站`);
      return;
    }
    setModal(mode === 'imported' ? null : 'connect');
    setNotice(mode === 'imported' ? `欢迎回来，${value.displayName}` : '身份创建成功');
  };

  if (invalidMemberRoute) {
    return <Navigate replace to={{ pathname: '/', search: location.search, hash: '#ranking' }} />;
  }

  return (
    <main className="site-shell profile-shell">
      <div className="paper-noise" aria-hidden="true" />
      <SiteTopbar
        identity={identity}
        onOpenJoinOrConnect={() => setModal(identity ? 'connect' : 'join')}
        onOpenRules={() => setModal('rules')}
        onOpenShare={data ? share : undefined}
      />

      {loading ? (
        <div className="profile-loading wrap" aria-label="个人记录加载中" aria-busy="true">
          <i /><span /><b />
        </div>
      ) : error || !data ? (
        <div className="profile-error wrap">
          <span>○</span>
          <h1>{error || '个人记录暂不可用'}</h1>
          <div>
            <Link className="ghost-button" to={{ pathname: '/', search: location.search, hash: '#ranking' }}>返回榜单</Link>
            <button className="primary-button" type="button" onClick={() => setRetryVersion((v) => v + 1)}>重新加载</button>
          </div>
        </div>
      ) : (
        <>
          <section className="profile-hero wrap">
            <div className="profile-identity">
              <div className="avatar profile-avatar">{initials(data.member.displayName)}</div>
              <div>
                <p className="section-kicker">PUBLIC TOKEN RECORD · 公开使用记录</p>
                <h1>{data.member.displayName}</h1>
                <p>{data.member.manifesto}</p>
              </div>
            </div>
            <div className="profile-rank-seal">
              <span>累计榜</span>
              <strong>#{data.rank ?? '—'}</strong>
              <small>共 {data.participants} 人</small>
            </div>
          </section>

          <section className="profile-dashboard wrap">
            <div className="profile-toolbar">
              <div>
                <p className="section-kicker">PERSONAL LEDGER · 个人账本</p>
                <h2>Token 使用历史</h2>
                <p className="profile-history-scope">从首次采集到今天，展示全部已同步记录。</p>
              </div>
              <button className="primary-button compact" type="button" onClick={share}>
                生成分享战报
              </button>
            </div>

            {data.collection && (
              <div className="profile-footnote" role="status">
                <p>
                  已接入 {data.collection.deviceCount} 台设备；最近同步：
                  {data.collection.lastSyncedAt
                    ? new Date(data.collection.lastSyncedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
                    : '尚未上传'}。
                </p>
                {data.collection.upgradeDeviceCount > 0 && (
                  <p>
                    {data.collection.upgradeDeviceCount} 台设备仍使用旧版采集器，请用恢复命令升级并回补全部历史。
                  </p>
                )}
                <p>
                  各台电脑需使用同一账户接入；这里仅统计已上传记录，未同步的用量不会自动出现。{' '}
                  <button className="text-button" type="button" onClick={() => setModal('recover')}>
                    恢复全部历史 →
                  </button>
                </p>
              </div>
            )}

            <ProfileSummary data={data} />

            <VoyageProgress
              data={data}
              identity={identity}
              onProgressChange={updateProgress}
              onShare={share}
              onNotice={setNotice}
            />

            <HistoryChart data={data} />
            <div className="breakdown-grid">
              <Breakdown title="按工具分布" rows={data.tools} empty="最近没有识别到工具用量" />
              <Breakdown title="按模型分布" rows={data.models} empty="最近没有识别到模型用量" />
            </div>
            <DailyTable data={data} />
            <p className="profile-footnote">
              这里只展示采集器上传的按天汇总数字，不包含代码、对话、提示词、文件名、项目名或本机路径。
            </p>
          </section>

          <section className="profile-invite wrap">
            <div>
              <p className="section-kicker">JOIN THE VOYAGE · 加入航程</p>
              <h2>看完他的航迹，也留下你的刻度。</h2>
              <p>不限地区。电脑运行一次接入命令，之后由采集器自动更新。</p>
            </div>
            <Link className="primary-button" to={`/?join=1&from=member-share&ref=${encodeURIComponent(data.member.id)}`}>
              我也要自动上榜 <span aria-hidden="true">→</span>
            </Link>
          </section>
        </>
      )}

      <SiteFooter
        onOpenRules={() => setModal('rules')}
        onOpenRecover={() => setModal('recover')}
      />

      {modal === 'join' && <JoinModal onClose={() => setModal(null)} onJoined={joined} />}
      {modal === 'connect' && identity && (
        <ConnectModal
          identity={identity}
          onClose={() => setModal(null)}
          onLogout={() => {
            clearRankIdentity();
            onIdentityChange(null);
            setNotice('已清除本浏览器保存的身份');
          }}
        />
      )}
      {modal === 'recover' && <RecoveryModal onClose={() => setModal(null)} />}
      {modal === 'rules' && <RulesModal onClose={() => setModal(null)} />}
      {shareOpen && data && (
        <ShareCardDialog
          variant="member"
          member={data}
          publicUrl={buildPublicShareUrl(`/member/${encodeURIComponent(data.member.id)}?from=member-share`)}
          onClose={() => setShareOpen(false)}
          onNotice={setNotice}
          onManualShare={setManualShareUrl}
        />
      )}
      {notice && <div className="toast" role="status" onAnimationEnd={() => setNotice('')}>{notice}</div>}
      {manualShareUrl && (
        <ShareFallback url={manualShareUrl} onClose={() => setManualShareUrl('')} onCopied={completeManualShare} />
      )}
    </main>
  );
};
