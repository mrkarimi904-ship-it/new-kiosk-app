import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  RotateCw,
  Save,
  Sliders,
  Zap,
} from 'lucide-react';
import { CARD_SAMPLE_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  generateAppConfigXml,
  normalizeRotation,
  toPersianNumbers,
} from '../core/kioskLogic';
import type { GateConfig } from '../core/types';
import { probeEndpoint } from '../services/gateApi';

interface AdvancedSettingsViewProps {
  config: GateConfig;
  onSave: (nextConfig: GateConfig) => void;
  onResetDefaults: () => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}

export function AdvancedSettingsView({
  config,
  onSave,
  onResetDefaults,
  onLog,
}: AdvancedSettingsViewProps) {
  const [draft, setDraft] = useState<GateConfig>(config);
  const [previewTarget, setPreviewTarget] = useState<'face' | 'cart' | 'doc'>('face');
  const [previewAngle, setPreviewAngle] = useState<number>(config.faceCameraRotation);
  const [relayStatus, setRelayStatus] = useState<string>('');
  const [savedNotice, setSavedNotice] = useState<boolean>(false);

  const handleField = <K extends keyof GateConfig>(key: K, val: GateConfig[K]) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
    setSavedNotice(false);
  };

  const handleTestRelay = async () => {
    setRelayStatus('در حال ارسال فرمان تست رله...');
    const res = await probeEndpoint({
      type: 'http',
      url: draft.gateRelayAddress,
      method: 'GET',
      simulationMode: draft.executionMode === 'simulation',
    });
    if (res.ok) {
      setRelayStatus(`تست رله موفق (HTTP ${res.status ?? 200})`);
      onLog('INFO', `تست رله محلی موفق: ${draft.gateRelayAddress}`);
    } else {
      setRelayStatus(`تست رله ناموفق (${res.error || 'خطای اتصال'})`);
      onLog('ERROR', `تست رله محلی ناموفق: ${draft.gateRelayAddress}`);
    }
  };

  const handleApplyPreviewRotation = () => {
    const angle =
      previewTarget === 'face'
        ? normalizeRotation(draft.faceCameraRotation)
        : previewTarget === 'cart'
          ? normalizeRotation(draft.madrakCameraRotationCart)
          : normalizeRotation(draft.madrakCameraRotationDocs);
    setPreviewAngle(angle);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: GateConfig = {
      ...draft,
      faceCenterThreshold: Math.max(5, Number(draft.faceCenterThreshold) || 50),
      faceCameraRotation: normalizeRotation(draft.faceCameraRotation),
      madrakCameraRotationCart: normalizeRotation(draft.madrakCameraRotationCart),
      madrakCameraRotationDocs: normalizeRotation(draft.madrakCameraRotationDocs),
      faceCameraIndex: Math.max(0, Number(draft.faceCameraIndex) || 0),
      madrakCameraIndex: Math.max(0, Number(draft.madrakCameraIndex) || 0),
    };
    onSave(cleaned);
    setSavedNotice(true);
    onLog('INFO', 'تنظیمات پیشرفته App.config با موفقیت ذخیره و اعمال شد.');
  };

  const handleExportXml = () => {
    const xml = generateAppConfigXml(draft);
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'App.config';
    a.click();
    URL.revokeObjectURL(url);
    onLog('INFO', 'خروجی فایل استاندارد App.config دانلود شد.');
  };

  return (
    <form
      onSubmit={handleSave}
      className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8"
    >
      <div className="flex flex-col justify-between gap-4 border-b border-slate-800/80 pb-4 md:flex-row md:items-center">
        <div>
          <h1 className="text-xl font-bold text-slate-50 sm:text-2xl">
            تنظیمات پیشرفته و کلیدهای App.config
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            ویرایش مستقیم تمام پارامترهای آدرس سرور، رله گیت، آستانه مرکزیت چهره و زوایای چرخش دوربین‌ها
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportXml}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:border-slate-600"
          >
            <Download className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>دانلود App.config</span>
          </button>

          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 sm:text-sm"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>ذخیره تنظیمات</span>
          </button>
        </div>
      </div>

      {savedNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs font-semibold text-emerald-300"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          <span>تنظیمات ذخیره شد و در چرخه کیوسک اعمال گردید.</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left 7 cols: All App.config parameters */}
        <div className="space-y-6 lg:col-span-7">
          {/* Group 1: Endpoints */}
          <section className="space-y-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <h2 className="text-sm font-bold text-slate-100">
                اندپوینت‌های سرور و مشخصات شعبه
              </h2>
              <div
                role="group"
                aria-label="نسخه پروتکل API کیوسک"
                className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => handleField('apiMode', 'kiosk_v2')}
                  className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    draft.apiMode === 'kiosk_v2'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  API جدید (/api/Kiosk/*)
                </button>
                <button
                  type="button"
                  onClick={() => handleField('apiMode', 'legacy')}
                  className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    draft.apiMode === 'legacy'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  حالت سازگار قدیمی
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor="cfg-branch" className="block text-xs font-semibold text-slate-300">
                  نام شعبه / واحد قضایی (<span className="font-mono text-slate-400">branchName</span>)
                </label>
                <input
                  id="cfg-branch"
                  type="text"
                  value={draft.branchName}
                  onChange={(e) => handleField('branchName', e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="cfg-gate" className="block text-xs font-semibold text-slate-300">
                  شماره گیت (<span className="font-mono text-slate-400">gateNumber</span>)
                </label>
                <input
                  id="cfg-gate"
                  type="text"
                  dir="ltr"
                  value={draft.gateNumber}
                  onChange={(e) => handleField('gateNumber', e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cfg-kiosk-api-base" className="block text-xs font-semibold text-slate-300">
                آدرس پایه API جدید کیوسک (<span className="font-mono text-slate-400">kioskApiBase</span>)
              </label>
              <input
                id="cfg-kiosk-api-base"
                type="text"
                dir="ltr"
                value={draft.kioskApiBase}
                onChange={(e) => handleField('kioskApiBase', e.target.value)}
                placeholder="http://192.168.18.37"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                مسیرهای <span className="font-mono" dir="ltr">/api/Kiosk/Config · Branches · Verify · PreRegister · Queue · OpenGate · Health</span> از این آدرس ساخته می‌شوند.
              </p>
            </div>

            <div>
              <label htmlFor="cfg-server-path" className="block text-xs font-semibold text-slate-300">
                آدرس آپلود سازگار قدیمی (<span className="font-mono text-slate-400">serverPath</span>)
              </label>
              <input
                id="cfg-server-path"
                type="text"
                dir="ltr"
                value={draft.serverPath}
                onChange={(e) => handleField('serverPath', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cfg-signal" className="block text-xs font-semibold text-slate-300">
                آدرس هاب SignalR (<span className="font-mono text-slate-400">signalServer</span>)
              </label>
              <input
                id="cfg-signal"
                type="text"
                dir="ltr"
                value={draft.signalServer}
                onChange={(e) => handleField('signalServer', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="cfg-server-relay" className="block text-xs font-semibold text-slate-300">
                آدرس بازگشایی گیت از سرور (<span className="font-mono text-slate-400">serverRelayAddress</span>)
              </label>
              <input
                id="cfg-server-relay"
                type="text"
                dir="ltr"
                value={draft.serverRelayAddress}
                onChange={(e) => handleField('serverRelayAddress', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </section>

          {/* Group 2: Local Relay & Printer */}
          <section className="space-y-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
            <h2 className="text-sm font-bold text-slate-100">
              کنترل رله سخت‌افزاری و چاپگر
            </h2>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="cfg-gate-relay" className="block text-xs font-semibold text-slate-300">
                  آدرس رله محلی گیت (<span className="font-mono text-slate-400">gateRelayAddress</span>)
                </label>
                <input
                  id="cfg-gate-relay"
                  type="text"
                  dir="ltr"
                  value={draft.gateRelayAddress}
                  onChange={(e) => handleField('gateRelayAddress', e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={handleTestRelay}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-semibold text-amber-300 whitespace-nowrap hover:bg-amber-500/20"
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تست رله</span>
              </button>
            </div>

            {relayStatus && (
              <p className="text-xs text-slate-300">{relayStatus}</p>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-3 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.openGateLocal}
                  onChange={(e) => handleField('openGateLocal', e.target.checked)}
                  className="h-4 w-4 accent-amber-500"
                />
                <span>
                  بازگشایی مستقیم از رله محلی (
                  <span className="font-mono text-slate-400">openGateLocal</span>)
                </span>
              </label>

              <div>
                <label htmlFor="cfg-printer" className="block text-xs font-semibold text-slate-300">
                  نام چاپگر قبض
                </label>
                <input
                  id="cfg-printer"
                  type="text"
                  dir="ltr"
                  value={draft.printerName}
                  onChange={(e) => handleField('printerName', e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Right 5 cols: Camera Calibration & Live Rotation Tester */}
        <div className="space-y-6 lg:col-span-5">
          <section className="space-y-4 rounded-2xl border border-slate-800 bg-[#0F172A] p-6">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <Sliders className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>کالیبراسیون و زوایای چرخش دوربین‌ها</span>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="cfg-threshold" className="block text-xs font-semibold text-slate-300">
                  آستانه مرکزیت چهره (px)
                </label>
                <input
                  id="cfg-threshold"
                  type="number"
                  dir="ltr"
                  value={draft.faceCenterThreshold}
                  onChange={(e) =>
                    handleField('faceCenterThreshold', Number(e.target.value))
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cfg-face-rot" className="block text-xs font-semibold text-slate-300">
                  چرخش دوربین چهره (°)
                </label>
                <input
                  id="cfg-face-rot"
                  type="number"
                  dir="ltr"
                  value={draft.faceCameraRotation}
                  onChange={(e) =>
                    handleField('faceCameraRotation', Number(e.target.value))
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cfg-cart-rot" className="block text-xs font-semibold text-slate-300">
                  چرخش کارت ملی Cart (°)
                </label>
                <input
                  id="cfg-cart-rot"
                  type="number"
                  dir="ltr"
                  value={draft.madrakCameraRotationCart}
                  onChange={(e) =>
                    handleField('madrakCameraRotationCart', Number(e.target.value))
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cfg-doc-rot" className="block text-xs font-semibold text-slate-300">
                  چرخش شناسنامه Doc (°)
                </label>
                <input
                  id="cfg-doc-rot"
                  type="number"
                  dir="ltr"
                  value={draft.madrakCameraRotationDocs}
                  onChange={(e) =>
                    handleField('madrakCameraRotationDocs', Number(e.target.value))
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cfg-face-idx" className="block text-xs font-semibold text-slate-300">
                  ایندکس دوربین چهره
                </label>
                <input
                  id="cfg-face-idx"
                  type="number"
                  min={0}
                  max={9}
                  dir="ltr"
                  value={draft.faceCameraIndex}
                  onChange={(e) =>
                    handleField('faceCameraIndex', Number(e.target.value))
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="cfg-madrak-idx" className="block text-xs font-semibold text-slate-300">
                  ایندکس دوربین مدرک
                </label>
                <input
                  id="cfg-madrak-idx"
                  type="number"
                  min={0}
                  max={9}
                  dir="ltr"
                  value={draft.madrakCameraIndex}
                  onChange={(e) =>
                    handleField('madrakCameraIndex', Number(e.target.value))
                  }
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100"
                />
              </div>
            </div>

            {/* Live Rotation Tester */}
            <div className="border-t border-slate-800/80 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
                  {(
                    [
                      { id: 'face', label: 'چهره' },
                      { id: 'cart', label: 'کارت ملی' },
                      { id: 'doc', label: 'شناسنامه' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setPreviewTarget(t.id)}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        previewTarget === t.id
                          ? 'bg-slate-800 text-amber-400'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleApplyPreviewRotation}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-amber-500/50"
                >
                  <RotateCw className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>تست چرخش</span>
                </button>
              </div>

              <div className="mt-3 flex h-56 items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-[#060A13] p-4">
                <img
                  src={previewTarget === 'face' ? VISITOR_SAMPLE_URL : CARD_SAMPLE_URL}
                  alt="پیش‌نمایش چرخش دوربین"
                  referrerPolicy="no-referrer"
                  style={{ transform: `rotate(${previewAngle}deg)` }}
                  className="max-h-40 rounded-lg object-contain transition-transform duration-300"
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-400 tabular-nums">
                <span>زاویه اعمال‌شده در پیش‌نمایش</span>
                <span className="font-mono text-amber-300" dir="ltr">
                  {toPersianNumbers(previewAngle)}°
                </span>
              </div>
            </div>

            <div className="border-t border-slate-800/80 pt-3">
              <button
                type="button"
                onClick={() => {
                  onResetDefaults();
                  setSavedNotice(false);
                }}
                className="text-xs font-medium text-slate-400 underline-offset-4 hover:text-red-300 hover:underline"
              >
                بازگردانی همه پارامترها به مقادیر پیش‌فرض App.config
              </button>
            </div>
          </section>
        </div>
      </div>
    </form>
  );
}
