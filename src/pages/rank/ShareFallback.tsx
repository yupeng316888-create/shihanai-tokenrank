import React, { useRef, useState } from 'react';
import { copyShareUrl } from './rank-utils';

interface ShareFallbackProps {
  url: string;
  onClose: () => void;
  onCopied: () => void;
}

const selectText = (element: HTMLElement): void => {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
};

export const ShareFallback: React.FC<ShareFallbackProps> = ({ url, onClose, onCopied }) => {
  const linkRef = useRef<HTMLElement | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const copy = async () => {
    const copied = await copyShareUrl(url);
    if (copied) {
      onCopied();
      return;
    }
    setCopyFailed(true);
    if (linkRef.current) selectText(linkRef.current);
  };

  return (
    <aside className="share-fallback" role="status" aria-label="手动复制分享链接">
      <div className="share-fallback-header">
        <strong>分享链接</strong>
        <button className="share-fallback-close" type="button" onClick={onClose} aria-label="关闭手动复制提示">
          ×
        </button>
      </div>
      <p>
        {copyFailed
          ? '浏览器没有允许自动复制，请长按或全选下面的链接。'
          : '浏览器没有允许自动复制，请点击按钮重试，或长按下面的链接。'}
      </p>
      <code
        ref={linkRef}
        tabIndex={0}
        onClick={(event) => selectText(event.currentTarget)}
        onFocus={(event) => selectText(event.currentTarget)}
      >
        {url}
      </code>
      <button className="share-fallback-copy" type="button" onClick={() => void copy()}>
        复制链接
      </button>
    </aside>
  );
};
