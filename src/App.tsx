import { Component, useCallback, useEffect, useMemo, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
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
const CAMERA_CALIBRATION_STORAGE_KEY = 'dadban_camera_calibration_v1';

interface CameraCalibrationOverrides {
  faceCameraRotation?: number;
  madrakCameraRotationCart?: number;
  swapDualCameras?: boolean;
}

function loadCameraCalibrationOverrides(): CameraCalibrationOverrides {
  try {
    const raw = window.localStorage.getItem(CAMERA_CALIBRATION_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as CameraCalibrationOverrides;
  } catch {
    return {};
  }
}

function saveCameraCalibrationOverrides(partial: CameraCalibrationOverrides) {
  try {
    const current = loadCameraCalibrationOverrides();
    window.localStorage.setItem(
      CAMERA_CALIBRATION_STORAGE_KEY,
      JSON.stringify({ ...current, ...partial })
    );
  } catch {
    // Ignore storage quota errors
  }
}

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

interface KioskErrorBoundaryProps {
  children: ReactNode;
}

interface KioskErrorBoundaryState {
  hasError: boolean;
  recoveryKey: number;
}

class KioskErrorBoundary extends Component<
  KioskErrorBoundaryProps,
  KioskErrorBoundaryState
> {
  private recoveryTimer: number | null = null;

  constructor(props: KioskErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, recoveryKey: 0 };
  }

  static getDerivedStateFromError(): Partial<KioskErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Dadban Kiosk render recovered:', error.message, info.componentStack);
    if (this.recoveryTimer !== null) {
      window.clearTimeout(this.recoveryTimer);
    }
    this.recoveryTimer = window.setTimeout(() => {
      this.recoveryTimer = null;
      this.setState((prev) => ({ hasError: false, recoveryKey: prev.recoveryKey + 1 }));
    }, 2200);
  }

  componentWillUnmount() {
    if (this.recoveryTimer !== null) {
      window.clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="flex h-dvh w-screen flex-col items-center justify-center bg-[#050914] px-6 text-center text-slate-100"
        >
          <div className="max-w-md rounded-2xl border border-amber-400/50 bg-[#0F172A] p-8 shadow-2xl">
            <h1 className="text-2xl font-black text-amber-300">
              در حال بازیابی خودکار صفحه کیوسک...
            </h1>
            <p className="mt-3 text-sm text-slate-300">
              لطفاً لحظه‌ای صبر کنید؛ صفحه به‌صورت خودکار مجدداً آماده می‌شود.
            </p>
            <button
              type="button"
              onClick={() =>
                this.setState((prev) => ({
                  hasError: false,
                  recoveryKey: prev.recoveryKey + 1,
                }))
              }
              className="mt-6 rounded-xl bg-emerald-500 px-6 py-3 text-base font-black text-slate-950 transition-colors hover:bg-emerald-400"
            >
              شروع مجدد
            </button>
          </div>
        </div>
      );
    }

    return <div key={this.state.recoveryKey}>{this.props.children}</div>;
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
    return {
      ...mergeWindowsRuntimeOverrides(envBase, null, launchOpts),
      ...loadCameraCalibrationOverrides(),
    };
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
  // while preserving technician's runtime camera calibration overrides saved on this terminal.
  useEffect(() => {
    let active = true;
    fetch('/api/system/runtime-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((payload: { configured?: boolean; config?: RuntimeServiceOverrides | null } | null) => {
        if (!active || !payload?.configured || !payload.config) return;
        const serviceCfg = payload.config;
        setConfig((prev) => ({
          ...mergeWindowsRuntimeOverrides(prev, serviceCfg, launchOpts),
          ...loadCameraCalibrationOverrides(),
        }));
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
    const camOverrides: CameraCalibrationOverrides = {};
    if (partial.faceCameraRotation !== undefined) {
      camOverrides.faceCameraRotation = partial.faceCameraRotation;
    }
    if (partial.madrakCameraRotationCart !== undefined) {
      camOverrides.madrakCameraRotationCart = partial.madrakCameraRotationCart;
    }
    if (partial.swapDualCameras !== undefined) {
      camOverrides.swapDualCameras = partial.swapDualCameras;
    }
    if (Object.keys(camOverrides).length > 0) {
      saveCameraCalibrationOverrides(camOverrides);
    }
    setConfig((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    void toggleKioskFullscreen().then((next) => setIsFullscreen(next));
  }, []);

  return (
    <KioskErrorBoundary>
      <AutoKioskScreen
        key={activeView}
        variant={activeView === 'kiosk_branch' ? 'branch' : 'express'}
        config={config}
        signalState={signalState}
        onSignalStateChange={setSignalState}
        isFullscreen={isFullscreen}
        onToggleFullscreen={handleToggleFullscreen}
        onUpdateConfig={handleUpdateConfig}
        onNavigate={navigateTo}
        onLog={addLog}
        onTrace={addTrace}
      />
    </KioskErrorBoundary>
  );
}
