/**
 * Windows Fullscreen Startup & Kiosk Display Hardening Utilities
 * - Keeps screen awake via Screen Wake Lock API (re-acquiring on visibility change)
 * - Requests & monitors browser Fullscreen API safely
 * - Suppresses touchscreen context menus and accidental reload/close shortcuts when in kiosk mode
 */

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.fullscreenEnabled &&
      typeof document.documentElement?.requestFullscreen === 'function'
  );
}

export function isCurrentlyFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.fullscreenElement) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: fullscreen)').matches;
  }
  return false;
}

export async function enterKioskFullscreen(): Promise<boolean> {
  if (!isFullscreenSupported()) return false;
  if (document.fullscreenElement) return true;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    return true;
  } catch {
    return false;
  }
}

export async function exitKioskFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  if (!document.fullscreenElement) return;
  try {
    await document.exitFullscreen();
  } catch {
    // Ignore errors when exiting outside active document
  }
}

export async function toggleKioskFullscreen(): Promise<boolean> {
  if (document.fullscreenElement) {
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
