/**
 * Windows Fullscreen Startup & Kiosk Display Hardening Utilities
 * - Keeps screen awake via Screen Wake Lock API (re-acquiring on visibility change)
 * - Requests & monitors browser Fullscreen API safely
 * - Suppresses touchscreen context menus and accidental reload/close shortcuts when in kiosk mode
 */

type LegacyFullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  msFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
};

type LegacyFullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as LegacyFullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null;
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as LegacyFullscreenDocument;
  const el = document.documentElement as LegacyFullscreenElement | null;
  return Boolean(
    (doc.fullscreenEnabled || doc.webkitFullscreenEnabled || doc.msFullscreenEnabled) &&
      (typeof el?.requestFullscreen === 'function' ||
        typeof el?.webkitRequestFullscreen === 'function' ||
        typeof el?.msRequestFullscreen === 'function')
  );
}

export function isCurrentlyFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  if (getFullscreenElement()) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(display-mode: fullscreen)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

export async function enterKioskFullscreen(): Promise<boolean> {
  if (!isFullscreenSupported()) return false;
  if (getFullscreenElement()) return true;
  const el = document.documentElement as LegacyFullscreenElement;
  try {
    if (typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        await el.requestFullscreen();
      }
      return true;
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
      return true;
    }
    if (typeof el.msRequestFullscreen === 'function') {
      await el.msRequestFullscreen();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function exitKioskFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  if (!getFullscreenElement()) return;
  const doc = document as LegacyFullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    } else if (typeof doc.msExitFullscreen === 'function') {
      await doc.msExitFullscreen();
    }
  } catch {
    // Ignore errors when exiting outside active document
  }
}

export async function toggleKioskFullscreen(): Promise<boolean> {
  if (getFullscreenElement()) {
    await exitKioskFullscreen();
    return false;
  }
  return enterKioskFullscreen();
}

/**
 * Installs Screen Wake Lock + optional Windows Kiosk touchscreen lockdown
 * (suppresses right-click/long-press context menu, F5/Ctrl+R/Ctrl+W/Ctrl+P, and auto-enters fullscreen on gesture when ?kiosk=1).
 */
export function setupKioskDisplayRuntime(options: {
  kioskMode: boolean;
  autoFullscreenOnGesture: boolean;
  onFullscreenChange?: (isFullscreen: boolean) => void;
}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let disposed = false;
  let wakeSentinel: WakeLockSentinel | null = null;

  const acquireWakeLock = async () => {
    if (disposed || document.visibilityState !== 'visible') return;
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> };
      };
      if (nav.wakeLock && !wakeSentinel) {
        wakeSentinel = await nav.wakeLock.request('screen');
        wakeSentinel.addEventListener?.('release', () => {
          wakeSentinel = null;
        });
      }
    } catch {
      // Safe no-op in headless/unsupported browsers
    }
  };

  void acquireWakeLock();

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void acquireWakeLock();
    }
  };

  const handleFullscreenChange = () => {
    const active = isCurrentlyFullscreen();
    document.documentElement.classList.toggle('kiosk-fullscreen', active);
    options.onFullscreenChange?.(active);
  };

  const handleFirstGesture = () => {
    if (!options.autoFullscreenOnGesture) return;
    if (!isCurrentlyFullscreen()) {
      void enterKioskFullscreen();
    }
  };

  const handleContextMenu = (e: MouseEvent) => {
    if (options.kioskMode || isCurrentlyFullscreen()) {
      e.preventDefault();
    }
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!options.kioskMode && !isCurrentlyFullscreen()) return;
    const key = e.key.toLowerCase();
    const isReload = key === 'f5' || ((e.ctrlKey || e.metaKey) && key === 'r');
    const isCloseOrTab =
      (e.ctrlKey || e.metaKey) && (key === 'w' || key === 't' || key === 'n' || key === 'l');
    const isPrintOrZoom =
      (e.ctrlKey || e.metaKey) && (key === 'p' || key === '+' || key === '-' || key === '=' || key === '0');
    const isHistoryNav = e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight');

    if (isReload || isCloseOrTab || isPrintOrZoom || isHistoryNav) {
      e.preventDefault();
    }
  };

  if (options.kioskMode) {
    document.documentElement.classList.add('kiosk-locked');
  }
  handleFullscreenChange();

  document.addEventListener('visibilitychange', handleVisibilityChange);
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('contextmenu', handleContextMenu);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('pointerdown', handleFirstGesture, { passive: true });

  return () => {
    disposed = true;
    document.documentElement.classList.remove('kiosk-locked');
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    document.removeEventListener('fullscreenchange', handleFullscreenChange);
    document.removeEventListener('contextmenu', handleContextMenu);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('pointerdown', handleFirstGesture);
    if (wakeSentinel) {
      void wakeSentinel.release().catch(() => {});
      wakeSentinel = null;
    }
  };
}
