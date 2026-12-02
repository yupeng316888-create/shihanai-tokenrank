import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { RankIdentity } from '@/pages/rank/RankDialogs';

interface SiteTopbarProps {
  identity: RankIdentity | null;
  onOpenJoinOrConnect: () => void;
  onOpenRules: () => void;
  onOpenShare?: () => void;
}

export const SiteTopbar: React.FC<SiteTopbarProps> = ({
  identity,
  onOpenJoinOrConnect,
  onOpenRules,
  onOpenShare,
}) => {
  const { pathname } = useLocation();
  const isCommunity = pathname.startsWith('/posts');
  const isBoard = pathname === '/';

  return (
    <>
      <header className="topbar wrap">
        <Link className="brand-lockup" to="/" aria-label="温州 Token Rank 榜首页">
          <span className="seal">瓯</span>
          <span>
            <b>温州 Token Rank 榜</b>
            <small>OUYUE COMPUTE LEDGER</small>
          </span>
        </Link>
        <nav className="top-actions" aria-label="主要导航">
          <Link className={`nav-link${isBoard ? ' active' : ''}`} to="/#ranking">
            榜单
          </Link>
          <Link className={`nav-link${isCommunity ? ' active' : ''}`} to="/posts">
            交流
          </Link>
          <button className="nav-link nav-link-btn" type="button" onClick={onOpenRules}>
            统计规则
          </button>
          {onOpenShare && (
            <button className="text-button desktop-only-btn" type="button" onClick={onOpenShare}>
              分享榜单
            </button>
          )}
          <button className="primary-button compact" type="button" onClick={onOpenJoinOrConnect}>
            {identity ? '接入采集器' : '自动上榜'}
          </button>
        </nav>
      </header>
      <nav className="mobile-subnav wrap" aria-label="移动端快捷导航">
        <Link className={isBoard ? 'active' : ''} to="/#ranking">榜单</Link>
        <Link className={isCommunity ? 'active' : ''} to="/posts">交流</Link>
        <button type="button" onClick={onOpenRules}>统计规则</button>
        {onOpenShare && <button type="button" onClick={onOpenShare}>分享榜单</button>}
      </nav>
    </>
  );
};

interface SiteFooterProps {
  onOpenRules: () => void;
  onOpenRecover?: () => void;
}

export const SiteFooter: React.FC<SiteFooterProps> = ({ onOpenRules, onOpenRecover }) => (
  <footer className="footer wrap">
    <div className="brand-lockup small">
      <span className="seal">瓯</span>
      <span>
        <b>温州 Token Rank 榜</b>
        <small>一份开放的民间 AI 使用记录</small>
      </span>
    </div>
    <p>
      本榜单仅供交流与自我激励，不作为任何能力评价依据 ·{' '}
      <a className="footer-brand-link" href="https://www.shihanai.com/" target="_blank" rel="noreferrer">
        由视瀚AI 维护 · shihanai.com
      </a>
    </p>
    <div className="footer-actions">
      {onOpenRecover && (
        <button type="button" onClick={onOpenRecover}>
          恢复历史
        </button>
      )}
      <button type="button" onClick={onOpenRules}>
        统计规则与隐私说明
      </button>
    </div>
  </footer>
);
