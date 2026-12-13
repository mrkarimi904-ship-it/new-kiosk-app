import { useCallback, useEffect, useMemo, useState } from 'react';
import { AutoKioskScreen } from './components/AutoKioskScreen';
import {
  DEFAULT_CONFIG,
  mergeWindowsRuntimeOverrides,
  parseKioskLaunchOptions,
  parseViewFromHash,
  viewToHash,
} from './core/kioskLogic';
import type { RuntimeServiceOverrides } from './core/kioskLogic';
import type {
  ActiveView,
  EndpointTrace,
  GateConfig,
  SignalConnectionState,
} from './core/types';
import { ensureSpoolerRunning, probeEndpoint } from './services/gateApi';
import {
  isCurrentlyFullscreen,
  setupKioskDisplayRuntime,
  toggleKioskFullscreen,
} from './utils/kioskDisplay';

const CONFIG_STORAGE_KEY = 'dadban_gate_config_v1';

function loadSavedConfig(): GateConfig {
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<GateConfig>;
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export default function App() {
  const launchOpts = useMemo(
    () => parseKioskLaunchOptions(window.location.search),
    []
  );

  const [activeView, setActiveView] = useState<ActiveView>(() =>
    launchOpts.entryMode ?? parseViewFromHash(window.location.hash)
  );
  const [config, setConfig] = useState<GateConfig>(() => {
    const viteEnvGate = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_GATE_NUMBER?.trim();
    const envBase = viteEnvGate ? { ...loadSavedConfig(), gateNumber: viteEnvGate } : loadSavedConfig();
    return mergeWindowsRuntimeOverrides(envBase, null, launchOpts);
  });
  const [signalState, setSignalState] = useState<SignalConnectionState>('connected');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isCurrentlyFullscreen());

  const navigateTo = useCallback((view: ActiveView) => {
    setActiveView(view);
    const nextHash = viewToHash(view);
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setActiveView(parseViewFromHash(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Setup Windows kiosk display hardening (Wake Lock, Fullscreen auto-entry & shortcut guard)
  useEffect(() => {
    return setupKioskDisplayRuntime({
      kioskMode: launchOpts.kioskMode,
      autoFullscreenOnGesture: launchOpts.fullscreenRequested,
      onFullscreenChange: setIsFullscreen,
    });
  }, [launchOpts.kioskMode, launchOpts.fullscreenRequested]);

  // Apply optional Windows Service runtime config (windows/kiosk-service.config.json)
  useEffect(() => {
    let active = true;
    fetch('/api/system/runtime-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((payload: { configured?: boolean; config?: RuntimeServiceOverrides | null } | null) => {
        if (!active || !payload?.configured || !payload.config) return;
        const serviceCfg = payload.config;
        setConfig((prev) => mergeWindowsRuntimeOverrides(prev, serviceCfg, launchOpts));
        if (!launchOpts.entryMode && !window.location.hash && serviceCfg.entryMode) {
          setActiveView(serviceCfg.entryMode === 'branch' ? 'kiosk_branch' : 'kiosk_express');
        }
      })
      .catch(() => {
        // Silent no-op when static or unconfigured
      });
    return () => {
      active = false;
    };
  }, [launchOpts]);

  const addLog = useCallback((_level: 'INFO' | 'WARN' | 'ERROR', _message: string) => {
    // Operational kiosk mode: diagnostics log panel removed from UI
  }, []);

  const addTrace = useCallback((_trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => {
    // Operational kiosk mode: network trace table removed from UI
  }, []);

  // Persist config locally (mirrors App.config local persistence)
  useEffect(() => {
    try {
      window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore storage quota errors
    }
  }, [config]);

  // Reflect SignalR status when execution mode or signalServer changes
  useEffect(() => {
    if (config.executionMode === 'simulation') {
      setSignalState('connected');
      return;
    }

    let cancelled = false;
    setSignalState('reconnecting');
    probeEndpoint({
      type: 'http',
      url: config.signalServer,
      method: 'GET',
      simulationMode: false,
    }).then((res) => {
      if (cancelled) return;
      setSignalState(res.ok ? 'connected' : 'disconnected');
    });

    return () => {
      cancelled = true;
    };
  }, [config.executionMode, config.signalServer]);

  // Mirrors Program.cs startup SpoolerManager.EnsureSpoolerRunning() + periodic watch
  useEffect(() => {
    let active = true;
    const run = async () => {
      await ensureSpoolerRunning(config, { attemptRecovery: true });
      if (!active) return;
    };
    void run();
    const id = window.setInterval(run, 60000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [config]);

  const handleUpdateConfig = useCallback((partial: Partial<GateConfig>) => {
    setConfig((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    void toggleKioskFullscreen().then((next) => setIsFullscreen(next));
  }, []);

  return (
    <AutoKioskScreen
      key={activeView}
      variant={activeView === 'kiosk_branch' ? 'branch' : 'express'}
      config={config}
      signalState={signalState}
      isFullscreen={isFullscreen}
      onToggleFullscreen={handleToggleFullscreen}
      onUpdateConfig={handleUpdateConfig}
      onNavigate={navigateTo}
      onLog={addLog}
      onTrace={addTrace}
    />
  );
}
