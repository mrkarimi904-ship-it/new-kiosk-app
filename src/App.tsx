import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AutoKioskScreen } from './components/AutoKioskScreen';
import { CameraSettingsPage } from './components/CameraSettingsPage';
import {
  buildCameraConfigFingerprint,
  buildCameraEnvUpdates,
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
import {
  ensureSpoolerRunning,
  pingBackendDevice,
  probeEndpoint,
  saveKioskEnvConfig,
} from './services/gateApi';
import {
  isCurrentlyFullscreen,
  setupKioskDisplayRuntime,
  toggleKioskFullscreen,
} from './utils/kioskDisplay';

const CONFIG_STORAGE_KEY = 'dadban_gate_config_v3';
const LEGACY_CONFIG_STORAGE_KEYS = ['dadban_gate_config_v1', 'dadban_gate_config_v2'];
const CAMERA_CALIBRATION_STORAGE_KEY = 'dadban_camera_calibration_v1';
const ENV_CAMERA_FINGERPRINT_KEY = 'dadban_env_camera_fingerprint_v1';

interface CameraCalibrationOverrides {
  faceCameraIndex?: number;
  madrakCameraIndex?: number;
  faceCameraDeviceId?: string;
  madrakCameraDeviceId?: string;
  faceCameraLabel?: string;
  madrakCameraLabel?: string;
  faceCameraRotation?: number;
  madrakCameraRotationCart?: number;
  madrakCameraRotationDocs?: number;
  faceCameraMirror?: boolean;
  madrakCameraMirror?: boolean;
  faceCenterThreshold?: number;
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

function replaceCameraCalibrationOverrides(next: CameraCalibrationOverrides) {
  try {
    window.localStorage.setItem(CAMERA_CALIBRATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function loadEnvCameraFingerprint(): string {
  try {
    return window.localStorage.getItem(ENV_CAMERA_FINGERPRINT_KEY) || '';
  } catch {
    return '';
  }
}

function saveEnvCameraFingerprint(fp: string) {
  try {
    window.localStorage.setItem(ENV_CAMERA_FINGERPRINT_KEY, fp);
  } catch {
    // Ignore storage quota errors
  }
}

function extractCameraCalibrationFromConfig(cfg: Partial<GateConfig>): CameraCalibrationOverrides {
  const out: CameraCalibrationOverrides = {};
  if (cfg.faceCameraIndex !== undefined) out.faceCameraIndex = cfg.faceCameraIndex;
  if (cfg.madrakCameraIndex !== undefined) out.madrakCameraIndex = cfg.madrakCameraIndex;
  if (cfg.faceCameraDeviceId !== undefined) out.faceCameraDeviceId = cfg.faceCameraDeviceId;
  if (cfg.madrakCameraDeviceId !== undefined) out.madrakCameraDeviceId = cfg.madrakCameraDeviceId;
  if (cfg.faceCameraLabel !== undefined) out.faceCameraLabel = cfg.faceCameraLabel;
  if (cfg.madrakCameraLabel !== undefined) out.madrakCameraLabel = cfg.madrakCameraLabel;
  if (cfg.faceCameraRotation !== undefined) out.faceCameraRotation = cfg.faceCameraRotation;
  if (cfg.madrakCameraRotationCart !== undefined) out.madrakCameraRotationCart = cfg.madrakCameraRotationCart;
  if (cfg.madrakCameraRotationDocs !== undefined) out.madrakCameraRotationDocs = cfg.madrakCameraRotationDocs;
  if (cfg.faceCameraMirror !== undefined) out.faceCameraMirror = cfg.faceCameraMirror;
  if (cfg.madrakCameraMirror !== undefined) out.madrakCameraMirror = cfg.madrakCameraMirror;
  if (cfg.faceCenterThreshold !== undefined) out.faceCenterThreshold = cfg.faceCenterThreshold;
  if (cfg.swapDualCameras !== undefined) out.swapDualCameras = cfg.swapDualCameras;
  return out;
}

function loadSavedConfig(): GateConfig {
  try {
    // Drop stale v1/v2 browser cache so default trafficMode=normal_no_match applies cleanly
    for (const oldKey of LEGACY_CONFIG_STORAGE_KEYS) {
      if (window.localStorage.getItem(oldKey)) {
        window.localStorage.removeItem(oldKey);
      }
    }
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
  const [lastKioskView, setLastKioskView] = useState<'kiosk_express' | 'kiosk_branch'>(() => {
    const initial = launchOpts.entryMode ?? parseViewFromHash(window.location.hash);
    return initial === 'kiosk_branch' ? 'kiosk_branch' : 'kiosk_express';
  });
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
    if (view === 'kiosk_express' || view === 'kiosk_branch') {
      setLastKioskView(view);
    }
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

  // Apply Windows Service / .env runtime config:
  // If .env camera settings changed externally since last run, .env takes precedence and syncs localStorage;
  // otherwise keep technician's local UI camera calibration overrides.
  useEffect(() => {
    let active = true;
    fetch('/api/system/runtime-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((payload: { configured?: boolean; config?: RuntimeServiceOverrides | null } | null) => {
        if (!active || !payload?.configured || !payload.config) return;
        const serviceCfg = payload.config;
        const serverCamFp = buildCameraConfigFingerprint(serviceCfg);
        const lastSeenFp = loadEnvCameraFingerprint();
        const envCameraChangedExternally = Boolean(serverCamFp) && serverCamFp !== lastSeenFp;

        if (envCameraChangedExternally) {
          saveEnvCameraFingerprint(serverCamFp);
          setConfig((prev) => {
            const merged = mergeWindowsRuntimeOverrides(prev, serviceCfg, launchOpts);
            replaceCameraCalibrationOverrides(extractCameraCalibrationFromConfig(merged));
            return merged;
          });
        } else {
          setConfig((prev) => ({
            ...mergeWindowsRuntimeOverrides(prev, serviceCfg, launchOpts),
            ...loadCameraCalibrationOverrides(),
          }));
        }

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
    }).then(async (res) => {
      if (cancelled) return;
      if (res.ok) {
        setSignalState('connected');
        return;
      }
      const ping = await pingBackendDevice(config);
      if (cancelled) return;
      setSignalState(ping.ok ? 'connected' : 'disconnected');
    });

    return () => {
      cancelled = true;
    };
  }, [config.executionMode, config.signalServer, config.kioskApiBase]);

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

  const cameraEnvSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (cameraEnvSaveTimerRef.current !== null) {
        window.clearTimeout(cameraEnvSaveTimerRef.current);
        cameraEnvSaveTimerRef.current = null;
      }
    };
  }, []);

  const handleUpdateConfig = useCallback((partial: Partial<GateConfig>) => {
    const camOverrides = extractCameraCalibrationFromConfig(partial);
    const hasCameraChange = Object.keys(camOverrides).length > 0;
    if (hasCameraChange) {
      saveCameraCalibrationOverrides(camOverrides);
    }
    setConfig((prev) => {
      const next = { ...prev, ...partial };
      if (hasCameraChange) {
        if (cameraEnvSaveTimerRef.current !== null) {
          window.clearTimeout(cameraEnvSaveTimerRef.current);
        }
        cameraEnvSaveTimerRef.current = window.setTimeout(() => {
          cameraEnvSaveTimerRef.current = null;
          const envUpdates = buildCameraEnvUpdates(next);
          void saveKioskEnvConfig(envUpdates).then((res) => {
            if (res.ok && res.runtimeConfig) {
              saveEnvCameraFingerprint(buildCameraConfigFingerprint(res.runtimeConfig));
            }
          });
        }, 350);
      }
      return next;
    });
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    void toggleKioskFullscreen().then((next) => setIsFullscreen(next));
  }, []);

  return (
    <KioskErrorBoundary>
      {activeView === 'kiosk_cameras' ? (
        <CameraSettingsPage
          config={config}
          onUpdateConfig={handleUpdateConfig}
          onBack={() => navigateTo(lastKioskView)}
        />
      ) : (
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
      )}
    </KioskErrorBoundary>
  );
}
