import { useEffect, useState } from 'react';

export interface ViewportState {
  viewportHeight: number;
  keyboardOpen: boolean;
  compactLayout: boolean;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color', 'range'].includes(type);
  }
  return el.isContentEditable;
}

/**
 * Tracks the live visual viewport height (100dvh fallback) and soft keyboard state
 * across Android Chrome and iOS Safari, syncing `--app-vvh` and `data-kb` on <html>.
 */
export function useViewport(): ViewportState {
  const [state, setState] = useState<ViewportState>(() => {
    if (typeof window === 'undefined') {
      return { viewportHeight: 800, keyboardOpen: false, compactLayout: false };
    }
    const h = Math.round(window.visualViewport?.height ?? window.innerHeight ?? 800);
    return { viewportHeight: h, keyboardOpen: false, compactLayout: h < 600 };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    let maxHeight = Math.round(vv?.height ?? window.innerHeight);
    let inputFocused = isEditableElement(document.activeElement);

    const sync = () => {
      const currentH = Math.round(vv?.height ?? window.innerHeight);
      if (!inputFocused && currentH > maxHeight) {
        maxHeight = currentH;
      }
      // Track orientation change / desktop resize resets
      if (Math.abs(window.innerWidth - (vv?.width ?? window.innerWidth)) < 40 && !inputFocused) {
        maxHeight = Math.max(currentH, window.innerHeight);
      }

      const shrunkBy = maxHeight - currentH;
      const keyboardOpen = shrunkBy > 120 || (inputFocused && (shrunkBy > 60 || currentH < 560));
      const compactLayout = keyboardOpen || currentH < 600;

      document.documentElement.style.setProperty('--app-vvh', `${currentH}px`);
      document.documentElement.dataset.kb = keyboardOpen ? 'open' : 'closed';

      setState((prev) =>
        prev.viewportHeight === currentH && prev.keyboardOpen === keyboardOpen && prev.compactLayout === compactLayout
          ? prev
          : { viewportHeight: currentH, keyboardOpen, compactLayout },
      );
    };

    const onFocusIn = (e: FocusEvent) => {
      if (isEditableElement(e.target)) {
        inputFocused = true;
        // Delay slightly so mobile browsers finish resizing visualViewport
        window.setTimeout(sync, 80);
        window.setTimeout(sync, 260);
      }
    };
    const onFocusOut = () => {
      window.setTimeout(() => {
        inputFocused = isEditableElement(document.activeElement);
        sync();
      }, 120);
    };

    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);

    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  return state;
}
