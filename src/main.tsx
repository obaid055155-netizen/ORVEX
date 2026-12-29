import React from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/cairo/400.css';
import '@fontsource/cairo/500.css';
import '@fontsource/cairo/600.css';
import '@fontsource/cairo/700.css';
import '@fontsource/cairo/800.css';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import App from './App.tsx';
import './index.css';

interface BoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, BoundaryState> {
  state: BoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { hasError: true, message: error?.message || '' };
  }

  componentDidCatch(error: Error): void {
    console.error('ORVEX UI Error:', error);
  }

  private handleRecover = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch {
      // Ignore cleanup errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-dvh flex items-center justify-center p-6 bg-[var(--bg)] text-[var(--tx)]"
        >
          <div className="w-full max-w-[380px] rounded-[20px] border border-[var(--bd)] bg-[var(--card)] p-6 text-center space-y-4 shadow-[var(--shadow-sm)]">
            <h1 className="text-[18px] font-bold">تعذر عرض الصفحة مؤقتاً</h1>
            <p className="text-xs text-[var(--mu)] leading-relaxed">
              حدث خطأ غير متوقع أثناء فتح التطبيق. اضغط الزر بالأسفل لإعادة التحميل وتنظيف الذاكرة المؤقتة.
            </p>
            <button
              type="button"
              onClick={this.handleRecover}
              className="w-full min-h-[48px] rounded-[12px] orvex-pri-grad text-sm font-bold cursor-pointer"
            >
              إعادة تحميل التطبيق
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
