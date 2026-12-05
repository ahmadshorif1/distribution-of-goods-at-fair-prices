import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LanguageProvider } from './i18n/LanguageContext.tsx';
import './index.css';

async function clearStaleSwAndCaches(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore cache cleanup failures
  }
}

if (import.meta.env.PROD) {
  // Self-heal if a previously cached Service Worker served HTML instead of CSS
  window.addEventListener('load', () => {
    try {
      const hasAppStylesheet = Array.from(document.styleSheets).some((sheet) => {
        try {
          return Boolean(sheet.href && sheet.href.includes('/assets/') && sheet.cssRules.length > 0);
        } catch {
          return false;
        }
      });

      const hasCssLinks = document.querySelectorAll('link[rel="stylesheet"][href*="/assets/"]').length > 0;
      const recoveryKey = 'tcb_css_recovery_done';

      if (hasCssLinks && !hasAppStylesheet && !sessionStorage.getItem(recoveryKey)) {
        sessionStorage.setItem(recoveryKey, '1');
        clearStaleSwAndCaches().then(() => {
          window.location.reload();
        });
      }
    } catch {
      // non-fatal
    }
  });

  try {
    registerSW({
      immediate: true,
      onRegisterError(err) {
        console.warn('SW registration skipped:', err);
      },
    });
  } catch {
    // non-fatal if browser restricts service workers
  }
} else {
  clearStaleSwAndCaches();
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </ErrorBoundary>
);
