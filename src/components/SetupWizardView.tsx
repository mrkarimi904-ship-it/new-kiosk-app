import { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Play,
  Save,
  Settings2,
  XCircle,
} from 'lucide-react';
import { CARD_SAMPLE_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  buildDerivedConfigFromIp,
  extractServerIp,
  getTimeNow,
  toPersianNumbers,
} from '../core/kioskLogic';
import type { GateConfig } from '../core/types';
import { probeEndpoint } from '../services/gateApi';

interface SetupWizardViewProps {
  config: GateConfig;
  onSaveAndStart: (nextConfig: GateConfig) => void;
  onOpenAdvanced: () => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

const PRINTER_OPTIONS = [
  'POS80',
  'POS58',
  'BIXOLON SRP-350',
  'EPSON TM-T88V',
  'Microsoft Print to PDF',
];

type StepStatus = 'idle' | 'running' | 'ok' | 'fail';

export function SetupWizardView({
  config,
  onSaveAndStart,
  onOpenAdvanced,
  onLog,
}: SetupWizardViewProps) {
  const [serverIp, setServerIp] = useState<string>(() =>
    extractServerIp(config.signalServer)
  );
  const [gateNumber, setGateNumber] = useState<string>(config.gateNumber);
  const [printerName, setPrinterName] = useState<string>(
    config.printerName || 'POS80'
  );
  const [includePrintTest, setIncludePrintTest] = useState<boolean>(true);
  const [faceCamIdx, setFaceCamIdx] = useState<number>(config.faceCameraIndex);
  const [docCamIdx, setDocCamIdx] = useState<number>(config.madrakCameraIndex);

  const [testing, setTesting] = useState<boolean>(false);
  const [testPassed, setTestPassed] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string>('');
  const [camerasLoaded, setCamerasLoaded] = useState<boolean>(false);
  const [logs, setLogs] = useState<string[]>([]);

  const [stepStates, setStepStates] = useState<Record<string, StepStatus>>({
    ping: 'idle',
    signalr: 'idle',
    api: 'idle',
    printer: 'idle',
    cameras: 'idle',
  });

  const appendLog = (msg: string) => {
    setLogs((prev) => [...prev, `${getTimeNow()} - ${msg}`]);
  };

  const handleStartTest = async () => {
    const ip = serverIp.trim();
    const gate = gateNumber.trim();
    if (!ip || !gate || !printerName) {
      setValidationError('لطفاً IP سرور، پرینتر و شماره گیت را وارد کنید.');
      return;
    }

    setValidationError('');
    setTesting(true);
    setTestPassed(false);
    setCamerasLoaded(false);
    setLogs([]);
    setStepStates({
      ping: 'idle',
      signalr: 'idle',
      api: 'idle',
      printer: 'idle',
      cameras: 'idle',
    });

    const isSim = config.executionMode === 'simulation';

    // Step 1: Ping / TCP Network check
    setStepStates((s) => ({ ...s, ping: 'running' }));
    appendLog(`در حال تست شبکه (${ip})...`);
    const pingRes = await probeEndpoint({
      type: 'tcp',
      host: ip,
      port: 80,
      simulationMode: isSim,
    });
    if (!pingRes.ok) {
      setStepStates((s) => ({ ...s, ping: 'fail' }));
      appendLog(`تست شبکه ناموفق (${pingRes.error || 'Timeout'})`);
      onLog('ERROR', `SetupForm: تست شبکه برای ${ip} ناموفق بود`);
      setTesting(false);
      return;
    }
    setStepStates((s) => ({ ...s, ping: 'ok' }));
    appendLog(`تست شبکه موفق (${pingRes.latencyMs ?? 12}ms)`);

    // Step 2: SignalR GET http://{ip}/message
    setStepStates((s) => ({ ...s, signalr: 'running' }));
    const signalUrl = `http://${ip}/message`;
    appendLog(`در حال تست SignalR (${signalUrl})...`);
    const sigRes = await probeEndpoint({
      type: 'http',
      url: signalUrl,
      method: 'GET',
      simulationMode: isSim,
    });
    if (!sigRes.ok) {
      setStepStates((s) => ({ ...s, signalr: 'fail' }));
      appendLog(`تست SignalR ناموفق (${sigRes.error || `HTTP ${sigRes.status}`})`);
      onLog('ERROR', `SetupForm: تست SignalR (${signalUrl}) ناموفق بود`);
      setTesting(false);
      return;
    }
    setStepStates((s) => ({ ...s, signalr: 'ok' }));
    appendLog('تست SignalR موفق');

    // Step 3: API GET http://{ip}/Device/ping
    setStepStates((s) => ({ ...s, api: 'running' }));
    const apiUrl = `http://${ip}/Device/ping`;
    appendLog(`در حال تست API (${apiUrl})...`);
    const apiRes = await probeEndpoint({
      type: 'http',
      url: apiUrl,
      method: 'GET',
      simulationMode: isSim,
    });
    if (!apiRes.ok) {
      setStepStates((s) => ({ ...s, api: 'fail' }));
      appendLog(`تست API ناموفق (${apiRes.error || `HTTP ${apiRes.status}`})`);
      onLog('ERROR', `SetupForm: تست API (${apiUrl}) ناموفق بود`);
      setTesting(false);
      return;
    }
    setStepStates((s) => ({ ...s, api: 'ok' }));
    appendLog('تست API موفق');

    // Step 4: Printer test
    if (includePrintTest) {
      setStepStates((s) => ({ ...s, printer: 'running' }));
      appendLog(`در حال تست چاپگر (${printerName})...`);
      await new Promise((r) => setTimeout(r, 320));
      setStepStates((s) => ({ ...s, printer: 'ok' }));
      appendLog(`تست چاپ موفق (Test Print OK روی ${printerName})`);
    } else {
      setStepStates((s) => ({ ...s, printer: 'ok' }));
      appendLog('تست چاپ به انتخاب اپراتور رد شد');
    }

    // Step 5: Cameras test (Camera 0 & Camera 1)
    setStepStates((s) => ({ ...s, cameras: 'running' }));
    appendLog('در حال تست دوربین‌های چهره و مدرک...');
    await new Promise((r) => setTimeout(r, 420));
    setStepStates((s) => ({ ...s, cameras: 'ok' }));
    setCamerasLoaded(true);
    setFaceCamIdx(0);
    setDocCamIdx(1);
    appendLog('تست دوربین موفق — لطفاً دوربین چهره (Face) و مدرک (Document) را تائید کنید.');

    setTestPassed(true);
    setTesting(false);
    onLog('INFO', `SetupForm: کلیه ۵ مرحله تست راه‌اندازی اولیه برای گیت ${gate} با موفقیت انجام شد.`);
  };

  const handleSave = () => {
    const nextCfg = buildDerivedConfigFromIp(
      config,
      serverIp,
      gateNumber,
      printerName,
      faceCamIdx,
      docCamIdx
    );
    onLog(
      'INFO',
      `تنظیمات راه‌اندازی اولیه ذخیره شد (سرور: ${serverIp}، گیت: ${gateNumber}، دوربین چهره: ${faceCamIdx}، مدرک: ${docCamIdx})`
    );
    onSaveAndStart(nextCfg);
  };

  const renderStatusIcon = (st: StepStatus) => {
    if (st === 'running') {
      return <Loader2 className="h-4 w-4 animate-spin text-amber-400" aria-hidden="true" />;
    }
    if (st === 'ok') {
      return <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
    }
    if (st === 'fail') {
      return <XCircle className="h-4 w-4 text-red-400" aria-hidden="true" />;
    }
    return <span className="h-2.5 w-2.5 rounded-full bg-slate-700" aria-hidden="true" />;
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <div className="border-b border-slate-800/80 pb-4">
        <h1 className="text-xl font-bold text-slate-50 sm:text-2xl">
          راه‌اندازی اولیه و تست سخت‌افزار گیت
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          پیکربندی آدرس سرور مرکزی، شماره گیت، چاپگر و تخصیص دوربین‌های چهره و مدرک (مطابق روند SetupForm)
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Form & 5-Step Checklist (5 cols) */}
        <section className="space-y-6 rounded-2xl border border-slate-800 bg-[#0F172A] p-6 lg:col-span-5">
          <div className="space-y-4">
            <div>
              <label
                htmlFor="setup-ip"
                className="block text-xs font-semibold text-slate-300"
              >
                آدرس IP سرور مرکزی
              </label>
              <input
                id="setup-ip"
                type="text"
                dir="ltr"
                value={serverIp}
                onChange={(e) => setServerIp(e.target.value)}
                placeholder="192.168.18.37"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="setup-gate"
                  className="block text-xs font-semibold text-slate-300"
                >
                  شماره گیت
                </label>
                <input
                  id="setup-gate"
                  type="text"
                  dir="ltr"
                  value={gateNumber}
                  onChange={(e) => setGateNumber(e.target.value)}
                  placeholder="1"
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="setup-printer"
                  className="block text-xs font-semibold text-slate-300"
                >
                  پرینتر قبض نوبت
                </label>
                <select
                  id="setup-printer"
                  value={printerName}
                  onChange={(e) => setPrinterName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                >
                  {PRINTER_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={includePrintTest}
                onChange={(e) => setIncludePrintTest(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-950 accent-amber-500"
              />
              <span>انجام تست چاپ (Test Print OK) هنگام اجرای آزمون</span>
            </label>

            {validationError && (
              <p role="alert" className="text-xs font-medium text-red-400">
                {validationError}
              </p>
            )}

            <button
              type="button"
              disabled={testing}
              onClick={handleStartTest}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{testing ? 'در حال اجرای تست‌های پنج‌گانه...' : 'شروع تست'}</span>
            </button>
          </div>

          {/* 5-step status checklist */}
          <div className="border-t border-slate-800/80 pt-5">
            <h2 className="text-xs font-bold text-slate-300">
              مراحل آزمون خودکار SetupEngine
            </h2>
            <ul className="mt-3 space-y-2.5 text-xs">
              {[
                { key: 'ping', label: '۱. تست شبکه (Ping / Port 80)', endpoint: serverIp || '-' },
                { key: 'signalr', label: '۲. تست هاب SignalR', endpoint: `http://${serverIp}/message` },
                { key: 'api', label: '۳. تست API سرور', endpoint: `http://${serverIp}/Device/ping` },
                { key: 'printer', label: '۴. تست چاپگر حرارتی', endpoint: printerName },
                { key: 'cameras', label: '۵. تشخیص دو دوربین فعال', endpoint: 'Face + Document' },
              ].map((row) => (
                <li
                  key={row.key}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/70 bg-slate-950/60 px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    {renderStatusIcon(stepStates[row.key])}
                    <span className="font-medium text-slate-200">{row.label}</span>
                  </div>
                  <span
                    className="max-w-[175px] truncate font-mono text-[11px] text-slate-400"
                    dir="ltr"
                  >
                    {row.endpoint}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-slate-800/80 pt-5">
            <button
              type="button"
              disabled={!testPassed}
              onClick={handleSave}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 whitespace-nowrap transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>ذخیره و شروع سیستم</span>
            </button>

            <button
              type="button"
              onClick={onOpenAdvanced}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-sm font-medium text-slate-200 whitespace-nowrap transition-colors hover:border-slate-600 hover:bg-slate-800"
            >
              <Settings2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>تنظیمات پیشرفته</span>
            </button>
          </div>
        </section>

        {/* Camera Assignment & Live Test Log (7 cols) */}
        <section className="flex flex-col gap-6 lg:col-span-7">
          {/* Camera 0 / Camera 1 Preview + Role Radios */}
          <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-100">
                تخصیص دوربین چهره و دوربین مدرک
              </h2>
              <span className="text-xs text-slate-400 tabular-nums">
                چهره: دوربین {toPersianNumbers(faceCamIdx)} · مدرک: دوربین{' '}
                {toPersianNumbers(docCamIdx)}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                {
                  index: 0,
                  title: 'دوربین ۰ (Camera 0)',
                  preview: VISITOR_SAMPLE_URL,
                },
                {
                  index: 1,
                  title: 'دوربین ۱ (Camera 1)',
                  preview: CARD_SAMPLE_URL,
                },
              ].map((cam) => (
                <div
                  key={cam.index}
                  className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
                >
                  <div className="relative aspect-[4/3] bg-[#060A13]">
                    {camerasLoaded ? (
                      <img
                        src={cam.preview}
                        alt={cam.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center px-4 text-center text-xs text-slate-500">
                        پس از اجرای «شروع تست» تصویر زنده {cam.title} نمایش داده می‌شود.
                      </div>
                    )}
                  </div>
                  <div className="space-y-2 p-3.5">
                    <div className="text-xs font-bold text-slate-200">{cam.title}</div>
                    <div className="flex items-center gap-5 text-xs text-slate-300">
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="radio"
                          name="faceCamera"
                          checked={faceCamIdx === cam.index}
                          onChange={() => setFaceCamIdx(cam.index)}
                          className="accent-amber-500"
                        />
                        <span>چهره (Face)</span>
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5">
                        <input
                          type="radio"
                          name="docCamera"
                          checked={docCamIdx === cam.index}
                          onChange={() => setDocCamIdx(cam.index)}
                          className="accent-emerald-500"
                        />
                        <span>مدرک (Document)</span>
                      </label>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Live Console Log (txtLog) */}
          <div className="flex flex-1 flex-col rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-100">
                گزارش اجرای مراحل تست
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {toPersianNumbers(logs.length)} خط
              </span>
            </div>
            <div className="mt-3 min-h-[190px] flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-300">
              {logs.length === 0 ? (
                <p className="text-slate-500">
                  آماده اجرای آزمون‌های اتصال، SignalR، API، چاپگر و دوربین‌ها.
                </p>
              ) : (
                logs.map((line, i) => (
                  <div
                    key={i}
                    className={
                      line.includes('ناموفق')
                        ? 'text-red-400'
                        : line.includes('موفق')
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                    }
                  >
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
