import React, { useMemo, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { ModalDialog } from '@/components/Modal';
import type { LeaderboardResponse, MemberStatsResponse, OverviewResponse } from '@shared/api.interface';
import {
  copyShareUrl,
  formatTokens,
  getMemberShareMetrics,
  PUBLIC_SHARE_BASE_URL,
} from './rank-utils';
import { buildDirectQrUrl, SHARE_POSTER_QR_CONFIG } from './share-poster-config';

export interface ShareCardDialogProps {
  variant: 'member' | 'site';
  member?: MemberStatsResponse;
  leaderboard?: LeaderboardResponse;
  overview?: OverviewResponse | null;
  publicUrl: string;
  onClose: () => void;
  onNotice: (text: string) => void;
  onManualShare: (url: string) => void;
}

interface GeneratedPoster {
  blob: Blob;
  dataUrl: string;
}

const SENSITIVE_QUERY_PARAM = /(api[-_]?key|access[-_]?token|gateway[-_]?key|secret|command)/i;

const safePublicUrl = (value: string): string => {
  try {
    const base = typeof window === 'undefined' ? PUBLIC_SHARE_BASE_URL : window.location.origin;
    const url = new URL(value, base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return base;
    url.username = '';
    url.password = '';
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE_QUERY_PARAM.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return typeof window === 'undefined' ? PUBLIC_SHARE_BASE_URL : window.location.origin;
  }
};

const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'AbortError';

const canvasToBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob: Blob | null) => {
      if (blob) resolve(blob);
      else reject(new Error('Unable to create poster image'));
    }, 'image/png');
  });

const posterFileName = (variant: 'member' | 'site', displayName?: string): string => {
  const date = new Date().toISOString().slice(0, 10);
  const identity =
    variant === 'member'
      ? (displayName ?? 'member').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 24)
      : 'weekly-voyage';
  return `wenzhou-token-rank-${identity}-${date}.png`;
};

const updatedLabel = (value?: string): string => {
  if (!value) return '持续更新';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '持续更新';
  return `${date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} 更新`;
};

export const ShareCardDialog: React.FC<ShareCardDialogProps> = ({
  variant,
  member,
  leaderboard,
  overview,
  publicUrl,
  onClose,
  onNotice,
  onManualShare,
}) => {
  const cardRef = useRef<HTMLElement | null>(null);
  const [poster, setPoster] = useState<GeneratedPoster | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [linkCopied, setLinkCopied] = useState(false);

  const shareUrl = useMemo(() => safePublicUrl(publicUrl), [publicUrl]);
  const qrUrl = useMemo(() => buildDirectQrUrl(shareUrl), [shareUrl]);
  const displayUrl = useMemo(() => {
    try {
      const u = new URL(qrUrl);
      const cleanPath = u.pathname.replace(/\/+$/, '') || '';
      return `${u.host.replace(/^www\./, '')}${cleanPath}`;
    } catch {
      return 'shihanai.com/tokenrank';
    }
  }, [qrUrl]);
  const isWechat = typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent);
  const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const displayName = member?.member.displayName ?? '一位 AI 实干家';
  const progress = member?.progress;
  const memberShareMetrics = getMemberShareMetrics(member?.summary);
  const levelLabel = progress ? `Lv.${progress.level.level} ${progress.level.name}` : '航程待启';

  const milestoneLabel = progress?.goal ? '本期目标' : '下一里程印';
  const milestoneValue = progress?.goal
    ? `${formatTokens(progress.goal.currentTokens)} / ${formatTokens(progress.goal.targetTokens)}`
    : progress?.nextSeal?.name ?? '继续留下真实航迹';
  const milestoneNote = progress?.goal
    ? `${progress.goal.periodDays} 天挑战 · 每天 ${formatTokens(progress.goal.dailyTargetTokens)} · 已达标 ${progress.goal.completedDays} 天`
    : progress?.nextSeal
      ? `还差 ${formatTokens(Math.max(0, progress.nextSeal.threshold - progress.lifetimeTotalTokens))} 含缓存 Token`
      : '新的里程将在持续开工中出现';

  const shareTitle = variant === 'member' ? `${displayName}的瓯越航程` : '你在温州 AI 圈，能排第几？';
  const shareText = variant === 'member'
    ? `${displayName}的瓯越航程：${progress?.shareHeadline ?? '用真实开工留下 AI 航迹。'}`
    : '温州 Token Rank 榜 · 不比谁懂概念，只看谁真在用 AI 干活，测测你能排第几！';
  const topThree = useMemo(() => leaderboard?.rows.slice(0, 3) ?? [], [leaderboard]);
  const cumulativeTokens = overview?.totalCumulativeTokens ?? leaderboard?.total ?? 0;

  const capturePoster = async (): Promise<GeneratedPoster | null> => {
    if (poster) return poster;
    if (!cardRef.current) return null;

    setBusy(true);
    setStatus('正在生成分享图');
    try {
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await document.fonts.ready;
      }
      const { default: html2canvas } = await import('html2canvas');
      const canvas = await html2canvas(cardRef.current, {
        backgroundColor: '#f4efe5',
        logging: false,
        scale: Math.max(2, Math.min(3, window.devicePixelRatio || 2)),
        useCORS: true,
      });
      const generated: GeneratedPoster = {
        blob: await canvasToBlob(canvas),
        dataUrl: canvas.toDataURL('image/png'),
      };
      setPoster(generated);
      setStatus(isWechat ? '分享图已生成，请长按图片保存' : '分享图已生成');
      return generated;
    } catch {
      const message = '分享图生成失败，请稍后重试';
      setStatus(message);
      onNotice(message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    const copied = await copyShareUrl(shareUrl);
    if (copied) {
      const message = '公开链接已复制';
      setStatus(message);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1800);
      onNotice(message);
      return;
    }
    setStatus('请长按或手动复制公开链接');
    onManualShare(shareUrl);
  };

  const share = async () => {
    const generated = await capturePoster();
    if (!generated) return;
    if (isWechat) {
      onNotice('分享图已生成，请长按图片保存后分享');
      return;
    }
    if (typeof navigator.share === 'function') {
      if (typeof File === 'function' && typeof navigator.canShare === 'function') {
        try {
          const file = new File(
            [generated.blob],
            posterFileName(variant, member?.member.displayName),
            { type: 'image/png' },
          );
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: shareTitle, text: shareText });
            onNotice('分享图已发送到系统分享面板');
            return;
          }
        } catch (error) {
          if (isAbortError(error)) return;
        }
      }
      try {
        await navigator.share({ title: shareTitle, text: shareText, url: shareUrl });
        onNotice('公开链接已发送到系统分享面板');
        return;
      } catch (error) {
        if (isAbortError(error)) return;
      }
    }
    await copyLink();
  };

  const savePoster = async () => {
    const generated = await capturePoster();
    if (!generated) return;
    const objectUrl = URL.createObjectURL(generated.blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = posterFileName(variant, member?.member.displayName);
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
    onNotice('PNG 分享图已保存');
  };

  return (
    <ModalDialog
      onClose={onClose}
      className="voyage-share-dialog"
      labelledBy="voyage-share-title"
      describedBy="voyage-share-description"
    >
      <h2 id="voyage-share-title" className="voyage-share-dialog-title">瓯越航程分享战报</h2>
      <p id="voyage-share-description" className="voyage-share-dialog-description">
        只展示公开汇总数据，二维码不包含接入凭证。
      </p>

      <div className="voyage-share-stage">
        {poster ? (
          <img
            className="voyage-share-preview-image"
            src={poster.dataUrl}
            alt={`${shareTitle}分享图`}
            loading="eager"
            decoding="sync"
          />
        ) : (
          <article
            ref={cardRef}
            className={`voyage-share-card voyage-share-card-${variant}`}
            data-variant={variant}
          >
            <header className="voyage-share-card-header">
              <div className="voyage-share-brand-mark" aria-hidden="true"><span>瓯</span></div>
              <div className="voyage-share-card-heading">
                <p className="voyage-share-overline">OUYUE VOYAGE LOG</p>
                <h2 className="voyage-share-card-title">瓯越航程</h2>
              </div>
              <p className="voyage-share-updated">{updatedLabel(member?.updatedAt ?? leaderboard?.updatedAt)}</p>
            </header>

            {variant === 'member' ? (
              <div className="voyage-share-member-body">
                <section className="voyage-share-member-intro">
                  <p className="voyage-share-section-label">个人航程战报</p>
                  <h3 className="voyage-share-member-name">{displayName}</h3>
                  <p className="voyage-share-headline">{progress?.shareHeadline ?? '每一次真实开工，都在留下自己的 AI 航迹。'}</p>
                  <div className="voyage-share-level-row">
                    <strong className="voyage-share-level">{levelLabel}</strong>
                    <span className="voyage-share-rank">
                      {member?.rank ? `当前第 ${member.rank} 名` : '公开航程记录'}
                    </span>
                  </div>
                </section>

                <section className="voyage-share-metrics" aria-label="航程数据">
                  <div className="voyage-share-metric voyage-share-metric-primary">
                    <span className="voyage-share-metric-label">累计用量</span>
                    <strong className="voyage-share-metric-value">{formatTokens(memberShareMetrics.lifetimeTokens)}</strong>
                    <small className="voyage-share-metric-unit">Token</small>
                  </div>
                  <div className="voyage-share-metric">
                    <span className="voyage-share-metric-label">今日数据</span>
                    <strong className="voyage-share-metric-value">{formatTokens(memberShareMetrics.todayTokens)}</strong>
                    <small className="voyage-share-metric-unit">Token</small>
                  </div>
                </section>

                <section className="voyage-share-milestone">
                  <p className="voyage-share-milestone-label">{milestoneLabel}</p>
                  <strong className="voyage-share-milestone-value">{milestoneValue}</strong>
                  <span className="voyage-share-milestone-note">{milestoneNote}</span>
                </section>
              </div>
            ) : (
              <div className="voyage-share-site-body">
                <p className="voyage-share-section-label">温州 AI 实战风云榜</p>
                <h3 className="voyage-share-site-hook">
                  你在温州 AI 圈，
                  <br />
                  能排<em>第几</em>？
                </h3>
                <p className="voyage-share-site-copy">不比谁懂概念，只看谁真在用 AI 干活。</p>

                <section className="voyage-share-hero-stat">
                  <div>
                    <span>全榜累计已消耗</span>
                    <strong>
                      {formatTokens(cumulativeTokens)}
                      <small> Token</small>
                    </strong>
                  </div>
                  <div className="voyage-share-hero-badge">
                    <b>近 7 天实战榜</b>
                    <small>真实用量 · 实时更新</small>
                  </div>
                </section>

                <section className="voyage-share-mini-board" aria-label="近 7 天前三名">
                  {topThree.map((row, index) => (
                    <div className="voyage-share-mini-row" key={row.memberId}>
                      <span className={`voyage-share-mini-rank rank-${index + 1}`}>
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <div className="voyage-share-mini-name">
                        <strong>{row.displayName}</strong>
                        {row.tools[0]?.name && <small>{row.tools[0].name}</small>}
                      </div>
                      <b className="voyage-share-mini-score">{formatTokens(row.totalTokens)}</b>
                    </div>
                  ))}
                  <div className="voyage-share-mini-row voyage-share-mini-invite">
                    <span className="voyage-share-mini-rank">??</span>
                    <div className="voyage-share-mini-name">
                      <strong>你的名字</strong>
                      <small>虚位以待 · 30 秒自动上榜</small>
                    </div>
                    <b className="voyage-share-mini-cta">等你来战 →</b>
                  </div>
                </section>
              </div>
            )}

            <footer className="voyage-share-card-footer">
              <div className="voyage-share-footer-row">
                <div
                  className="voyage-share-qr-wrap"
                  style={{
                    width: 86,
                    height: 86,
                  }}
                >
                  <QRCodeCanvas
                    className="voyage-share-qr"
                    value={qrUrl}
                    size={SHARE_POSTER_QR_CONFIG.renderSize}
                    level={SHARE_POSTER_QR_CONFIG.level}
                    bgColor={SHARE_POSTER_QR_CONFIG.background}
                    fgColor={SHARE_POSTER_QR_CONFIG.foreground}
                    includeMargin={SHARE_POSTER_QR_CONFIG.includeMargin}
                  />
                </div>
                <div className="voyage-share-footer-copy">
                  <strong className="voyage-share-footer-brand">温州 Token Rank 榜</strong>
                  <span className="voyage-share-footer-cta">微信扫码看实时榜单，或在电脑打开下方网址一键接入</span>
                </div>
              </div>
              <button
                type="button"
                className="voyage-share-url-pill full"
                onClick={() => void copyLink()}
                title="点击复制链接"
              >
                <span>{displayUrl}</span>
                <em>{linkCopied ? '已复制 ✓' : '点击复制'}</em>
              </button>
            </footer>
          </article>
        )}
      </div>

      {poster && (isWechat || isMobile) && (
        <p className="voyage-share-mobile-hint">请长按上方图片，选择保存图片后再分享。</p>
      )}
      <p className="voyage-share-status" role="status" aria-live="polite">{status}</p>
      <div className="voyage-share-actions">
        <button className="voyage-share-action voyage-share-action-primary" type="button" disabled={busy} onClick={() => void share()}>
          {busy ? '正在生成' : isWechat ? '生成分享图' : '生成并分享'}
        </button>
        {!isMobile && (
          <button className="voyage-share-action voyage-share-action-save" type="button" disabled={busy} onClick={() => void savePoster()}>
            保存 PNG
          </button>
        )}
        <button className="voyage-share-action voyage-share-action-copy" type="button" onClick={() => void copyLink()}>
          复制链接
        </button>
      </div>
    </ModalDialog>
  );
};
