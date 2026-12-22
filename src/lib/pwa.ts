import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let swRegistered = false;
export function initPWA(): void {
  if (swRegistered || typeof window === 'undefined') return;
  swRegistered = true;

  const isDev = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);
  if (isDev) {
    // Clean up any previously stuck dev service worker so previews always load fresh assets
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => {
          regs.forEach((reg) => {
            reg.unregister().catch(() => undefined);
          });
        })
        .catch(() => undefined);
    }
    if ('caches' in window) {
      window.caches
        .keys()
        .then((keys) => {
          keys
            .filter((k) => k.includes('workbox-precache'))
            .forEach((k) => {
              window.caches.delete(k).catch(() => undefined);
            });
        })
        .catch(() => undefined);
    }
    return;
  }

  try {
    registerSW({
      immediate: true,
      onOfflineReady() {
        // Offline cache ready silently
      },
    });
  } catch {
    // Ignore registration limitations
  }
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function usePWAInstall() {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  let isStandalone = false;
  try {
    isStandalone =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
  } catch {
    isStandalone = false;
  }

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setPromptEvent(e as BeforeInstallPromptEvent);
    };
    const appInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', handler);
    window.addEventListener('appinstalled', appInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', appInstalled);
    };
  }, []);

  async function install(): Promise<boolean> {
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const res = await promptEvent.userChoice;
    if (res.outcome === 'accepted') {
      setInstalled(true);
      setPromptEvent(null);
      return true;
    }
    return false;
  }

  return {
    canPromptInstall: Boolean(promptEvent) && !installed && !isStandalone,
    installed: installed || isStandalone,
    install,
  };
}
