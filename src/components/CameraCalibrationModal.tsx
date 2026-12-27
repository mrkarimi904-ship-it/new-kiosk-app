import { useEffect, useRef } from 'react';
import {
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  CreditCard,
  RefreshCw,
  RotateCw,
  UserRound,
  X,
} from 'lucide-react';
import { CARD_SAMPLE_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  getCameraVideoRotationClasses,
  normalizeCameraRotationDeg,
  rotateCameraStep90,
  toPersianNumbers,
  type CameraRotationDeg,
} from '../core/kioskLogic';
import type { ExecutionMode } from '../core/types';

interface CameraCalibrationModalProps {
  open: boolean;
  executionMode: ExecutionMode;
  faceStream: MediaStream | null;
  madrakStream: MediaStream | null;
  faceLabel: string;
  madrakLabel: string;
  faceRotation: number;
  madrakRotation: number;
  camerasSwapped: boolean;
  onChangeFaceRotation: (deg: CameraRotationDeg) => void;
  onChangeMadrakRotation: (deg: CameraRotationDeg) => void;
  onSwapCameras: () => void;
  onRefreshCameras: () => void;
  onClose: () => void;
}

const ROTATION_OPTIONS: readonly CameraRotationDeg[] = [0, 90, 180, 270] as const;

export function CameraCalibrationModal({
  open,
  executionMode,
  faceStream,
  madrakStream,
  faceLabel,
  madrakLabel,
  faceRotation,
  madrakRotation,
  camerasSwapped,
  onChangeFaceRotation,
  onChangeMadrakRotation,
  onSwapCameras,
  onRefreshCameras,
  onClose,
}: CameraCalibrationModalProps) {
  const faceVideoRef = useRef<HTMLVideoElement | null>(null);
  const madrakVideoRef = useRef<HTMLVideoElement | null>(null);

  const normFaceDeg = normalizeCameraRotationDeg(faceRotation);
  const normMadrakDeg = normalizeCameraRotationDeg(madrakRotation);

  useEffect(() => {
    if (!open) return;
    if (faceVideoRef.current && faceVideoRef.current.srcObject !== faceStream) {
      faceVideoRef.current.srcObject = faceStream;
      if (faceStream) {
        void faceVideoRef.current.play().catch(() => {});
      }
    }
    if (madrakVideoRef.current && madrakVideoRef.current.srcObject !== madrakStream) {
      madrakVideoRef.current.srcObject = madrakStream;
      if (madrakStream) {
        void madrakVideoRef.current.play().catch(() => {});
      }
    }
  }, [open, faceStream, madrakStream]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="نمایش زنده و تنظیم چرخش دوربین چهره و مدارک"
      data-camera-calibration-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-md sm:p-6"
    >
      <div className="flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-700/80 bg-[#0B1222] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-500/15 text-amber-300">
              <Camera className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg font-black text-white sm:text-xl">
                نمایش زنده و تنظیم چرخش دوربین‌ها
              </h2>
              <p className="text-xs text-slate-400">
                تصویر زنده دوربین چهره (فیس) و دوربین مدارک را بررسی و زاویه هرکدام را در لحظه تنظیم کنید
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="بستن پنجره تنظیم دوربین‌ها"
            className="rounded-xl border border-slate-700 bg-slate-900 p-2 text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Dual Live Camera Grid */}
        <div className="grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-2 sm:p-6">
          {/* Card 1: Face Camera */}
          <section
            aria-label="پیش‌نمایش دوربین چهره"
            data-calibration-panel="face"
            data-rotation={String(normFaceDeg)}
            className="flex flex-col rounded-2xl border border-slate-800 bg-slate-950/75 p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserRound className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                <div>
                  <div className="text-sm font-extrabold text-white">
                    دوربین چهره (فیس)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {faceLabel || (faceStream ? 'دوربین تبلت متصل است' : 'متصل نیست')}
                  </div>
                </div>
              </div>

              <span className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-black text-emerald-300 tabular-nums">
                زاویه: {toPersianNumbers(normFaceDeg)}°
              </span>
            </div>

            <div className="relative flex h-64 w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-black">
              {faceStream ? (
                <div className="kiosk-cam-mirror flex h-full w-full items-center justify-center">
                  <video
                    ref={faceVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={getCameraVideoRotationClasses(normFaceDeg, 'contain-frame')}
                  />
                </div>
              ) : executionMode === 'simulation' ? (
                <div className="kiosk-cam-mirror flex h-full w-full items-center justify-center">
                  <img
                    src={VISITOR_SAMPLE_URL}
                    alt="نمونه دوربین چهره"
                    referrerPolicy="no-referrer"
                    className={getCameraVideoRotationClasses(normFaceDeg, 'contain-frame')}
                  />
                </div>
              ) : (
                <div className="px-4 text-center text-sm font-semibold text-slate-400">
                  دوربین چهره شناسایی نشد — اتصال دوربین را بررسی کنید
                </div>
              )}

              {/* Subtle Face Alignment Guide */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="h-40 w-32 rounded-full border-2 border-dashed border-emerald-400/50" />
              </div>

              {!faceStream && executionMode === 'simulation' && (
                <span className="absolute top-2.5 right-2.5 rounded-md bg-slate-900/85 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                  پیش‌نمایش نمونه
                </span>
              )}
            </div>

            {/* Runtime Face Rotation Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onChangeFaceRotation(rotateCameraStep90(normFaceDeg, 90))}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-500/15 px-3.5 py-2 text-xs font-black text-emerald-200 transition-colors hover:bg-emerald-500/25 active:scale-[0.98]"
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                <span>چرخش ۹۰° فیس</span>
              </button>

              <div className="flex items-center gap-1.5" role="group" aria-label="انتخاب زاویه دوربین فیس">
                {ROTATION_OPTIONS.map((deg) => {
                  const active = normFaceDeg === deg;
                  return (
                    <button
                      key={deg}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeFaceRotation(deg)}
                      className={`min-h-[42px] min-w-[46px] rounded-xl border px-2.5 py-1.5 text-xs font-black tabular-nums transition-colors ${
                        active
                          ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      {toPersianNumbers(deg)}°
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Card 2: Documents / National ID Webcam */}
          <section
            aria-label="پیش‌نمایش دوربین مدارک"
            data-calibration-panel="madrak"
            data-rotation={String(normMadrakDeg)}
            className="flex flex-col rounded-2xl border border-slate-800 bg-slate-950/75 p-4"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="h-5 w-5 text-amber-400" aria-hidden="true" />
                <div>
                  <div className="text-sm font-extrabold text-white">
                    دوربین مدارک (کارت ملی)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {madrakLabel || (madrakStream ? 'وب‌کم کارت ملی متصل است' : 'متصل نیست')}
                  </div>
                </div>
              </div>

              <span className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-xs font-black text-amber-300 tabular-nums">
                زاویه: {toPersianNumbers(normMadrakDeg)}°
              </span>
            </div>

            <div className="relative flex h-64 w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-black">
              {madrakStream ? (
                <video
                  ref={madrakVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={getCameraVideoRotationClasses(normMadrakDeg, 'contain-frame')}
                />
              ) : executionMode === 'simulation' ? (
                <img
                  src={CARD_SAMPLE_URL}
                  alt="نمونه دوربین مدارک"
                  referrerPolicy="no-referrer"
                  className={getCameraVideoRotationClasses(normMadrakDeg, 'contain-frame')}
                />
              ) : (
                <div className="px-4 text-center text-sm font-semibold text-slate-400">
                  وب‌کم USB دوربین مدارک متصل نیست — پس از اتصال، تصویر زنده اینجا نمایش داده می‌شود
                </div>
              )}

              {/* Subtle National ID Card Guide */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 flex items-center justify-center"
              >
                <div className="h-36 w-56 rounded-xl border-2 border-dashed border-amber-400/50" />
              </div>

              {!madrakStream && executionMode === 'simulation' && (
                <span className="absolute top-2.5 right-2.5 rounded-md bg-slate-900/85 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                  پیش‌نمایش نمونه
                </span>
              )}
            </div>

            {/* Runtime Documents Camera Rotation Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onChangeMadrakRotation(rotateCameraStep90(normMadrakDeg, 90))}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3.5 py-2 text-xs font-black text-amber-200 transition-colors hover:bg-amber-500/25 active:scale-[0.98]"
              >
                <RotateCw className="h-4 w-4" aria-hidden="true" />
                <span>چرخش ۹۰° مدارک</span>
              </button>

              <div className="flex items-center gap-1.5" role="group" aria-label="انتخاب زاویه دوربین مدارک">
                {ROTATION_OPTIONS.map((deg) => {
                  const active = normMadrakDeg === deg;
                  return (
                    <button
                      key={deg}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeMadrakRotation(deg)}
                      className={`min-h-[42px] min-w-[46px] rounded-xl border px-2.5 py-1.5 text-xs font-black tabular-nums transition-colors ${
                        active
                          ? 'border-amber-400 bg-amber-500 text-slate-950'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      {toPersianNumbers(deg)}°
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* Bottom Actions: Swap Cameras, Refresh Detection, Save & Close */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/80 px-6 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onSwapCameras}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-extrabold transition-colors ${
                camerasSwapped
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
              }`}
            >
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              <span>جابجایی دوربین فیس و مدارک</span>
            </button>

            <button
              type="button"
              onClick={onRefreshCameras}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-extrabold text-slate-200 transition-colors hover:border-slate-500"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>شناسایی مجدد دوربین‌ها</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-500 px-6 py-2.5 text-sm font-black text-slate-950 transition-colors hover:bg-emerald-400"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>تائید و ذخیره تنظیمات</span>
          </button>
        </div>
      </div>
    </div>
  );
}
