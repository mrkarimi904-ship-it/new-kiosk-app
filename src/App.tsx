import { useCallback, useEffect, useState } from 'react';
import { AdvancedSettingsView } from './components/AdvancedSettingsView';
import { AutoKioskScreen } from './components/AutoKioskScreen';
import { DiagnosticsView } from './components/DiagnosticsView';
import { KioskView } from './components/KioskView';
import { SetupWizardView } from './components/SetupWizardView';
import { TopNav } from './components/TopNav';
import {
  DEFAULT_CONFIG,
  getTimeNow,
  parseViewFromHash,
  viewToHash,
} from './core/kioskLogic';
import type {
  ActiveView,
  EndpointTrace,
  GateConfig,
  LogEntry,
  SignalConnectionState,
} from './core/types';
import { probeEndpoint } from './services/gateApi';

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
  const [activeView, setActiveView] = useState<ActiveView>(() =>
    parseViewFromHash(window.location.hash)
  );
  const [config, setConfig] = useState<GateConfig>(() => loadSavedConfig());
  const [signalState, setSignalState] = useState<SignalConnectionState>('connected');
  const [resetSignal, setResetSignal] = useState<number>(0);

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

  const [logs, setLogs] = useState<LogEntry[]>(() => [
    {
      id: 'init-1',
      timestamp: getTimeNow(),
      level: 'INFO',
      message: `سامانه گیت دادبان آماده به کار است (شعبه: ${DEFAULT_CONFIG.branchName} · گیت ${DEFAULT_CONFIG.gateNumber}).`,
    },
    {
      id: 'init-2',
      timestamp: getTimeNow(),
      level: 'INFO',
      message: `RegisterGateInfo و HealthReport برای هاب ${DEFAULT_CONFIG.signalServer} پیکربندی شد.`,
    },
  ]);

  const [traces, setTraces] = useState<EndpointTrace[]>([]);

  const addLog = useCallback((level: 'INFO' | 'WARN' | 'ERROR', message: string) => {
    setLogs((prev) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: getTimeNow(),
        level,
        message,
      },
      ...prev.slice(0, 149),
    ]);
  }, []);

  const addTrace = useCallback((trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => {
    setTraces((prev) => [
      {
        ...trace,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: getTimeNow(),
      },
      ...prev.slice(0, 49),
    ]);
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
      addLog(
        res.ok ? 'INFO' : 'WARN',
        res.ok
          ? `اتصال به هاب SignalR برقرار شد (${config.signalServer})`
          : `عدم دسترسی به هاب SignalR (${config.signalServer}) — شبکه محلی را بررسی کنید.`
      );
    });

    return () => {
      cancelled = true;
    };
  }, [config.executionMode, config.signalServer, addLog]);

  const handleUpdateConfig = useCallback((partial: Partial<GateConfig>) => {
    setConfig((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleResetDefaults = useCallback(() => {
    setConfig(DEFAULT_CONFIG);
    try {
      window.localStorage.removeItem(CONFIG_STORAGE_KEY);
    } catch {
      // Ignore
    }
    addLog('INFO', 'تنظیمات App.config به حالت پیش‌فرض کارخانه بازنشانی شد.');
  }, [addLog]);

  const handleResetCycle = useCallback(() => {
    navigateTo('kiosk_express');
    setResetSignal((n) => n + 1);
  }, [navigateTo]);

  // Dedicated full-screen automatic kiosk pages (Zero TopNav, zero extra UI, zero scrollbars)
  if (activeView === 'kiosk_express' || activeView === 'kiosk_branch') {
    return (
      <AutoKioskScreen
        key={activeView}
        variant={activeView === 'kiosk_branch' ? 'branch' : 'express'}
        config={config}
        signalState={signalState}
        onNavigate={navigateTo}
        onLog={addLog}
        onTrace={addTrace}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100">
      <TopNav
        activeView={activeView}
        signalState={signalState}
        onSelectView={navigateTo}
        onResetCycle={handleResetCycle}
      />

      <main>
        {activeView === 'kiosk' && (
          <KioskView
            config={config}
            signalState={signalState}
            resetSignal={resetSignal}
            onUpdateConfig={handleUpdateConfig}
            onLog={addLog}
            onTrace={addTrace}
          />
        )}

        {activeView === 'setup' && (
          <SetupWizardView
            config={config}
            onSaveAndStart={(nextCfg) => {
              setConfig(nextCfg);
              navigateTo('kiosk_express');
              setResetSignal((n) => n + 1);
            }}
            onOpenAdvanced={() => navigateTo('settings')}
            onLog={addLog}
          />
        )}

        {activeView === 'diagnostics' && (
          <DiagnosticsView
            config={config}
            signalState={signalState}
            logs={logs}
            traces={traces}
            onSignalStateChange={setSignalState}
            onResetDefaults={handleResetDefaults}
            onResetCycle={handleResetCycle}
            onLog={addLog}
            onTrace={addTrace}
          />
        )}

        {activeView === 'settings' && (
          <AdvancedSettingsView
            config={config}
            onSave={(nextCfg) => setConfig(nextCfg)}
            onResetDefaults={handleResetDefaults}
            onLog={addLog}
          />
        )}
      </main>
    </div>
  );
}
