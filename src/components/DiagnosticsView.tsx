import { useEffect, useState } from 'react';
import {
  Activity,
  Camera,
  Cpu,
  Download,
  Globe,
  Loader2,
  Printer,
  Radio,
  RefreshCw,
  Terminal,
  Trash2,
  Wifi,
} from 'lucide-react';
import { CARD_SAMPLE_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  extractServerIp,
  getPersianDateTime,
  getTimeNow,
  toPersianNumbers,
} from '../core/kioskLogic';
import type {
  EndpointTrace,
  GateConfig,
  KioskQueueRecord,
  LogEntry,
  SignalConnectionState,
} from '../core/types';
import {
  fetchQueueRecord,
  fetchSystemHealth,
  imageUrlToCroppedDataUrls,
  postKioskHealth,
  probeEndpoint,
  runKioskCompare,
  runKioskLiveness,
  type SystemHealthPayload,
} from '../services/gateApi';
import { ThermalReceipt } from './ThermalReceipt';

interface DiagnosticsViewProps {
  config: GateConfig;
  signalState: SignalConnectionState;
  logs: LogEntry[];
  traces: EndpointTrace[];
  onSignalStateChange: (next: SignalConnectionState) => void;
  onResetDefaults: () => void;
  onResetCycle: () => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onTrace: (trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => void;
}

type DiagTab = 'api' | 'network' | 'signalr' | 'camera' | 'printer' | 'system';

const TABS: Array<{ id: DiagTab; label: string }> = [
  { id: 'api', label: 'تست API' },
  { id: 'network', label: 'تست شبکه' },
  { id: 'signalr', label: 'تست SignalR' },
  { id: 'camera', label: 'تست دوربین' },
  { id: 'printer', label: 'تست پرینتر' },
  { id: 'system', label: 'سیستم و لاگ‌ها' },
];

export function DiagnosticsView({
  config,
  signalState,
  logs,
  traces,
  onSignalStateChange,
  onResetDefaults,
  onResetCycle,
  onLog,
  onTrace,
}: DiagnosticsViewProps) {
  const [activeTab, setActiveTab] = useState<DiagTab>('api');
  const defaultIp = extractServerIp(config.kioskApiBase || config.signalServer) || '192.168.18.37';

  // Tab 1: API + Kiosk v2 Queue Lookup & Microservice Tests
  const [apiIp, setApiIp] = useState(defaultIp);
  const [apiPath, setApiPath] = useState('/api/Kiosk/Config');
  const [apiMethod, setApiMethod] = useState<'GET' | 'POST'>('GET');
  const [apiLoading, setApiLoading] = useState(false);
  const [apiStatus, setApiStatus] = useState<string>('آماده تست');
  const [apiBody, setApiBody] = useState<string>('');

  const [queueLookupId, setQueueLookupId] = useState<string>('1012');
  const [queueLookupLoading, setQueueLookupLoading] = useState<boolean>(false);
  const [queueRecord, setQueueRecord] = useState<KioskQueueRecord | null>(null);
  const [serviceActionLoading, setServiceActionLoading] = useState<string>('');

  // Tab 2: Network
  const [netIp, setNetIp] = useState(defaultIp);
  const [netLoading, setNetLoading] = useState(false);
  const [pingResult, setPingResult] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [portResult, setPortResult] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [netLatency, setNetLatency] = useState<number | null>(null);

  // Tab 3: SignalR
  const [sigIp, setSigIp] = useState(defaultIp);
  const [sigHubPath, setSigHubPath] = useState('/message');
  const [sigEvents, setSigEvents] = useState<string[]>([
    'RegisterGateInfo → GateNumber: ' + config.gateNumber,
    'Subscribed Events → refreshList, QUEUE_UPDATED',
  ]);

  // Tab 4: Camera
  const [selectedCam, setSelectedCam] = useState<number>(config.faceCameraIndex);
  const [camRunning, setCamRunning] = useState<boolean>(false);

  // Tab 5: Printer
  const [selectedPrinter, setSelectedPrinter] = useState<string>(config.printerName);
  const [printerStatus, setPrinterStatus] = useState<string>('آماده تست چاپ');

  // Tab 6: System Health
  const [health, setHealth] = useState<SystemHealthPayload | null>(null);
  const [toolFeedback, setToolFeedback] = useState<string>('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      const data = await fetchSystemHealth();
      if (active) setHealth(data);
    };
    load();
    const id = window.setInterval(load, 5000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const handleTestApi = async () => {
    if (!apiIp.trim()) return;
    setApiLoading(true);
    setApiStatus('در حال ارسال درخواست...');
    const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
    const url = `http://${apiIp.trim()}${normalizedPath}`;
    const res = await probeEndpoint({
      type: 'http',
      url,
      method: apiMethod,
      simulationMode: config.executionMode === 'simulation',
    });
    setApiLoading(false);
    onTrace({
      method: apiMethod,
      url,
      detail: 'تست دستی از کنسول عیب‌یابی',
      status: res.ok ? 'ok' : 'error',
      responsePreview: res.body || res.error,
    });
    if (res.ok) {
      setApiStatus(`موفق — HTTP ${res.status ?? 200} (${res.latencyMs ?? 10}ms)`);
      setApiBody(res.body || 'OK');
      onLog('INFO', `Diagnostic API OK: ${apiMethod} ${url}`);
    } else {
      setApiStatus(`ناموفق — ${res.error || `HTTP ${res.status}`}`);
      setApiBody(res.body || res.error || 'خطای اتصال');
      onLog('ERROR', `Diagnostic API Failed: ${apiMethod} ${url}`);
    }
  };

  const handleLookupQueue = async () => {
    if (!queueLookupId.trim()) return;
    setQueueLookupLoading(true);
    const res = await fetchQueueRecord(config, queueLookupId.trim());
    setQueueLookupLoading(false);
    onTrace({
      method: 'GET',
      url: res.url,
      detail: `استعلام نوبت (${queueLookupId.trim()})`,
      status: res.ok ? 'ok' : 'error',
      responsePreview: res.rawBody || res.error,
    });
    if (res.ok && res.record) {
      setQueueRecord(res.record);
      setApiStatus(`استعلام نوبت ${queueLookupId.trim()} موفق`);
      setApiBody(res.rawBody || JSON.stringify(res.record, null, 2));
      onLog('INFO', `استعلام GET /api/Kiosk/Queue/${queueLookupId.trim()} موفق بود.`);
    } else {
      setQueueRecord(null);
      setApiStatus(`خطا در استعلام نوبت: ${res.error || 'یافت نشد'}`);
      setApiBody(res.rawBody || res.error || 'Record not found');
      onLog('ERROR', `استعلام GET /api/Kiosk/Queue/${queueLookupId.trim()} ناموفق بود.`);
    }
  };

  const handleRunKioskMicroservice = async (kind: 'liveness' | 'compare' | 'health') => {
    setServiceActionLoading(kind);
    if (kind === 'liveness') {
      const sample = await imageUrlToCroppedDataUrls(VISITOR_SAMPLE_URL, {
        rx: 0.38,
        ry: 0.14,
        rw: 0.25,
        rh: 0.36,
      });
      const res = await runKioskLiveness(config, sample.cropDataUrl);
      setApiStatus(`زنده‌سنجی: ${res.isLive ? 'تائید (real)' : 'رد (spoof)'}`);
      setApiBody(JSON.stringify(res, null, 2));
      onTrace({
        method: 'POST',
        url: res.url,
        detail: `Liveness (score=${res.livenessScore})`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.message,
      });
      onLog(res.ok ? 'INFO' : 'ERROR', `POST /api/Kiosk/Liveness → ${res.livenessLabel} (${res.livenessScore})`);
    } else if (kind === 'compare') {
      const [face, doc] = await Promise.all([
        imageUrlToCroppedDataUrls(VISITOR_SAMPLE_URL, { rx: 0.38, ry: 0.14, rw: 0.25, rh: 0.36 }),
        imageUrlToCroppedDataUrls(CARD_SAMPLE_URL, { rx: 0.23, ry: 0.4, rw: 0.16, rh: 0.34 }),
      ]);
      const res = await runKioskCompare(config, face.cropDataUrl, doc.cropDataUrl, false);
      setApiStatus(`تطبیق چهره: ${res.matched ? 'تائید' : 'عدم تطابق'} (${Math.round(res.compareScore * 100)}٪)`);
      setApiBody(JSON.stringify(res, null, 2));
      onTrace({
        method: 'POST',
        url: res.url,
        detail: `Compare (score=${res.compareScore}, min=${res.minCompareScore})`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.message,
      });
      onLog(res.ok ? 'INFO' : 'ERROR', `POST /api/Kiosk/Compare → matched=${res.matched} (${res.compareScore})`);
    } else {
      const current = health || (await fetchSystemHealth());
      const res = await postKioskHealth(config, current);
      setApiStatus(res.ok ? 'گزارش سلامت POST /api/Kiosk/Health ارسال شد' : `خطا: ${res.error}`);
      setApiBody(JSON.stringify({ request: current, response: res }, null, 2));
      onTrace({
        method: 'POST',
        url: res.url,
        detail: `HealthReport (CPU=${current.CpuUsage}%)`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.receivedAt || res.error,
      });
      onLog(res.ok ? 'INFO' : 'ERROR', `POST /api/Kiosk/Health → ${res.ok ? 'OK' : res.error}`);
    }
    setServiceActionLoading('');
  };

  const handleTestNetwork = async () => {
    if (!netIp.trim()) return;
    setNetLoading(true);
    setPingResult('idle');
    setPortResult('idle');
    const res = await probeEndpoint({
      type: 'tcp',
      host: netIp.trim(),
      port: 80,
      simulationMode: config.executionMode === 'simulation',
    });
    setNetLoading(false);
    setNetLatency(res.latencyMs ?? null);
    setPingResult(res.ok ? 'ok' : 'fail');
    setPortResult(res.ok ? 'ok' : 'fail');
    onLog(
      res.ok ? 'INFO' : 'ERROR',
      `تست شبکه برای ${netIp.trim()} (پورت ۸۰): ${res.ok ? 'باز و در دسترس' : 'عدم پاسخ'}`
    );
  };

  const handleSignalConnect = async () => {
    const url = `http://${sigIp.trim()}${sigHubPath.startsWith('/') ? sigHubPath : `/${sigHubPath}`}`;
    onSignalStateChange('reconnecting');
    setSigEvents((prev) => [`در حال اتصال به ${url} (WebSockets)...`, ...prev]);
    const res = await probeEndpoint({
      type: 'http',
      url,
      method: 'GET',
      simulationMode: config.executionMode === 'simulation',
    });
    if (res.ok) {
      onSignalStateChange('connected');
      setSigEvents((prev) => [
        `اتصال برقرار شد · Invoke RegisterGateInfo({ GateNumber: "${config.gateNumber}", GateType: 0 })`,
        ...prev,
      ]);
      onLog('INFO', `SignalR متصل شد: ${url}`);
    } else {
      onSignalStateChange('disconnected');
      setSigEvents((prev) => [
        `خطا در اتصال به ${url}: ${res.error || res.status}`,
        ...prev,
      ]);
      onLog('ERROR', `SignalR Error: ${res.error || url}`);
    }
  };

  const handleSendHealthNow = async () => {
    const data = await fetchSystemHealth();
    setHealth(data);
    setSigEvents((prev) => [
      `Invoke HealthReport → DeviceId: ${data.DeviceId}, CPU: ${data.CpuUsage}%, RAM: ${data.MemoryUsage}MB, Status: OK`,
      ...prev,
    ]);
    onLog('INFO', `گزارش سلامت HealthReport به هاب ارسال شد (CPU ${data.CpuUsage}%).`);
  };

  const handleExportLogs = () => {
    const text = logs
      .map((l) => `[${l.timestamp}] [${l.level}] ${l.message}`)
      .join('\n');
    const blob = new Blob([text || 'No logs yet'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dadban_log.txt';
    a.click();
    URL.revokeObjectURL(url);
    setToolFeedback('فایل dadban_log.txt با موفقیت دانلود شد.');
  };

  const formatUptime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${toPersianNumbers(h)} ساعت و ${toPersianNumbers(m)} دقیقه و ${toPersianNumbers(s)} ثانیه`;
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800/80 pb-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-xl font-bold text-slate-50 sm:text-2xl">
            کنسول عیب‌یابی و پایش سخت‌افزار گیت
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            آزمون مجزای API، شبکه، هاب SignalR، دوربین‌ها، چاپگر و وضعیت منابع سیستم (مطابق DiagnosticForm)
          </p>
        </div>

        {/* Segmented Tab Bar */}
        <div
          role="tablist"
          aria-label="بخش‌های عیب‌یابی"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-slate-800 text-amber-400'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      {activeTab === 'api' && (
        <section className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-5">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
                <Globe className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <span>آزمون مستقیم اندپوینت‌های کیوسک و سرور</span>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="col-span-2">
                  <label htmlFor="diag-api-ip" className="block text-xs font-semibold text-slate-300">
                    آدرس IP سرور
                  </label>
                  <input
                    id="diag-api-ip"
                    type="text"
                    dir="ltr"
                    value={apiIp}
                    onChange={(e) => setApiIp(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="diag-api-method" className="block text-xs font-semibold text-slate-300">
                    متد
                  </label>
                  <select
                    id="diag-api-method"
                    value={apiMethod}
                    onChange={(e) => setApiMethod(e.target.value as 'GET' | 'POST')}
                    className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-sm text-amber-300 focus:border-amber-400 focus:outline-none"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="diag-api-path" className="block text-xs font-semibold text-slate-300">
                  مسیر API
                </label>
                <input
                  id="diag-api-path"
                  type="text"
                  dir="ltr"
                  value={apiPath}
                  onChange={(e) => setApiPath(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(
                    [
                      { path: '/api/Kiosk/Config', method: 'GET' },
                      { path: '/api/Kiosk/Branches', method: 'GET' },
                      { path: `/api/Kiosk/OpenGate?gateNumber=${config.gateNumber}`, method: 'POST' },
                      { path: '/api/Kiosk/Queue/1012', method: 'GET' },
                      { path: '/Device/ping', method: 'GET' },
                      { path: '/UiData/BranchName', method: 'GET' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.path}
                      type="button"
                      onClick={() => {
                        setApiPath(preset.path);
                        setApiMethod(preset.method);
                      }}
                      className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-amber-500/50 hover:text-amber-300"
                      dir="ltr"
                    >
                      {preset.method} {preset.path}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={apiLoading}
                onClick={handleTestApi}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
              >
                {apiLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>اجرای تست API</span>
              </button>

              {/* Quick Kiosk v2 Microservice Triggers */}
              <div className="border-t border-slate-800/80 pt-4">
                <div className="text-xs font-semibold text-slate-300">
                  آزمون مستقیم سرویس‌های بیومتریک و سلامت کیوسک
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={serviceActionLoading !== ''}
                    onClick={() => handleRunKioskMicroservice('liveness')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-[11px] font-semibold text-slate-200 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-60"
                  >
                    {serviceActionLoading === 'liveness' ? 'در حال تست...' : 'تست Liveness'}
                  </button>
                  <button
                    type="button"
                    disabled={serviceActionLoading !== ''}
                    onClick={() => handleRunKioskMicroservice('compare')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-[11px] font-semibold text-slate-200 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-60"
                  >
                    {serviceActionLoading === 'compare' ? 'در حال تست...' : 'تست Compare'}
                  </button>
                  <button
                    type="button"
                    disabled={serviceActionLoading !== ''}
                    onClick={() => handleRunKioskMicroservice('health')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-[11px] font-semibold text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-60"
                  >
                    {serviceActionLoading === 'health' ? 'در حال ارسال...' : 'ارسال Health'}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-7">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-100">پاسخ دریافتی سرور</h2>
                <span className="text-xs font-medium text-slate-300">{apiStatus}</span>
              </div>
              <pre
                dir="ltr"
                className="mt-3 min-h-[260px] flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-emerald-300"
              >
                {apiBody || '// پس از اجرای تست یا استعلام نوبت، بدنه پاسخ سرور در این بخش نمایش داده می‌شود.'}
              </pre>
            </div>
          </div>

          {/* Queue Lookup Widget: GET /api/Kiosk/Queue/{turnOrRecordId} */}
          <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="text-sm font-bold text-slate-100">
                  استعلام وضعیت نوبت، شعبه مقصد و همراهان
                </h2>
                <p className="mt-1 font-mono text-xs text-slate-400" dir="ltr">
                  GET /api/Kiosk/Queue/&#123;turnOrRecordId&#125;
                </p>
              </div>
              <div className="flex items-end gap-2.5">
                <div>
                  <label htmlFor="diag-queue-id" className="block text-[11px] font-semibold text-slate-300">
                    شماره نوبت یا شناسه صف (مثلاً 1012 یا gq-154)
                  </label>
                  <input
                    id="diag-queue-id"
                    type="text"
                    dir="ltr"
                    value={queueLookupId}
                    onChange={(e) => setQueueLookupId(e.target.value)}
                    className="mt-1 w-48 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={queueLookupLoading}
                  onClick={handleLookupQueue}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {queueLookupLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>استعلام نوبت</span>
                </button>
              </div>
            </div>

            {queueRecord && (
              <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-800/80 pt-4 text-xs sm:grid-cols-4">
                <div>
                  <div className="text-slate-400">نوبت / شناسه صف</div>
                  <div className="mt-1 font-bold text-slate-100 tabular-nums">
                    {toPersianNumbers(queueRecord.turnNumber)} ·{' '}
                    <span className="font-mono text-emerald-400" dir="ltr">
                      {queueRecord.id}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">شعبه و موقعیت</div>
                  <div className="mt-1 font-bold text-slate-100">
                    {queueRecord.departmentName || 'تعیین نشده'}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {[queueRecord.building, queueRecord.floor, queueRecord.roomNumber ? `اتاق ${queueRecord.roomNumber}` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">مراجع و مسئول</div>
                  <div className="mt-1 font-semibold text-slate-100">
                    {queueRecord.fullName || '—'} {queueRecord.visitPurpose ? `(${queueRecord.visitPurpose})` : ''}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    مسئول: {queueRecord.hostName || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">همراهان ({toPersianNumbers(queueRecord.companionsCount)} نفر)</div>
                  <div className="mt-1 space-y-0.5 text-slate-200">
                    {queueRecord.companions.length === 0 ? (
                      <span className="text-slate-500">بدون همراه</span>
                    ) : (
                      queueRecord.companions.map((c, idx) => (
                        <div key={idx}>
                          {c.fullName} {c.relation ? `(${c.relation})` : ''}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {activeTab === 'network' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
            <Wifi className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>آزمون دسترس‌پذیری شبکه و پورت ۸۰</span>
          </div>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 max-w-md">
              <label htmlFor="diag-net-ip" className="block text-xs font-semibold text-slate-300">
                آدرس IP مقصد
              </label>
              <input
                id="diag-net-ip"
                type="text"
                dir="ltr"
                value={netIp}
                onChange={(e) => setNetIp(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={netLoading}
              onClick={handleTestNetwork}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {netLoading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>اجرای تست شبکه</span>
            </button>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="text-xs text-slate-400">وضعیت Ping</div>
              <div
                className={`mt-1 text-lg font-bold ${
                  pingResult === 'ok'
                    ? 'text-emerald-400'
                    : pingResult === 'fail'
                      ? 'text-red-400'
                      : 'text-slate-500'
                }`}
              >
                {pingResult === 'ok' ? 'موفق (OK)' : pingResult === 'fail' ? 'ناموفق' : '—'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="text-xs text-slate-400">وضعیت پورت ۸۰ (TCP)</div>
              <div
                className={`mt-1 text-lg font-bold ${
                  portResult === 'ok'
                    ? 'text-emerald-400'
                    : portResult === 'fail'
                      ? 'text-red-400'
                      : 'text-slate-500'
                }`}
              >
                {portResult === 'ok' ? 'باز (Open)' : portResult === 'fail' ? 'بسته (Closed)' : '—'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
              <div className="text-xs text-slate-400">زمان پاسخ‌دهی</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                {netLatency !== null ? `${toPersianNumbers(netLatency)} ms` : '—'}
              </div>
            </div>
          </div>
        </section>
      )}

      {activeTab === 'signalr' && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <Radio className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>مدیریت اتصال هاب SignalR</span>
            </div>

            <div>
              <label htmlFor="diag-sig-ip" className="block text-xs font-semibold text-slate-300">
                آدرس IP سرور
              </label>
              <input
                id="diag-sig-ip"
                type="text"
                dir="ltr"
                value={sigIp}
                onChange={(e) => setSigIp(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="diag-sig-hub" className="block text-xs font-semibold text-slate-300">
                مسیر Hub
              </label>
              <input
                id="diag-sig-hub"
                type="text"
                dir="ltr"
                value={sigHubPath}
                onChange={(e) => setSigHubPath(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-100"
              />
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleSignalConnect}
                className="flex-1 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                اتصال و ثبت گیت
              </button>
              <button
                type="button"
                onClick={() => {
                  onSignalStateChange('disconnected');
                  setSigEvents((prev) => ['اتصال SignalR به دستور اپراتور قطع شد.', ...prev]);
                }}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                قطع اتصال
              </button>
              <button
                type="button"
                onClick={handleSendHealthNow}
                className="w-full rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
              >
                ارسال دستی گزارش سلامت (HealthReport)
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-100">رویدادهای هاب SignalR</h2>
              <span
                className={`text-xs font-semibold ${
                  signalState === 'connected'
                    ? 'text-emerald-400'
                    : signalState === 'reconnecting'
                      ? 'text-amber-400'
                      : 'text-red-400'
                }`}
              >
                {signalState === 'connected'
                  ? 'متصل (Connected)'
                  : signalState === 'reconnecting'
                    ? 'در حال اتصال مجدد'
                    : 'قطع (Disconnected)'}
              </span>
            </div>
            <div className="mt-3 max-h-[260px] space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-slate-300">
              {sigEvents.map((ev, idx) => (
                <div key={idx} className="border-b border-slate-900 pb-2 last:border-0">
                  {ev}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {activeTab === 'camera' && (
        <section className="rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <Camera className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>آزمون دوربین‌های متصل به کیوسک (۰ تا ۹)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <label htmlFor="diag-cam-select" className="sr-only">
                انتخاب دوربین
              </label>
              <select
                id="diag-cam-select"
                value={selectedCam}
                onChange={(e) => setSelectedCam(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              >
                {Array.from({ length: 10 }, (_, i) => (
                  <option key={i} value={i}>
                    Camera {i}{' '}
                    {i === config.faceCameraIndex
                      ? '(دوربین چهره)'
                      : i === config.madrakCameraIndex
                        ? '(دوربین مدرک)'
                        : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={camRunning}
                onClick={() => {
                  setCamRunning(true);
                  onLog('INFO', `تست دوربین Camera ${selectedCam} آغاز شد.`);
                }}
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50"
              >
                شروع نمایش
              </button>
              <button
                type="button"
                disabled={!camRunning}
                onClick={() => setCamRunning(false)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 disabled:opacity-50"
              >
                توقف
              </button>
            </div>
          </div>

          <div className="mt-5 flex aspect-video max-h-[380px] w-full items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-[#060A13]">
            {camRunning ? (
              <img
                src={VISITOR_SAMPLE_URL}
                alt={`پیش‌نمایش دوربین ${selectedCam}`}
                referrerPolicy="no-referrer"
                className="h-full w-full object-contain"
              />
            ) : (
              <span className="text-xs text-slate-500">
                برای بررسی تصویر و سلامت فریم، دکمه «شروع نمایش» را انتخاب کنید.
              </span>
            )}
          </div>
        </section>
      )}

      {activeTab === 'printer' && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-7">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <Printer className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>آزمون چاپگر قبض نوبت (۶۰ میلی‌متری)</span>
            </div>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1 max-w-sm">
                <label htmlFor="diag-printer-select" className="block text-xs font-semibold text-slate-300">
                  انتخاب چاپگر
                </label>
                <select
                  id="diag-printer-select"
                  value={selectedPrinter}
                  onChange={(e) => setSelectedPrinter(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                >
                  <option value="POS80">POS80 (پیش‌فرض کیوسک)</option>
                  <option value="POS58">POS58</option>
                  <option value="Microsoft Print to PDF">Microsoft Print to PDF</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  setPrinterStatus(`صفحه تست با موفقیت به چاپگر ${selectedPrinter} ارسال شد.`);
                  onLog('INFO', `Test Print OK روی چاپگر ${selectedPrinter}`);
                  window.print();
                }}
                className="rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-400"
              >
                چاپ صفحه تست (Test Print)
              </button>
            </div>

            <p className="mt-4 text-xs text-emerald-400">{printerStatus}</p>
          </div>

          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-5">
            <div className="mb-4 text-xs font-bold text-slate-300">
              پیش‌نمایش واقعی پرینت شماره مراجعه‌کننده ({selectedPrinter})
            </div>
            <ThermalReceipt
              showPrinterSlot
              receipt={{
                ticketNumber: '1319',
                queueRecordId: 'gq-154',
                jalaliDate: getPersianDateTime(new Date(), true),
                timeStr: getTimeNow(new Date()),
                branchName: config.branchName,
                gateNumber: config.gateNumber,
                printerName: selectedPrinter,
                madrakType: 'Cart',
                departmentName: 'شعبه اول بازپرسی',
                departmentLocation: 'ساختمان مرکزی · طبقه دوم · اتاق ۲۰۱-۲۰۴',
                hostName: 'دکتر کریمی',
                companionsCount: 1,
              }}
              onPrint={() => {
                setPrinterStatus(`قبض نمونه روی چاپگر ${selectedPrinter} ارسال شد.`);
                onLog('INFO', `چاپ نمونه قبض نوبت روی ${selectedPrinter}`);
                window.print();
              }}
            />
          </div>
        </section>
      )}

      {activeTab === 'system' && (
        <section className="space-y-6">
          {/* HealthReporter Metrics */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>مصرف پردازنده (CPU)</span>
                <Cpu className="h-4 w-4 text-amber-400" aria-hidden="true" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-50 tabular-nums">
                {health ? `${toPersianNumbers(health.CpuUsage)}٪` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                شناسه دستگاه: {health?.DeviceId || '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>حافظه رم (RAM)</span>
                <Activity className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-50 tabular-nums">
                {health ? `${toPersianNumbers(health.RamPercent ?? 0)}٪` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {health
                  ? `${toPersianNumbers(health.MemoryUsage)} MB مصرف سرویس`
                  : '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5">
              <div className="text-xs text-slate-400">فضای دیسک</div>
              <div className="mt-2 font-mono text-2xl font-bold text-slate-50 tabular-nums">
                {health ? `${toPersianNumbers(health.DiskUsagePercent)}٪` : '—'}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {health
                  ? `آزاد: ${toPersianNumbers(Math.round(health.DiskFreeMB / 1024))} GB از ${toPersianNumbers(Math.round(health.DiskTotalMB / 1024))} GB`
                  : '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5">
              <div className="text-xs text-slate-400">مدت فعالیت (Uptime)</div>
              <div className="mt-2 text-sm font-bold text-slate-100 leading-relaxed">
                {health ? formatUptime(health.UptimeSeconds) : '—'}
              </div>
              <div className="mt-1 text-[11px] text-emerald-400">
                گزارش دوره‌ای هر ۱۵ دقیقه
              </div>
            </div>
          </div>

          {/* System Tools + Endpoint Traces + dadban_log.txt */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-3 rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-4">
              <h2 className="text-sm font-bold text-slate-100">ابزارهای نگهداری سیستم</h2>
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onResetCycle();
                    setToolFeedback('چرخه کیوسک و صف فریم‌ها مجدداً راه‌اندازی شد.');
                  }}
                  className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:border-amber-500/40"
                >
                  <span>راه‌اندازی مجدد چرخه کیوسک</span>
                  <RefreshCw className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleExportLogs}
                  className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs font-medium text-slate-200 hover:border-amber-500/40"
                >
                  <span>خروجی فایل لاگ (dadban_log.txt)</span>
                  <Download className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onResetDefaults();
                    setToolFeedback('تنظیمات App.config به مقادیر پیش‌فرض بازگردانی شد.');
                  }}
                  className="flex w-full items-center justify-between rounded-lg border border-red-500/30 bg-red-950/20 px-3.5 py-2.5 text-xs font-medium text-red-300 hover:bg-red-950/40"
                >
                  <span>پاک‌سازی و بازنشانی AppConfig</span>
                  <Trash2 className="h-3.5 w-3.5 text-red-400" aria-hidden="true" />
                </button>
              </div>
              {toolFeedback && (
                <p className="pt-2 text-xs text-emerald-400">{toolFeedback}</p>
              )}
            </div>

            <div className="space-y-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-8">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
                  <Terminal className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span>تاریخچه فراخوانی اندپوینت‌ها و لاگ دادبان</span>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  Logs/dadban_log.txt
                </span>
              </div>

              {traces.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950">
                  <table className="w-full text-right text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="px-3 py-2 font-medium">زمان</th>
                        <th className="px-3 py-2 font-medium">متد</th>
                        <th className="px-3 py-2 font-medium">اندپوینت</th>
                        <th className="px-3 py-2 font-medium">وضعیت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-900 font-mono text-[11px]">
                      {traces.slice(0, 6).map((tr) => (
                        <tr key={tr.id}>
                          <td className="px-3 py-2 text-slate-400 tabular-nums">{tr.timestamp}</td>
                          <td className="px-3 py-2 text-amber-300">{tr.method}</td>
                          <td className="max-w-[280px] truncate px-3 py-2 text-slate-200" dir="ltr">
                            {tr.url}
                          </td>
                          <td
                            className={`px-3 py-2 font-sans font-semibold ${
                              tr.status === 'ok' ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {tr.status === 'ok' ? 'موفق' : 'خطا'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="max-h-[220px] space-y-1.5 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px]">
                {logs.length === 0 ? (
                  <div className="text-slate-500">هنوز رویدادی ثبت نشده است.</div>
                ) : (
                  logs.map((entry) => (
                    <div key={entry.id} className="leading-relaxed">
                      <span className="text-slate-500">[{entry.timestamp}]</span>{' '}
                      <span
                        className={
                          entry.level === 'ERROR'
                            ? 'text-red-400'
                            : entry.level === 'WARN'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }
                      >
                        [{entry.level}]
                      </span>{' '}
                      <span className="text-slate-200">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
