import type { ReactNode } from 'react';
import { useViewport } from '../lib/useViewport';

interface EntryScreenLayoutProps {
  /** Top title bar (rendered shrink-0) */
  header?: ReactNode;
  /** Secondary metadata strip (invoice number, date, party picker) */
  metaRow?: ReactNode;
  /** Search / barcode / quick actions bar */
  toolbar?: ReactNode;
  /** Column headers pinned directly above the scrollable body */
  tableHeader?: ReactNode;
  /** Scrollable middle area (items list or form body) */
  children: ReactNode;
  /** Pinned bottom total/action bar (flush at bottom, no wave or empty gap) */
  footer?: ReactNode;
  /** Optional dir override, defaults to rtl */
  dir?: 'rtl' | 'ltr';
  /** Extra classes for the scrollable middle container */
  bodyClassName?: string;
}

/**
 * Unified full-viewport (100dvh / --app-vvh) flex-column layout for all invoice,
 * voucher, journal, and entry screens in ORVEX.
 * - Takes the full visible height without outer page scrolling.
 * - Pins header/meta/toolbar/tableHeader on top and total/action bar on bottom.
 * - Middle list fills remaining height and scrolls independently.
 * - Adapts seamlessly when the mobile soft keyboard opens.
 */
export function EntryScreenLayout({
  header,
  metaRow,
  toolbar,
  tableHeader,
  children,
  footer,
  dir = 'rtl',
  bodyClassName = '',
}: EntryScreenLayoutProps) {
  const { keyboardOpen } = useViewport();

  return (
    <div
      dir={dir}
      data-kb={keyboardOpen ? 'open' : 'closed'}
      className="flex flex-col flex-1 min-h-0 h-full w-full bg-[var(--bg)] text-[var(--tx)] overflow-hidden"
    >
      {header && <div className="shrink-0 z-30">{header}</div>}
      {metaRow && <div className="shrink-0 z-20">{metaRow}</div>}
      {toolbar && <div className="shrink-0 z-30 relative">{toolbar}</div>}
      {tableHeader && <div className="shrink-0 z-10">{tableHeader}</div>}

      <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain ${bodyClassName}`}>
        {children}
      </div>

      {footer && (
        <div
          className={`shrink-0 z-30 bg-[var(--card)] border-t border-[var(--border-strong)] shadow-[0_-4px_14px_rgba(0,0,0,0.06)] ${
            keyboardOpen ? 'pb-1' : 'pb-[max(0.4rem,env(safe-area-inset-bottom))]'
          }`}
        >
          {footer}
        </div>
      )}
    </div>
  );
}
