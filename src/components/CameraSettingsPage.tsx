import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Camera,
  Check,
  Copy,
  CreditCard,
  FileCode2,
  FlipHorizontal2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import { CARD_SAMPLE_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  buildCameraConfigFingerprint,
  buildCameraEnvUpdates,
  getCameraVideoRotationClasses,
  normalizeCameraRotationDeg,
  rotateCameraStep90,
  toPersianNumbers,
  upsertEnvFileContent,
} from '../core/kioskLogic';
import type { CameraRotationDeg, VideoInputDescriptor } from '../core/kioskLogic';
import type { GateConfig, KioskTrafficMode } from '../core/types';
import { saveKioskEnvConfig } from '../services/gateApi';
import { enumerateKioskCameras, openDualKioskCameras } from '../utils/kioskCamera';

interface CameraSettingsPageProps {
  config: GateConfig;
  onUpdateConfig: (partial: Partial<GateConfig>) => void;
  onBack: () => void;
}

const ROTATION_ANGLES: CameraRotationDeg[] = [0, 90, 180, 270];
const CAMERA_INDICES = [0, 1, 2, 3] as const;

const TRAFFIC_MODE_OPTIONS: Array<{
  id: KioskTrafficMode;
  title: string;
  subtitle: string;
  envValue: string;
}> = [
  {
    id: 'normal_no_match',
    title: 'معمولی بدون تطبیق (پیش‌فرض)',
    subtitle: 'عکس چهره + کارت ملی بدون تطبیق خودکار',
    envValue: 'normal_no_compare',
  },
  {
    id: 'normal',
    title: 'معمولی با تطبیق',
    subtitle: 'چهره + کارت ملی + زنده‌سنجی و تطبیق',
    envValue: 'normal',
  },
  {
    id: 'fast_1',
    title: 'سریع ۱',
    subtitle: 'فقط ثبت عکس چهره بدون کارت ملی',
    envValue: 'fast_1',
  },
  {
    id: 'fast_2',
    title: 'سریع ۲',
    subtitle: 'فقط لمس دکمه دریافت شماره · بدون عکس',
    envValue: 'fast_2',
  },
];

function stopMediaStream(stream: MediaStream | null) {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // ignore track cleanup error
    }
  });
}

export function CameraSettingsPage({
  config,
  onUpdateConfig,
  onBack,
}: CameraSettingsPageProps) {
  const [cameras, setCameras] = useState<VideoInputDescriptor[]>([]);
  const [loadingCameras, setLoadingCameras] = useState<boolean>(true);
  const [cameraError, setCameraError] = useState<string>('');
  const [faceStream, setFaceStream] = useState<MediaStream | null>(null);
  const [madrakStream, setMadrakStream] = useState<MediaStream | null>(null);
  const [activeFaceLabel, setActiveFaceLabel] = useState<string>('');
  const [activeMadrakLabel, setActiveMadrakLabel] = useState<string>('');
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  const [savingEnv, setSavingEnv] = useState<boolean>(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
    detail?: string;
  } | null>(null);
  const [copiedEnv, setCopiedEnv] = useState<boolean>(false);

  const faceVideoRef = useRef<HTMLVideoElement | null>(null);
  const madrakVideoRef = useRef<HTMLVideoElement | null>(null);
  const faceStreamRef = useRef<MediaStream | null>(null);
  const madrakStreamRef = useRef<MediaStream | null>(null);

  const faceRot = normalizeCameraRotationDeg(config.faceCameraRotation);
  const cardRot = normalizeCameraRotationDeg(config.madrakCameraRotationCart);
  const docsRot = normalizeCameraRotationDeg(config.madrakCameraRotationDocs);
  const faceMirror = config.faceCameraMirror !== false;
  const madrakMirror = Boolean(config.madrakCameraMirror);
  const faceThreshold = Math.max(20, Math.min(120, Math.trunc(config.faceCenterThreshold || 50)));
  const activeTrafficMode: KioskTrafficMode = config.trafficMode || 'normal_no_match';

  const envUpdates = useMemo(() => buildCameraEnvUpdates(config), [config]);
  const envPreviewText = useMemo(
    () => upsertEnvFileContent('', envUpdates).trim(),
    [envUpdates]
  );

  // Discover all system video inputs and open live dual preview streams
  useEffect(() => {
    let cancelled = false;
    setLoadingCameras(true);

    const openStreams = async () => {
      stopMediaStream(faceStreamRef.current);
      faceStreamRef.current = null;
      stopMediaStream(madrakStreamRef.current);
      madrakStreamRef.current = null;

      const opened = await openDualKioskCameras({
        faceCameraIndex: config.faceCameraIndex,
        madrakCameraIndex: config.madrakCameraIndex,
        swapDualCameras: config.swapDualCameras,
        faceCameraDeviceId: config.faceCameraDeviceId,
        madrakCameraDeviceId: config.madrakCameraDeviceId,
        faceCameraLabel: config.faceCameraLabel,
        madrakCameraLabel: config.madrakCameraLabel,
      });

      let detectedList = opened.availableCameras;
      let errMsg = opened.permissionError || '';
      if (detectedList.length === 0) {
        const enumerated = await enumerateKioskCameras(false);
        detectedList = enumerated.cameras;
        if (!errMsg && enumerated.permissionError) {
          errMsg = enumerated.permissionError;
        }
      }

      if (cancelled) {
        stopMediaStream(opened.faceStream);
        stopMediaStream(opened.madrakStream);
        return;
      }

      faceStreamRef.current = opened.faceStream;
      madrakStreamRef.current = opened.madrakStream;
      setCameras(detectedList);
      setFaceStream(opened.faceStream);
      setMadrakStream(opened.madrakStream);
      setActiveFaceLabel(opened.faceLabel);
      setActiveMadrakLabel(opened.madrakLabel);
      setCameraError(errMsg);
      setLoadingCameras(false);
    };

    void openStreams();

    return () => {
      cancelled = true;
      stopMediaStream(faceStreamRef.current);
      faceStreamRef.current = null;
      stopMediaStream(madrakStreamRef.current);
      madrakStreamRef.current = null;
    };
  }, [
    config.faceCameraIndex,
    config.madrakCameraIndex,
    config.swapDualCameras,
    config.faceCameraDeviceId,
    config.madrakCameraDeviceId,
    config.faceCameraLabel,
    config.madrakCameraLabel,
    refreshNonce,
  ]);

  // Attach live streams to preview <video> elements
  useEffect(() => {
    if (faceVideoRef.current) {
      faceVideoRef.current.srcObject = faceStream;
      if (faceStream) {
        void faceVideoRef.current.play().catch(() => {});
      }
    }
  }, [faceStream]);

  useEffect(() => {
    if (madrakVideoRef.current) {
      madrakVideoRef.current.srcObject = madrakStream;
      if (madrakStream) {
        void madrakVideoRef.current.play().catch(() => {});
      }
    }
  }, [madrakStream]);

  const handleSelectFaceCamera = useCallback(
    (value: string) => {
      if (value === '__auto__') {
        onUpdateConfig({
          faceCameraDeviceId: '',
          faceCameraLabel: '',
        });
        return;
      }
      const idx = cameras.findIndex((c) => c.deviceId === value);
      const picked = idx >= 0 ? cameras[idx] : undefined;
      onUpdateConfig({
        faceCameraDeviceId: value,
        faceCameraLabel: picked?.label || '',
        faceCameraIndex: idx >= 0 ? idx : config.faceCameraIndex,
        swapDualCameras: false,
      });
    },
    [cameras, config.faceCameraIndex, onUpdateConfig]
  );

  const handleSelectMadrakCamera = useCallback(
    (value: string) => {
      if (value === '__auto__') {
        onUpdateConfig({
          madrakCameraDeviceId: '',
          madrakCameraLabel: '',
        });
        return;
      }
      const idx = cameras.findIndex((c) => c.deviceId === value);
      const picked = idx >= 0 ? cameras[idx] : undefined;
      onUpdateConfig({
        madrakCameraDeviceId: value,
        madrakCameraLabel: picked?.label || '',
        madrakCameraIndex: idx >= 0 ? idx : config.madrakCameraIndex,
        swapDualCameras: false,
      });
    },
    [cameras, config.madrakCameraIndex, onUpdateConfig]
  );

  const handleSwapCameras = useCallback(() => {
    const hasExplicitSelection = Boolean(
      config.faceCameraDeviceId ||
        config.madrakCameraDeviceId ||
        config.faceCameraLabel ||
        config.madrakCameraLabel
    );
    if (hasExplicitSelection) {
      onUpdateConfig({
        faceCameraDeviceId: config.madrakCameraDeviceId || '',
        madrakCameraDeviceId: config.faceCameraDeviceId || '',
        faceCameraLabel: config.madrakCameraLabel || '',
        madrakCameraLabel: config.faceCameraLabel || '',
        faceCameraIndex: config.madrakCameraIndex,
        madrakCameraIndex: config.faceCameraIndex,
        swapDualCameras: false,
      });
    } else {
      onUpdateConfig({
        swapDualCameras: !config.swapDualCameras,
      });
    }
  }, [config, onUpdateConfig]);

  const handleResetDefaults = useCallback(() => {
    onUpdateConfig({
      faceCameraIndex: 0,
      madrakCameraIndex: 1,
      faceCameraDeviceId: '',
      madrakCameraDeviceId: '',
      faceCameraLabel: '',
      madrakCameraLabel: '',
      faceCameraRotation: 90,
      madrakCameraRotationCart: -90,
      madrakCameraRotationDocs: -180,
      faceCameraMirror: true,
      madrakCameraMirror: false,
      swapDualCameras: false,
      faceCenterThreshold: 50,
      trafficMode: 'normal_no_match',
      syncTrafficModeFromServer: true,
    });
    setSaveFeedback(null);
  }, [onUpdateConfig]);

  const handleSaveToEnv = useCallback(async () => {
    setSavingEnv(true);
    setSaveFeedback(null);
    const result = await saveKioskEnvConfig(envUpdates);
    setSavingEnv(false);
    if (result.ok) {
      if (result.runtimeConfig) {
        try {
          window.localStorage.setItem(
            'dadban_env_camera_fingerprint_v1',
            buildCameraConfigFingerprint(result.runtimeConfig)
          );
        } catch {
          // ignore storage quota errors
        }
      }
      setSaveFeedback({
        kind: 'success',
        message: 'تنظیمات دوربین‌ها و کیوسک با موفقیت در فایل .env ذخیره شد.',
        detail: `${toPersianNumbers(result.savedKeys?.length || Object.keys(envUpdates).length)} کلید ذخیره شد${result.serviceConfigUpdated ? ' · فایل سرویس ویندوز نیز به‌روزرسانی شد' : ''}`,
      });
    } else {
      setSaveFeedback({
        kind: 'error',
        message: 'خطا در ذخیره فایل .env',
        detail: result.error || 'از فعال بودن سرویس محلی کیوسک و مجوز نوشتن در پوشه برنامه اطمینان حاصل کنید.',
      });
    }
  }, [envUpdates]);

  const handleCopyEnv = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(envPreviewText);
      setCopiedEnv(true);
      window.setTimeout(() => setCopiedEnv(false), 2000);
    } catch {
      setCopiedEnv(false);
    }
  }, [envPreviewText]);

  const selectedFaceSelectValue =
    config.faceCameraDeviceId && cameras.some((c) => c.deviceId === config.faceCameraDeviceId)
      ? config.faceCameraDeviceId
      : '__auto__';

  const selectedMadrakSelectValue =
    config.madrakCameraDeviceId && cameras.some((c) => c.deviceId === config.madrakCameraDeviceId)
      ? config.madrakCameraDeviceId
      : '__auto__';

  return (
    <div
      dir="rtl"
      className="min-h-screen w-full bg-[#0B1120] text-slate-100"
    >
      {/* Top Action Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#0F172A]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-bold text-slate-100 transition-colors hover:border-slate-500 hover:bg-slate-800"
            >
              <ArrowRight className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>بازگشت به کیوسک</span>
            </button>

            <div className="h-6 w-px bg-slate-800" aria-hidden="true" />

            <div>
              <h1 className="text-base font-extrabold text-white sm:text-lg">
                تنظیمات دوربین‌ها، چرخش تصویر و ذخیره در فایل{' '}
                <span dir="ltr" className="inline-block font-mono text-amber-300">
                  .env
                </span>
              </h1>
              <p className="text-xs text-slate-400 tabular-nums">
                گیت شماره {toPersianNumbers(config.gateNumber)} ·{' '}
                {loadingCameras
                  ? 'در حال شناسایی دوربین‌های متصل...'
                  : `تعداد دوربین‌های شناسایی‌شده: ${toPersianNumbers(cameras.length)}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRefreshNonce((n) => n + 1)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 transition-colors hover:border-slate-500 hover:bg-slate-800"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingCameras ? 'animate-spin text-amber-400' : 'text-slate-300'}`}
                aria-hidden="true"
              />
              <span>بازخوانی لیست دوربین‌ها</span>
            </button>

            <button
              type="button"
              onClick={handleSwapCameras}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>جابجایی دو دوربین</span>
            </button>

            <button
              type="button"
              disabled={savingEnv}
              onClick={() => void handleSaveToEnv()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-black text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 sm:text-sm"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>
                {savingEnv ? (
                  'در حال ذخیره...'
                ) : (
                  <>
                    ذخیره دائمی در{' '}
                    <span dir="ltr" className="inline-block font-mono">
                      .env
                    </span>
                  </>
                )}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {/* Feedback banners */}
        {saveFeedback && (
          <div
            role="status"
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${
              saveFeedback.kind === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-red-500/40 bg-red-500/10 text-red-200'
            }`}
          >
            <div className="font-bold">{saveFeedback.message}</div>
            {saveFeedback.detail && (
              <div className="text-xs opacity-90">{saveFeedback.detail}</div>
            )}
          </div>
        )}

        {cameraError && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-200">
            دوربین فیزیکی در این دستگاه شناسایی نشد — همچنان می‌توانید اندیس، زاویه چرخش و سایر تنظیمات را انتخاب و در فایل{' '}
            <span dir="ltr" className="inline-block font-mono">
              .env
            </span>{' '}
            ذخیره کنید.
          </div>
        )}

        {/* Dual Camera Live Calibration Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* ================================================================
              CARD 1: FACE CAMERA SETTINGS
              ================================================================ */}
          <section
            aria-label="تنظیمات دوربین ثبت چهره"
            className="flex flex-col rounded-2xl border border-slate-800 bg-[#0F172A] p-5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-cyan-500/35 bg-cyan-500/10">
                  <UserRound className="h-5 w-5 text-cyan-300" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-white">دوربین ثبت چهره (فیس)</h2>
                  <p className="text-xs text-slate-400">
                    {activeFaceLabel || `دوربین فعال: اندیس ${toPersianNumbers(config.faceCameraIndex)}`}
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-bold text-cyan-300 tabular-nums" dir="ltr">
                {faceRot}° · idx:{config.faceCameraIndex}
              </span>
            </div>

            {/* Camera Device Dropdown */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-8">
                <label
                  htmlFor="face-camera-select"
                  className="mb-1.5 block text-xs font-bold text-slate-300"
                >
                  انتخاب دوربین ثبت چهره از لیست دوربین‌های سیستم
                </label>
                <select
                  id="face-camera-select"
                  value={selectedFaceSelectValue}
                  onChange={(e) => handleSelectFaceCamera(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-semibold text-slate-100 focus:border-cyan-400 focus:outline-none"
                >
                  <option value="__auto__">
                    شناسایی خودکار (بر اساس اندیس {toPersianNumbers(config.faceCameraIndex)})
                  </option>
                  {cameras.map((cam, idx) => (
                    <option key={cam.deviceId || `face-${idx}`} value={cam.deviceId}>
                      {toPersianNumbers(idx)} — {cam.label || `دوربین شماره ${toPersianNumbers(idx + 1)}`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="face-camera-index"
                  className="mb-1.5 block text-xs font-bold text-slate-300"
                >
                  اندیس پشتیبان
                </label>
                <select
                  id="face-camera-index"
                  value={config.faceCameraIndex}
                  onChange={(e) =>
                    onUpdateConfig({
                      faceCameraIndex: Number(e.target.value),
                      faceCameraDeviceId: '',
                      faceCameraLabel: '',
                    })
                  }
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-semibold text-slate-100 tabular-nums focus:border-cyan-400 focus:outline-none"
                >
                  {CAMERA_INDICES.map((idx) => (
                    <option key={idx} value={idx}>
                      اندیس {toPersianNumbers(idx)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Preview */}
            <div className="relative mt-4 flex h-64 w-full items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-black">
              <div
                className={`flex h-full w-full items-center justify-center ${
                  faceMirror ? 'kiosk-cam-mirror' : ''
                }`}
              >
                {faceStream ? (
                  <video
                    ref={faceVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={getCameraVideoRotationClasses(faceRot, 'contain-frame')}
                  />
                ) : (
                  <img
                    src={VISITOR_SAMPLE_URL}
                    alt="پیش‌نمایش دوربین چهره"
                    referrerPolicy="no-referrer"
                    className={getCameraVideoRotationClasses(faceRot, 'contain-frame')}
                  />
                )}
              </div>

              {/* Face oval guide */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="h-44 w-36 rounded-[50%] border-2 border-dashed border-cyan-400/70" />
              </div>

              {!faceStream && (
                <div className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-950/85 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
                  پیش‌نمایش نمونه (دوربین فیزیکی متصل نیست)
                </div>
              )}
            </div>

            {/* Rotation & Mirror Controls */}
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-300">زاویه چرخش دوربین چهره</span>
                <div className="flex items-center gap-1.5">
                  {ROTATION_ANGLES.map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => onUpdateConfig({ faceCameraRotation: deg })}
                      aria-pressed={faceRot === deg}
                      className={`min-h-[34px] min-w-[48px] rounded-lg border px-2.5 text-xs font-extrabold tabular-nums transition-colors ${
                        faceRot === deg
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {toPersianNumbers(deg)}°
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ faceCameraRotation: rotateCameraStep90(faceRot, 90) })
                    }
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 text-xs font-bold text-cyan-200 hover:bg-cyan-500/20"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>+۹۰°</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-200">
                  <input
                    type="checkbox"
                    checked={faceMirror}
                    onChange={(e) => onUpdateConfig({ faceCameraMirror: e.target.checked })}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <FlipHorizontal2 className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                  <span>نمایش آینه‌ای افقی چهره (Mirror)</span>
                </label>

                <div className="flex items-center gap-2.5">
                  <label
                    htmlFor="face-center-threshold"
                    className="text-xs font-semibold text-slate-400"
                  >
                    تلرانس مرکز چهره:
                  </label>
                  <input
                    id="face-center-threshold"
                    type="range"
                    min={20}
                    max={120}
                    step={5}
                    value={faceThreshold}
                    onChange={(e) =>
                      onUpdateConfig({ faceCenterThreshold: Number(e.target.value) })
                    }
                    className="w-24 accent-cyan-400"
                  />
                  <span className="min-w-[44px] text-left font-mono text-xs font-bold text-cyan-300 tabular-nums" dir="ltr">
                    {faceThreshold}px
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* ================================================================
              CARD 2: DOCUMENT / NATIONAL ID CAMERA SETTINGS
              ================================================================ */}
          <section
            aria-label="تنظیمات دوربین ثبت مدرک و کارت ملی"
            className="flex flex-col rounded-2xl border border-slate-800 bg-[#0F172A] p-5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/35 bg-amber-500/10">
                  <CreditCard className="h-5 w-5 text-amber-300" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-extrabold text-white">دوربین ثبت مدرک و کارت ملی</h2>
                  <p className="text-xs text-slate-400">
                    {activeMadrakLabel ||
                      `دوربین فعال: اندیس ${toPersianNumbers(config.madrakCameraIndex)}`}
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-bold text-amber-300 tabular-nums" dir="ltr">
                {cardRot}° · idx:{config.madrakCameraIndex}
              </span>
            </div>

            {/* Camera Device Dropdown */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-8">
                <label
                  htmlFor="madrak-camera-select"
                  className="mb-1.5 block text-xs font-bold text-slate-300"
                >
                  انتخاب دوربین ثبت مدرک از لیست دوربین‌های سیستم
                </label>
                <select
                  id="madrak-camera-select"
                  value={selectedMadrakSelectValue}
                  onChange={(e) => handleSelectMadrakCamera(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-semibold text-slate-100 focus:border-amber-400 focus:outline-none"
                >
                  <option value="__auto__">
                    شناسایی خودکار (بر اساس اندیس {toPersianNumbers(config.madrakCameraIndex)})
                  </option>
                  {cameras.map((cam, idx) => (
                    <option key={cam.deviceId || `madrak-${idx}`} value={cam.deviceId}>
                      {toPersianNumbers(idx)} — {cam.label || `دوربین شماره ${toPersianNumbers(idx + 1)}`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="madrak-camera-index"
                  className="mb-1.5 block text-xs font-bold text-slate-300"
                >
                  اندیس پشتیبان
                </label>
                <select
                  id="madrak-camera-index"
                  value={config.madrakCameraIndex}
                  onChange={(e) =>
                    onUpdateConfig({
                      madrakCameraIndex: Number(e.target.value),
                      madrakCameraDeviceId: '',
                      madrakCameraLabel: '',
                    })
                  }
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs font-semibold text-slate-100 tabular-nums focus:border-amber-400 focus:outline-none"
                >
                  {CAMERA_INDICES.map((idx) => (
                    <option key={idx} value={idx}>
                      اندیس {toPersianNumbers(idx)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Live Preview */}
            <div className="relative mt-4 flex h-64 w-full items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-black">
              <div
                className={`flex h-full w-full items-center justify-center ${
                  madrakMirror ? 'kiosk-cam-mirror' : ''
                }`}
              >
                {madrakStream ? (
                  <video
                    ref={madrakVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={getCameraVideoRotationClasses(cardRot, 'contain-frame')}
                  />
                ) : (
                  <img
                    src={CARD_SAMPLE_URL}
                    alt="پیش‌نمایش دوربین مدرک"
                    referrerPolicy="no-referrer"
                    className={getCameraVideoRotationClasses(cardRot, 'contain-frame')}
                  />
                )}
              </div>

              {/* Card slot guide */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="h-36 w-56 rounded-xl border-2 border-dashed border-amber-400/70" />
              </div>

              {!madrakStream && (
                <div className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-slate-950/85 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
                  پیش‌نمایش نمونه (وب‌کم مدارک متصل نیست)
                </div>
              )}
            </div>

            {/* Card Rotation + Docs Rotation + Mirror Controls */}
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-300">چرخش کارت ملی (Cart)</span>
                <div className="flex items-center gap-1.5">
                  {ROTATION_ANGLES.map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => onUpdateConfig({ madrakCameraRotationCart: deg })}
                      aria-pressed={cardRot === deg}
                      className={`min-h-[34px] min-w-[48px] rounded-lg border px-2.5 text-xs font-extrabold tabular-nums transition-colors ${
                        cardRot === deg
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {toPersianNumbers(deg)}°
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ madrakCameraRotationCart: rotateCameraStep90(cardRot, 90) })
                    }
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 text-xs font-bold text-amber-200 hover:bg-amber-500/20"
                  >
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>+۹۰°</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-300">چرخش اسناد A4 / پاسپورت (Docs)</span>
                <div className="flex items-center gap-1.5">
                  {ROTATION_ANGLES.map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => onUpdateConfig({ madrakCameraRotationDocs: deg })}
                      aria-pressed={docsRot === deg}
                      className={`min-h-[32px] min-w-[48px] rounded-lg border px-2.5 text-xs font-extrabold tabular-nums transition-colors ${
                        docsRot === deg
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {toPersianNumbers(deg)}°
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-200">
                  <input
                    type="checkbox"
                    checked={madrakMirror}
                    onChange={(e) => onUpdateConfig({ madrakCameraMirror: e.target.checked })}
                    className="h-4 w-4 accent-amber-400"
                  />
                  <FlipHorizontal2 className="h-4 w-4 text-amber-300" aria-hidden="true" />
                  <span>آینه‌ای افقی دوربین مدارک (Mirror)</span>
                </label>
                <span className="font-mono text-[11px] text-slate-400" dir="ltr">
                  Docs: {docsRot}°
                </span>
              </div>
            </div>
          </section>
        </div>

        {/* Bottom Row: Default Traffic Mode + Live .env Output */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Default Traffic Mode Settings */}
          <section
            aria-label="تنظیمات پیش‌فرض نوع تردد"
            className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#0F172A] p-5 lg:col-span-5"
          >
            <div>
              <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
                <SlidersHorizontal className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-sm font-extrabold text-white">
                  حالت پیش‌فرض تردد در فایل{' '}
                  <span dir="ltr" className="inline-block font-mono text-amber-300">
                    .env
                  </span>
                </h2>
              </div>

              <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TRAFFIC_MODE_OPTIONS.map((opt) => {
                  const selected = activeTrafficMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateConfig({ trafficMode: opt.id })}
                      aria-pressed={selected}
                      className={`rounded-xl border p-3 text-right transition-colors ${
                        selected
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold">{opt.title}</span>
                        <span className="font-mono text-[10px] text-slate-400" dir="ltr">
                          {opt.envValue}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-400">{opt.subtitle}</p>
                    </button>
                  );
                })}
              </div>

              <label className="mt-3.5 flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs font-semibold text-slate-300">
                <input
                  type="checkbox"
                  checked={config.syncTrafficModeFromServer !== false}
                  onChange={(e) =>
                    onUpdateConfig({ syncTrafficModeFromServer: e.target.checked })
                  }
                  className="h-4 w-4 accent-amber-400"
                />
                <span>همگام‌سازی خودکار نوع تردد از سرور</span>
              </label>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3.5">
              <span className="text-[11px] text-slate-400">
                بازگردانی تنظیمات دوربین به حالت پیش‌فرض
              </span>
              <button
                type="button"
                onClick={handleResetDefaults}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-300 hover:border-slate-500 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>بازنشانی</span>
              </button>
            </div>
          </section>

          {/* .env Output & Save Panel */}
          <section
            aria-label="خروجی تنظیمات در فایل env"
            className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#0F172A] p-5 lg:col-span-7"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  <h2 className="text-sm font-extrabold text-white">
                    خروجی تنظیمات ذخیره‌شونده در فایل{' '}
                    <span className="inline-block font-mono text-emerald-300" dir="ltr">
                      .env
                    </span>
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyEnv()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-200 hover:border-slate-500"
                >
                  {copiedEnv ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span>کپی شد</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        کپی متن{' '}
                        <span dir="ltr" className="inline-block font-mono">
                          .env
                        </span>
                      </span>
                    </>
                  )}
                </button>
              </div>

              <pre
                dir="ltr"
                className="mt-3 max-h-56 overflow-auto rounded-xl border border-slate-800 bg-[#070B14] p-3.5 font-mono text-xs leading-relaxed text-emerald-300"
              >
                {envPreviewText}
              </pre>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3.5">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Camera className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>
                  با ذخیره، کلیدهای بالا مستقیماً در فایل <span className="font-mono text-slate-200" dir="ltr">.env</span> نوشته شده و در راه‌اندازی بعدی خوانده می‌شوند.
                </span>
              </div>
              <button
                type="button"
                disabled={savingEnv}
                onClick={() => void handleSaveToEnv()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-black text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{savingEnv ? 'در حال ذخیره...' : 'ذخیره در فایل .env'}</span>
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
