import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  getInsights,
  getLeaderboard,
  getOverview,
  getRankApiErrorMessage,
  getRecords,
  verifyMemberIdentity,
} from '@/api/rank';
import { SiteFooter, SiteTopbar } from '@/components/SiteChrome';
import { InsightsBoard, OuyueIndexBar, RecordsBoard } from './BoardExtras';
import { ConnectModal, JoinModal, RecoveryModal, RulesModal } from './RankDialogs';
import type { RankIdentity, RankModal } from './RankDialogs';
import { clearRankIdentity, writeRankIdentity } from './rank-identity';
import {
  avatarTone,
  buildPublicShareUrl,
  buildRankSearch,
  formatMetricValue,
  formatTokens,
  hasJoinIntent,
  initials,
  METRICS,
  RANGES,
  readRankFilters,
  type RankFilters,
} from './rank-utils';
import { ShareCardDialog } from './ShareCardDialog';
import { ShareFallback } from './ShareFallback';
import {
  TOKEN_TOOLS,
  type InsightsResponse,
  type LeaderboardResponse,
  type LeaderRow,
  type OverviewResponse,
  type RankMetric,
  type RankRange,
  type RecordsResponse,
} from '@shared/api.interface';

type BoardTab = 'people' | 'tools' | 'models' | 'records';

interface ScoreProps {
  row: LeaderRow;
  metric: RankMetric;
}

const Score: React.FC<ScoreProps> = ({ row, metric }) =>
  metric === 'cost' ? (
    <>
      ${row.estimatedCost.toFixed(2)}
      <small> 估算</small>
    </>
  ) : (
    <>
      {formatTokens(metric === 'direct' ? row.directTokens : row.totalTokens)}
      <small> tokens</small>
    </>
  );

const PodiumCard: React.FC<ScoreProps & { index: number; search: string }> = ({
  row,
  index,
  metric,
  search,
}) => (
  <Link
    className={`podium-card place-${index + 1}`}
    to={{ pathname: `/member/${encodeURIComponent(row.memberId)}`, search }}
    aria-label={`查看 ${row.displayName} 的 Token 使用历史`}
  >
    <div className="place-mark">
      {index + 1}
      <sup>{index === 0 ? 'ST' : index === 1 ? 'ND' : 'RD'}</sup>
    </div>
    <div className={`avatar large ${avatarTone(index)}`}>{initials(row.displayName)}</div>
    <div className="podium-name">
      <h3>{row.displayName}</h3>
      {row.isDemo && <span>演示</span>}
    </div>
    <p>{row.manifesto}</p>
    <div className="podium-score">
      <Score row={row} metric={metric} />
    </div>
    <div className="tool-list">
      {row.tools.map((item) => (
        <span key={item.name}>
          {item.name} {formatMetricValue(item.value, metric)}
        </span>
      ))}
      {row.topModel && <span className="model-tag">主力模型 · {row.topModel}</span>}
    </div>
    <span className="view-profile">查看使用历史 →</span>
  </Link>
);

const RankRow: React.FC<ScoreProps & { index: number; search: string }> = ({
  row,
  index,
  metric,
  search,
}) => (
  <Link
    className="rank-row"
    to={{ pathname: `/member/${encodeURIComponent(row.memberId)}`, search }}
    aria-label={`查看 ${row.displayName} 的 Token 使用历史`}
  >
    <div className="rank-person">
      <b>{String(row.rank).padStart(2, '0')}</b>
      <div className={`avatar ${avatarTone(index)}`}>{initials(row.displayName)}</div>
      <div>
        <strong>
          {row.displayName}
          {row.isDemo && <i>演示</i>}
        </strong>
        <small>{row.manifesto}</small>
      </div>
    </div>
    <div className="rank-tools">
      {row.tools.map((item) => (
        <span key={item.name}>{item.name}</span>
      ))}
      {row.topModel && <span className="model-tag">{row.topModel}</span>}
    </div>
    <div className="rank-score">
      <strong>
        <Score row={row} metric={metric} />
      </strong>
      <small>{metric === 'cost' ? `${formatTokens(row.totalTokens)} tokens` : `≈ $${row.estimatedCost.toFixed(2)}`}</small>
    </div>
  </Link>
);

const LoadingRows: React.FC = () => (
  <div className="loading-list" aria-label="排行榜加载中" aria-busy="true">
    {[1, 2, 3, 4].map((item) => (
      <div key={item}>
        <i />
        <span />
        <b />
      </div>
    ))}
  </div>
);

interface RankPageProps {
  identity: RankIdentity | null;
  onIdentityChange: (next: RankIdentity | null) => void;
}

export const RankPage: React.FC<RankPageProps> = ({ identity, onIdentityChange }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const filters: RankFilters = useMemo(() => readRankFilters(location.search), [location.search]);
  const { range, tool, metric } = filters;
  const normalizedSearch = useMemo(() => buildRankSearch(filters, location.search), [filters, location.search]);

  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);
  const [boardTab, setBoardTab] = useState<BoardTab>('people');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [insights, setInsights] = useState<InsightsResponse | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState('');
  const [insightsRetry, setInsightsRetry] = useState(0);
  const [records, setRecords] = useState<RecordsResponse | null>(null);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState('');
  const [recordsRetry, setRecordsRetry] = useState(0);
  const [availableTools, setAvailableTools] = useState<string[]>([...TOKEN_TOOLS]);
  const [modal, setModal] = useState<RankModal>(null);
  const [recoverAttempt, setRecoverAttempt] = useState<number | undefined>(undefined);
  const [notice, setNotice] = useState('');
  const [manualShareUrl, setManualShareUrl] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareData, setShareData] = useState<LeaderboardResponse | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    document.title = '温州 Token Rank 榜 · 瓯越算力志';
  }, []);

  useEffect(() => {
    if (hasJoinIntent(location.search)) {
      setModal(identity ? 'connect' : 'join');
    }
    if (location.search !== normalizedSearch) {
      navigate({ pathname: location.pathname, search: normalizedSearch, hash: location.hash }, { replace: true });
    }
  }, [identity, location.hash, location.pathname, location.search, navigate, normalizedSearch]);

  useEffect(() => {
    if (location.hash !== '#ranking') return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('ranking')?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.hash]);

  useEffect(() => {
    const controller = new AbortController();
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError('');
    setData(null);

    const load = async () => {
      try {
        const payload = await getLeaderboard({ range, tool, metric }, { signal: controller.signal });
        if (requestId === requestIdRef.current) {
          setData(payload);
          if (payload.availableTools?.length) {
            setAvailableTools(payload.availableTools);
          }
        }
      } catch (caught) {
        if (!controller.signal.aborted && requestId === requestIdRef.current) {
          setLoadError(getRankApiErrorMessage(caught, '榜单加载失败，请稍后重试'));
        }
      } finally {
        if (requestId === requestIdRef.current) setLoading(false);
      }
    };

    void load();
    return () => controller.abort();
  }, [metric, range, retryVersion, tool]);

  useEffect(() => {
    const controller = new AbortController();
    getOverview({ signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) setOverview(payload);
      })
      .catch(() => {
        // non-blocking summary banner
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (boardTab !== 'tools' && boardTab !== 'models') return;
    const controller = new AbortController();
    setInsightsLoading(true);
    setInsightsError('');
    getInsights({ range, metric }, { signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) setInsights(payload);
      })
      .catch((caught) => {
        if (!controller.signal.aborted) {
          setInsightsError(getRankApiErrorMessage(caught, '统计加载失败，请稍后重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setInsightsLoading(false);
      });
    return () => controller.abort();
  }, [boardTab, metric, range, insightsRetry]);

  useEffect(() => {
    if (boardTab !== 'records') return;
    const controller = new AbortController();
    setRecordsLoading(true);
    setRecordsError('');
    getRecords({ signal: controller.signal })
      .then((payload) => {
        if (!controller.signal.aborted) setRecords(payload);
      })
      .catch((caught) => {
        if (!controller.signal.aborted) {
          setRecordsError(getRankApiErrorMessage(caught, '纪录榜加载失败，请稍后重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setRecordsLoading(false);
      });
    return () => controller.abort();
  }, [boardTab, recordsRetry]);

  const topThree = useMemo(() => data?.rows.slice(0, 3) ?? [], [data]);
  const remaining = useMemo(() => data?.rows.slice(3) ?? [], [data]);
  const currentRangeLabel = RANGES.find(([value]) => value === range)?.[1] ?? '今天';

  const share = () => {
    setManualShareUrl('');
    setShareOpen(true);
    void getLeaderboard({ range: '7d', tool: 'all', metric: 'total' })
      .then((payload) => setShareData(payload))
      .catch(() => setShareData(data));
  };

  const completeManualShare = () => {
    setManualShareUrl('');
    setNotice('榜单链接已复制，可直接发送');
  };

  const openData = () => setModal(identity ? 'connect' : 'join');

  const beginFilterChange = () => {
    requestIdRef.current += 1;
    setLoading(true);
    setLoadError('');
    setData(null);
  };

  const updateFilters = (nextFilters: RankFilters) => {
    const nextSearch = buildRankSearch(nextFilters, location.search);
    if (nextSearch === normalizedSearch) return;
    beginFilterChange();
    navigate({ pathname: location.pathname, search: nextSearch, hash: location.hash }, { replace: true });
  };

  const selectTool = (value: string) => updateFilters({ ...filters, tool: value });
  const selectRange = (value: RankRange) => updateFilters({ ...filters, range: value });
  const selectMetric = (value: RankMetric) => updateFilters({ ...filters, metric: value });

  const toolTabList = useMemo(() => {
    const base = availableTools.length ? availableTools : [...TOKEN_TOOLS];
    const items = ['all', ...base];
    if (tool !== 'all' && !items.includes(tool)) items.push(tool);
    return items;
  }, [availableTools, tool]);

  const goToRanking = () => {
    if (location.hash !== '#ranking') {
      navigate({ pathname: location.pathname, search: normalizedSearch, hash: '#ranking' });
    }
    document.getElementById('ranking')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const maybeAutoPromptMigration = (memberId: string): boolean => {
    try {
      const key = `wzrank-migration-prompt:${memberId}`;
      const count = Number(window.localStorage.getItem(key) || '0');
      if (!Number.isFinite(count) || count >= 3) return false;
      const next = count + 1;
      window.localStorage.setItem(key, String(next));
      setRecoverAttempt(next);
      setModal('recover');
      return true;
    } catch {
      return false;
    }
  };

  useEffect(() => {
    if (!identity) return;
    const checkedKey = `wzrank-migration-checked:${identity.memberId}`;
    try {
      if (window.sessionStorage.getItem(checkedKey)) return;
    } catch {
      return;
    }
    let cancelled = false;
    verifyMemberIdentity(identity.memberId, identity.apiKey)
      .then((res) => {
        if (cancelled) return;
        try {
          window.sessionStorage.setItem(checkedKey, '1');
        } catch {
          // ignore storage errors
        }
        if (res.needsMigration) {
          maybeAutoPromptMigration(identity.memberId);
        }
      })
      .catch(() => {
        // ignore network/auth error on background check
      });
    return () => {
      cancelled = true;
    };
  }, [identity]);

  const joined = (
    value: RankIdentity,
    mode: 'created' | 'imported' = 'created',
    needsMigration = false,
  ) => {
    writeRankIdentity(value);
    onIdentityChange(value);
    if (mode === 'imported') {
      try {
        window.sessionStorage.setItem(`wzrank-migration-checked:${value.memberId}`, '1');
      } catch {
        // ignore
      }
      if (needsMigration && maybeAutoPromptMigration(value.memberId)) {
        setNotice(`欢迎回来，${value.displayName}！请按提示将采集器切换到新站`);
        return;
      }
      setModal(null);
      setNotice(`欢迎回来，${value.displayName}`);
      return;
    }
    setModal('connect');
    setNotice('身份创建成功，接下来只需运行一次接入命令');
  };

  const handleLogout = () => {
    clearRankIdentity();
    onIdentityChange(null);
    setNotice('已清除本浏览器保存的身份');
  };

  const updatedLabel = data?.updatedAt
    ? new Date(data.updatedAt).toLocaleTimeString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

  return (
    <main className="site-shell">
      <div className="paper-noise" aria-hidden="true" />
      <SiteTopbar
        identity={identity}
        onOpenJoinOrConnect={openData}
        onOpenRules={() => setModal('rules')}
        onOpenShare={share}
      />

      <section className="hero wrap">
        <div className="hero-copy">
          <h1 className="eyebrow"><span /> 从温州出发 · 向所有 AI 实干家开放</h1>
          <div className="hero-actions">
            <button className="primary-button" type="button" onClick={openData}>
              {identity ? '查看我的接入命令' : '一次接入 · 自动上榜'}
              <span aria-hidden="true">↗</span>
            </button>
            <button className="ghost-button" type="button" onClick={goToRanking}>
              先看看榜单 <span aria-hidden="true">↓</span>
            </button>
            <Link className="ghost-button" to="/posts">
              交流广场 <span aria-hidden="true">→</span>
            </Link>
            <button className="ghost-button mobile-share-button" type="button" onClick={share}>
              分享榜单 <span aria-hidden="true">↗</span>
            </button>
          </div>
          <div className="trust-row">
            <span>✓ 每 30 分钟自动同步</span>
            <span>✓ 不读取代码与对话</span>
            <span>✓ 不限地域</span>
          </div>
        </div>
        <div className="hero-mark" aria-hidden="true">
          <div className="sun" />
          <svg viewBox="0 0 560 330">
            <path className="river river-back" d="M-20 211 C87 159 144 265 250 207 C340 158 411 202 584 128" />
            <path className="river" d="M-20 244 C87 192 155 293 262 235 C358 183 438 219 584 158" />
            <path className="hill" d="M-20 232 C42 185 75 171 119 191 C166 213 198 137 250 157 C306 178 326 111 388 137 C452 164 472 95 584 121" />
          </svg>
          <div className="stamp"><b>瓯越</b><span>算力志</span></div>
          <p>以用量为尺<br />看见每一次创造</p>
        </div>
      </section>

      <OuyueIndexBar overview={overview} />

      <section className="ledger wrap" id="ranking">
        <div className="section-heading">
          <div>
            <p className="section-kicker">DAILY LEDGER · 每日更新</p>
            <h2>Token 风云榜</h2>
          </div>
          <div className="board-view-tabs" role="tablist" aria-label="榜单视角">
            {(
              [
                ['people', '个人榜'],
                ['tools', '工具榜'],
                ['models', '模型榜'],
                ['records', '纪录榜'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={boardTab === value ? 'active' : ''}
                aria-selected={boardTab === value}
                onClick={() => setBoardTab(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {boardTab !== 'records' && (
          <div className="control-deck">
            {boardTab === 'people' && (
              <div className="tool-tabs scroll-row" aria-label="工具筛选">
                {toolTabList.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={tool === item ? 'active' : ''}
                    aria-pressed={tool === item}
                    onClick={() => selectTool(item)}
                  >
                    {item === 'all' ? '全部工具' : item}
                  </button>
                ))}
              </div>
            )}
            <div className="filter-row">
              <div className="period-tabs scroll-row" aria-label="时间范围">
                {RANGES.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={range === value ? 'active' : ''}
                    aria-pressed={range === value}
                    onClick={() => selectRange(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="metric-tabs" aria-label="统计口径">
                {METRICS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={metric === value ? 'active' : ''}
                    aria-pressed={metric === value}
                    onClick={() => selectMetric(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {boardTab === 'people' && (
          <>
            <div className="summary-line" aria-busy={loading}>
              <div>
                <span>{currentRangeLabel}累计</span>
                <strong>
                  {loading ? '—' : metric === 'cost' ? `$${(data?.total ?? 0).toFixed(2)}` : formatTokens(data?.total ?? 0)}
                  {!loading && metric !== 'cost' && <small> tokens</small>}
                </strong>
              </div>
              <div>
                <span>参与人数</span>
                <strong>{loading ? '—' : (data?.participants ?? '—')}<small> 人</small></strong>
              </div>
              <p>
                {loading
                  ? '正在读取对应筛选条件的数据…'
                  : loadError
                    ? '本次读取失败，当前未展示旧数据'
                    : data?.demoMode
                      ? '当前展示演示数据，第一位真实参与者加入后将自动切换'
                      : `最近同步 ${updatedLabel}`}
              </p>
            </div>

            {loading ? (
              <LoadingRows />
            ) : loadError ? (
              <div className="empty-state rank-error-state" role="alert">
                <span>○</span>
                <h3>榜单暂时没有加载出来</h3>
                <p>{loadError}</p>
                <button className="primary-button compact" type="button" onClick={() => setRetryVersion((v) => v + 1)}>
                  重新加载
                </button>
              </div>
            ) : data?.rows.length ? (
              <>
                <div className="podium">
                  {topThree.map((row, index) => (
                    <PodiumCard key={row.memberId} row={row} index={index} metric={metric} search={normalizedSearch} />
                  ))}
                </div>
                {remaining.length > 0 && (
                  <div className="rank-table">
                    <div className="rank-head">
                      <span>排名 / 使用者</span>
                      <span>主力工具 / 模型</span>
                      <span>{metric === 'cost' ? '估算费用' : 'Token 用量'}</span>
                    </div>
                    {remaining.map((row, index) => (
                      <RankRow key={row.memberId} row={row} index={index + 3} metric={metric} search={normalizedSearch} />
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="empty-state">
                <span>○</span>
                <h3>这一档还没人上榜</h3>
                <p>你可以成为第一个。</p>
                <button className="primary-button compact" type="button" onClick={openData}>加入榜单</button>
              </div>
            )}
          </>
        )}

        {(boardTab === 'tools' || boardTab === 'models') && (
          <InsightsBoard
            kind={boardTab}
            rows={boardTab === 'tools' ? (insights?.tools ?? []) : (insights?.models ?? [])}
            metric={metric}
            loading={insightsLoading}
            error={insightsError}
            onRetry={() => setInsightsRetry((v) => v + 1)}
            onSelectTool={
              boardTab === 'tools'
                ? (toolName) => {
                    selectTool(toolName);
                    setBoardTab('people');
                  }
                : undefined
            }
          />
        )}

        {boardTab === 'records' && (
          <RecordsBoard
            data={records}
            loading={recordsLoading}
            error={recordsError}
            search={normalizedSearch}
            onRetry={() => setRecordsRetry((v) => v + 1)}
          />
        )}
      </section>

      <section className="open-call wrap">
        <div className="call-number">0577</div>
        <div>
          <p>温州区号，也是我们的开放暗号</p>
          <h2>榜单叫温州，<br />但朋友来自四方。</h2>
        </div>
        <div className="call-action">
          <p>无论你身在温州、杭州、深圳，还是世界任何地方，只要你在认真使用 AI，都欢迎留下自己的刻度。</p>
          <button className="light-button" type="button" onClick={openData}>
            加入这份民间记录 <span aria-hidden="true">↗</span>
          </button>
        </div>
      </section>

      <SiteFooter
        onOpenRules={() => setModal('rules')}
        onOpenRecover={() => {
          setRecoverAttempt(undefined);
          setModal('recover');
        }}
      />

      {modal === 'join' && <JoinModal onClose={() => setModal(null)} onJoined={joined} />}
      {modal === 'connect' && identity && (
        <ConnectModal identity={identity} onClose={() => setModal(null)} onLogout={handleLogout} />
      )}
      {modal === 'recover' && (
        <RecoveryModal
          promptAttempt={recoverAttempt}
          onClose={() => {
            setRecoverAttempt(undefined);
            setModal(null);
          }}
        />
      )}
      {modal === 'rules' && <RulesModal onClose={() => setModal(null)} />}
      {shareOpen && (
        <ShareCardDialog
          variant="site"
          leaderboard={shareData ?? data ?? undefined}
          overview={overview}
          publicUrl={buildPublicShareUrl('/?join=1&from=site-share')}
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
