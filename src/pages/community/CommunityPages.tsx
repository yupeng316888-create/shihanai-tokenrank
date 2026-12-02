import React, { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, MessageCircle, Plus } from 'lucide-react';
import { communityApi, getRankApiErrorMessage } from '@/api/rank';
import { SiteFooter, SiteTopbar } from '@/components/SiteChrome';
import { ConnectModal, JoinModal, RecoveryModal, RulesModal, type RankIdentity, type RankModal } from '@/pages/rank/RankDialogs';
import { clearRankIdentity, writeRankIdentity } from '@/pages/rank/rank-identity';
import type { CommunityComment, CommunityPost } from '@shared/api.interface';

const formatTime = (s: string): string =>
  new Date(s).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

function useCommunityQuery<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((v) => v + 1), []);

  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    communityApi<T>(path, null, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) setData(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(getRankApiErrorMessage(err, '交流内容加载失败，请稍后重试'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, tick]);

  return { data, loading, error, refresh };
}

interface CommunityPageProps {
  identity: RankIdentity | null;
  onIdentityChange: (next: RankIdentity | null) => void;
}

const CommunityShell: React.FC<
  CommunityPageProps & {
    notice: string;
    onNoticeEnd: () => void;
    modal: RankModal;
    setModal: (m: RankModal) => void;
    children: React.ReactNode;
  }
> = ({ identity, onIdentityChange, notice, onNoticeEnd, modal, setModal, children }) => {
  const joined = (
    value: RankIdentity,
    mode: 'created' | 'imported' = 'created',
    needsMigration = false,
  ) => {
    writeRankIdentity(value);
    onIdentityChange(value);
    setModal(mode === 'imported' && needsMigration ? 'recover' : null);
  };

  return (
    <main className="site-shell community-shell">
      <div className="paper-noise" aria-hidden="true" />
      <SiteTopbar
        identity={identity}
        onOpenJoinOrConnect={() => setModal(identity ? 'connect' : 'join')}
        onOpenRules={() => setModal('rules')}
      />
      {children}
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
          }}
        />
      )}
      {modal === 'recover' && <RecoveryModal onClose={() => setModal(null)} />}
      {modal === 'rules' && <RulesModal onClose={() => setModal(null)} />}
      {notice && <div className="toast" role="status" onAnimationEnd={onNoticeEnd}>{notice}</div>}
    </main>
  );
};

export const CommunityPage: React.FC<CommunityPageProps> = ({ identity, onIdentityChange }) => {
  const [params, setParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const [modal, setModal] = useState<RankModal>(null);
  const [notice, setNotice] = useState('');
  const q = params.get('q') || '';
  const category = params.get('category') || 'all';

  useEffect(() => {
    document.title = '交流广场 · 温州 Token Rank 榜';
  }, []);

  const updateParams = (nextQ: string, nextCategory: string, replace = false) => {
    const next = new URLSearchParams();
    if (nextQ) next.set('q', nextQ);
    if (nextCategory && nextCategory !== 'all') next.set('category', nextCategory);
    setParams(next, { replace });
  };

  useEffect(() => setOffset(0), [q, category]);

  const { data, error, loading, refresh } = useCommunityQuery<{
    items: CommunityPost[];
    hasMore: boolean;
  }>(`/posts?${new URLSearchParams({ q, category, offset: String(offset) })}`);

  return (
    <CommunityShell
      identity={identity}
      onIdentityChange={onIdentityChange}
      notice={notice}
      onNoticeEnd={() => setNotice('')}
      modal={modal}
      setModal={setModal}
    >
      <section className="hero wrap community-hero">
        <div className="hero-copy">
          <p className="eyebrow"><span /> OUYUE BUILDER NOTES · 实战经验沉淀</p>
          <h1 className="community-title">
            把经验留下，<span>让创造发生。</span>
          </h1>
          <p className="community-lead">交流 AI 工具与工作流方法，分享真实作品；不以 Token 数字论高低。</p>
        </div>
        <div className="community-hero-action">
          {identity ? (
            <Link className="primary-button" to="/posts/new">
              <Plus size={18} />
              发布帖子
            </Link>
          ) : (
            <button className="primary-button" type="button" onClick={() => setModal('join')}>
              加入或导入身份后发帖 →
            </button>
          )}
        </div>
      </section>

      <section className="ledger wrap community-ledger">
        <div className="community-toolbar">
          <div>
            <p className="section-kicker">DISCUSSION PLAZA · 开放交流</p>
            <h2>交流广场</h2>
          </div>
          <div className="community-filters">
            <label className="community-field">
              <span>搜索帖子</span>
              <input
                type="search"
                placeholder="关键词或标题…"
                value={q}
                onChange={(e) => updateParams(e.target.value, category, true)}
              />
            </label>
            <label className="community-field">
              <span>分类</span>
              <select value={category} onChange={(e) => updateParams(q, e.target.value)}>
                {['all', '经验', '提问', '作品'].map((c) => (
                  <option key={c} value={c}>{c === 'all' ? '全部' : c}</option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {loading && <p className="community-status" role="status">正在读取交流帖子…</p>}
        {error && (
          <div className="form-error community-error-box" role="alert">
            <span>{error}</span>
            <button className="ghost-button compact-btn" type="button" onClick={refresh}>重试</button>
          </div>
        )}
        {data && !loading && !data.items.length && (
          <div className="empty-state">
            <span>○</span>
            <h3>{q ? '没有找到相关帖子' : '这里还没有帖子'}</h3>
            <p>分享一次真实实践，或提出一个具体问题。</p>
          </div>
        )}

        <div className="community-list">
          {data?.items.map((p) => (
            <article className="community-post-row" key={p.id}>
              <div className="community-post-head">
                <span className="community-badge">{p.category}</span>
                <time>{formatTime(p.createdAt)}</time>
              </div>
              <h3>
                <Link to={`/posts/${p.id}`}>{p.title}</Link>
              </h3>
              <p className="community-post-excerpt">{p.body.slice(0, 160)}</p>
              <div className="community-post-meta">
                <Link className="community-author" to={`/member/${p.memberId}`}>{p.displayName}</Link>
                <span>
                  <MessageCircle size={14} /> {p.comments} 条评论
                </span>
              </div>
            </article>
          ))}
        </div>

        {(offset > 0 || data?.hasMore) && (
          <div className="community-pagination">
            {offset > 0 && (
              <button className="ghost-button compact-btn" type="button" onClick={() => setOffset(Math.max(0, offset - 20))}>
                上一页
              </button>
            )}
            {data?.hasMore && (
              <button className="ghost-button compact-btn" type="button" onClick={() => setOffset(offset + 20)}>
                下一页
              </button>
            )}
          </div>
        )}
      </section>
    </CommunityShell>
  );
};

interface PostDraft {
  title: string;
  body: string;
  category: string;
}
interface Submission extends PostDraft {
  requestId: string;
}

const ComposeForm: React.FC<{
  identity: RankIdentity | null;
  onLogin: () => void;
}> = ({ identity, onLogin }) => {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = `tr-post-draft:${identity?.memberId || 'guest'}`;

  const [saved] = useState<{ draft: PostDraft; submission: Submission | null }>(() => {
    const empty = { draft: { title: '', body: '', category: '经验' }, submission: null };
    try {
      const value = JSON.parse(sessionStorage.getItem(key) || 'null');
      const d = value?.draft || value;
      if (!d || typeof d.title !== 'string' || typeof d.body !== 'string' || !['经验', '提问', '作品'].includes(d.category)) {
        return empty;
      }
      const s = value?.submission;
      const pending =
        s
        && /^[0-9a-f-]{36}$/i.test(s.requestId)
        && typeof s.title === 'string'
        && typeof s.body === 'string'
        && ['经验', '提问', '作品'].includes(s.category)
          ? s
          : null;
      return {
        draft: pending || { title: d.title, body: d.body, category: d.category },
        submission: pending,
      };
    } catch {
      return empty;
    }
  });

  const [draft, setDraft] = useState<PostDraft>(saved.draft);
  const [submission, setSubmission] = useState<Submission | null>(saved.submission);
  const inFlight = useRef(false);

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ draft, submission }));
    } catch {
      // ignore storage errors
    }
  }, [draft, submission, key]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!identity || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const payload = submission || {
        title: draft.title.trim(),
        body: draft.body.trim(),
        category: draft.category,
        requestId: crypto.randomUUID(),
      };
      try {
        sessionStorage.setItem(key, JSON.stringify({ draft, submission: payload }));
      } catch {
        throw new Error('浏览器无法保存提交凭据，尚未发送。请允许此站点存储后重试。');
      }
      setSubmission(payload);
      const created = await communityApi<CommunityPost>('/posts', identity, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      try {
        sessionStorage.removeItem(key);
      } catch {
        // ignore
      }
      navigate(`/posts/${created.id}`);
    } catch (err) {
      if ([400, 401, 403, 413, 422, 429].includes((err as { status?: number }).status || 0)) {
        setSubmission(null);
      }
      setError(getRankApiErrorMessage(err, '发布失败，请重试'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="ledger wrap community-ledger community-compose">
      <div className="community-back-row">
        <Link className="text-link" to="/posts">
          <ArrowLeft size={16} /> 返回交流广场
        </Link>
      </div>
      <div className="section-heading">
        <div>
          <p className="section-kicker">NEW NOTE · 发布分享</p>
          <h2>发布帖子</h2>
        </div>
      </div>

      {!identity ? (
        <div className="community-gate">
          <p>使用榜单身份发帖。老用户可点击上方“自动上榜 → 导入已有身份”，无需重新注册。</p>
          <button className="primary-button" type="button" onClick={onLogin}>
            加入或导入身份
          </button>
        </div>
      ) : (
        <form className="form-grid community-form" onSubmit={(e) => void submit(e)}>
          <div className="form-note">
            <b>公开发布身份：{identity.displayName}</b>
            <p>请勿在正文中填写个人私钥、密码或未经许可的他人隐私信息；仅支持纯文本，不会执行 HTML。</p>
          </div>
          <div className="field-group">
            <label htmlFor="post-title">标题</label>
            <input
              id="post-title"
              required
              minLength={2}
              maxLength={100}
              placeholder="一句清晰的标题（2–100 字）"
              value={draft.title}
              disabled={busy || Boolean(submission)}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label htmlFor="post-category">分类</label>
            <select
              id="post-category"
              value={draft.category}
              disabled={busy || Boolean(submission)}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })}
            >
              {['经验', '提问', '作品'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="field-group">
            <label htmlFor="post-body">正文</label>
            <textarea
              id="post-body"
              required
              minLength={5}
              maxLength={3000}
              rows={11}
              placeholder="分享你的做法、踩坑总结、提问背景或作品链接…"
              value={draft.body}
              disabled={busy || Boolean(submission)}
              onChange={(e) => setDraft({ ...draft, body: e.target.value })}
            />
          </div>
          {submission && (
            <p className="form-note" role="status">
              正在确认上次提交，原内容已锁定。可安全重试确认，不会另发一帖。
            </p>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div>
            <button className="primary-button" disabled={busy} type="submit">
              {busy ? '正在发布…' : submission ? '确认上次发布' : '公开发布'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};

export const ComposePage: React.FC<CommunityPageProps> = ({ identity, onIdentityChange }) => {
  const [modal, setModal] = useState<RankModal>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    document.title = '发布帖子 · 温州 Token Rank 榜';
  }, []);

  return (
    <CommunityShell
      identity={identity}
      onIdentityChange={onIdentityChange}
      notice={notice}
      onNoticeEnd={() => setNotice('')}
      modal={modal}
      setModal={setModal}
    >
      <div className="community-spacer" />
      <ComposeForm key={identity?.memberId || 'guest'} identity={identity} onLogin={() => setModal('join')} />
    </CommunityShell>
  );
};

const PostDetailInner: React.FC<{
  postId: string;
  identity: RankIdentity | null;
  onLogin: () => void;
  onNotice: (msg: string) => void;
}> = ({ postId, identity, onLogin, onNotice }) => {
  const [params, setParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [report, setReport] = useState(false);
  const [reason, setReason] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const focusedId = params.get('comment') || '';
  const focusRef = useRef<HTMLElement>(null);

  const { data, loading, error: loadError, refresh } = useCommunityQuery<{
    post: CommunityPost;
    comments: CommunityComment[];
    hasMore: boolean;
    offset: number;
  }>(
    hidden
      ? null
      : `/posts/${encodeURIComponent(postId)}?${new URLSearchParams(focusedId ? { comment: focusedId } : { offset: String(offset) })}`,
  );

  useEffect(() => {
    if (data?.post?.title) {
      document.title = `${data.post.title} · 交流广场`;
    }
  }, [data?.post?.title]);

  useEffect(() => {
    if (!loading && data?.comments.some((c) => c.id === focusedId)) {
      focusRef.current?.focus({ preventScroll: true });
      focusRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [data, loading, focusedId]);

  const changePage = (next: number) => {
    setOffset(next);
    setParams({}, { replace: true });
  };

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(getRankApiErrorMessage(e, '操作失败，请稍后重试'));
    } finally {
      setBusy(false);
    }
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    await act(async () => {
      const posted = await communityApi<CommunityComment>(
        `/posts/${encodeURIComponent(postId)}/comments`,
        identity,
        {
          method: 'POST',
          body: JSON.stringify({ body, requestId: requestId.current }),
        },
      );
      setBody('');
      requestId.current = crypto.randomUUID();
      setParams({ comment: posted.id }, { replace: true });
      refresh();
      onNotice('评论已发布');
    });
  }

  return (
    <div className="wrap community-detail-wrap">
      <div className="community-back-row">
        <Link className="text-link" to="/posts">
          <ArrowLeft size={16} /> 返回交流广场
        </Link>
      </div>

      {loading && <section className="ledger community-ledger"><p role="status">正在加载帖子内容…</p></section>}
      {loadError && (
        <section className="ledger community-ledger" role="alert">
          <p className="form-error">{loadError}</p>
          <button className="primary-button compact" type="button" onClick={refresh}>重新加载</button>
        </section>
      )}

      {hidden ? (
        <section className="ledger community-ledger">
          <h2>帖子已收起</h2>
          <p>不再公开展示，历史内容仍为你保留。</p>
          <button
            className="ghost-button compact-btn"
            disabled={busy}
            type="button"
            onClick={() =>
              void act(async () => {
                await communityApi(`/posts/${encodeURIComponent(postId)}`, identity, {
                  method: 'PATCH',
                  body: JSON.stringify({ hidden: false }),
                });
                setHidden(false);
              })
            }
          >
            撤销收起
          </button>
        </section>
      ) : (
        data && (
          <>
            <article className="ledger community-ledger community-article">
              <div className="community-post-head">
                <span className="community-badge">{data.post.category}</span>
                <time>{formatTime(data.post.createdAt)}</time>
              </div>
              <h1 className="community-article-title">{data.post.title}</h1>
              <div className="community-post-meta">
                <Link className="community-author" to={`/member/${data.post.memberId}`}>
                  {data.post.displayName}
                </Link>
              </div>
              <div className="community-prose">{data.post.body}</div>
              <div className="community-article-actions">
                {identity?.memberId === data.post.memberId ? (
                  <button
                    className="ghost-button compact-btn"
                    disabled={busy}
                    type="button"
                    onClick={() =>
                      void act(async () => {
                        await communityApi(`/posts/${encodeURIComponent(postId)}`, identity, {
                          method: 'PATCH',
                          body: JSON.stringify({ hidden: true }),
                        });
                        setHidden(true);
                      })
                    }
                  >
                    收起我的帖子
                  </button>
                ) : (
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => (identity ? setReport(!report) : onLogin())}
                  >
                    举报不当内容
                  </button>
                )}
              </div>

              {report && (
                <form
                  className="form-grid community-report-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(async () => {
                      await communityApi(`/posts/${encodeURIComponent(postId)}/report`, identity, {
                        method: 'POST',
                        body: JSON.stringify({ reason }),
                      });
                      setReason('');
                      setReport(false);
                      onNotice('举报已记录，等待站点维护者处理');
                    });
                  }}
                >
                  <div className="field-group">
                    <label htmlFor="report-reason">举报原因</label>
                    <textarea
                      id="report-reason"
                      required
                      minLength={2}
                      maxLength={300}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                  </div>
                  <button className="ghost-button compact-btn" disabled={busy} type="submit">
                    提交举报
                  </button>
                </form>
              )}
            </article>

            <section className="ledger community-ledger community-comments">
              <div className="card-heading">
                <h3>评论</h3>
                <span>{data.comments.length} 条展示中</span>
              </div>
              {!data.comments.length && <p className="breakdown-empty">还没有评论，聊聊你的看法。</p>}

              <div className="community-comment-list">
                {data.comments.map((c) => (
                  <article
                    className={`community-comment${c.id === focusedId ? ' focused' : ''}`}
                    key={c.id}
                    ref={c.id === focusedId ? focusRef : undefined}
                    tabIndex={c.id === focusedId ? -1 : undefined}
                  >
                    <div className="community-post-meta">
                      <Link className="community-author" to={`/member/${c.memberId}`}>{c.displayName}</Link>
                      <time>{formatTime(c.createdAt)}</time>
                    </div>
                    <p className="community-prose">{c.body}</p>
                    {identity?.memberId === c.memberId && (
                      <button
                        className="text-button"
                        disabled={busy}
                        type="button"
                        onClick={() =>
                          void act(async () => {
                            await communityApi(`/comments/${encodeURIComponent(c.id)}`, identity, {
                              method: 'PATCH',
                              body: JSON.stringify({ hidden: true }),
                            });
                            if (c.id === focusedId) changePage(data.offset);
                            refresh();
                            onNotice('评论已收起');
                          })
                        }
                      >
                        收起我的评论
                      </button>
                    )}
                  </article>
                ))}
              </div>

              {(data.offset > 0 || data.hasMore) && (
                <div className="community-pagination">
                  {data.offset > 0 && (
                    <button className="ghost-button compact-btn" type="button" onClick={() => changePage(Math.max(0, data.offset - 50))}>
                      上一页评论
                    </button>
                  )}
                  {data.hasMore && (
                    <button className="ghost-button compact-btn" type="button" onClick={() => changePage(data.offset + 50)}>
                      下一页评论
                    </button>
                  )}
                </div>
              )}

              {identity ? (
                <form className="form-grid community-comment-form" onSubmit={(e) => void submitComment(e)}>
                  <div className="field-group">
                    <label htmlFor="comment-body">发表评论</label>
                    <textarea
                      id="comment-body"
                      required
                      maxLength={1000}
                      rows={4}
                      placeholder="写下你的想法…"
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                    />
                  </div>
                  {error && <p className="form-error" role="alert">{error}</p>}
                  <div>
                    <button className="primary-button compact" disabled={busy} type="submit">
                      {busy ? '正在提交…' : '发布评论'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="community-gate">
                  <button className="ghost-button compact-btn" type="button" onClick={onLogin}>
                    加入或导入身份后参与评论
                  </button>
                </div>
              )}
            </section>
          </>
        )
      )}
    </div>
  );
};

export const PostPage: React.FC<CommunityPageProps> = ({ identity, onIdentityChange }) => {
  const { postId = '' } = useParams();
  const [modal, setModal] = useState<RankModal>(null);
  const [notice, setNotice] = useState('');

  return (
    <CommunityShell
      identity={identity}
      onIdentityChange={onIdentityChange}
      notice={notice}
      onNoticeEnd={() => setNotice('')}
      modal={modal}
      setModal={setModal}
    >
      <PostDetailInner
        key={postId}
        postId={postId}
        identity={identity}
        onLogin={() => setModal('join')}
        onNotice={setNotice}
      />
    </CommunityShell>
  );
};
