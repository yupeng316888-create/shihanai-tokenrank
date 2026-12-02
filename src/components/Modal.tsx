import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open?: boolean;
  onClose: () => void;
  className?: string;
  labelledBy?: string;
  describedBy?: string;
  children: React.ReactNode;
}

export const ModalDialog: React.FC<ModalDialogProps> = ({
  open = true,
  onClose,
  className = 'modal rank-dialog',
  labelledBy,
  describedBy,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      data-slot="dialog-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={className}
        data-slot="dialog-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
      >
        <button
          type="button"
          className="modal-close-btn"
          data-slot="dialog-close"
          onClick={onClose}
          aria-label="关闭弹窗"
        >
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
};
