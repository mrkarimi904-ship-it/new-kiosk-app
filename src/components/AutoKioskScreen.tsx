import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  DoorOpen,
  LayoutGrid,
  Loader2,
  MapPin,
  Printer,
  Settings2,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { CARD_SAMPLE_URL, EMBLEM_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  buildOpenGateUrl,
  buildPreRegisterPayload,
  buildTouchCompanions,
  buildUploadUrl,
  getPersianDateTime,
  getTimeNow,
  isFrameCorrupted,
  selectSharpestFrame,
  toPersianNumbers,
} from '../core/kioskLogic';
import type {
  ActiveView,
  AutoKioskStage,
  CapturedFaceCandidate,
  EndpointTrace,
  GateConfig,
  KioskBranch,
  KioskQueueRecord,
  KioskScreenVariant,
  ReceiptRecord,
  SignalConnectionState,
  VerificationResult,
} from '../core/types';
import { ThermalReceipt } from './ThermalReceipt';
import {
  computeCanvasMetrics,
  fetchKioskBranches,
  fetchKioskConfig,
  imageUrlToCroppedDataUrls,
  sendBiometricPackage,
  submitPreRegister,
  triggerOpenGate,
} from '../services/gateApi';

interface AutoKioskScreenProps {
  variant: KioskScreenVariant;
  config: GateConfig;
  signalState: SignalConnectionState;
  onNavigate: (view: ActiveView) => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onTrace: (trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => void;
}

const COMPANION_COUNTS = [0, 1, 2, 3, 4] as const;

/**
 * Full-screen (100dvh), zero-chrome, hands-free & touch-only Kiosk Screen.
 * - No keyboard or mouse required.
 * - Zero extra info, zero navigation bar, zero technical telemetry.
 * - variant="express": Stand in front -> auto face capture -> place National ID in under-monitor tray -> auto verify -> gate opens -> auto reset.
 * - variant="branch":  Same automatic biometric flow -> after verification, full-screen touch-only destination branch selection -> PreRegister -> gate opens -> auto reset.
 */
export function AutoKioskScreen({
  variant,
  config,
  signalState,
  onNavigate,
  onLog,
  onTrace,
}: AutoKioskScreenProps) {
  const [stage, setStage] = useState<AutoKioskStage>('detecting_face');
  const [capturedCount, setCapturedCount] = useState<number>(0);
  const [branchTitle, setBranchTitle] = useState<string>(config.branchName);
  const [branches, setBranches] = useState<KioskBranch[]>([]);

  // Verification + selected branch state
  const [verifyData, setVerifyData] = useState<VerificationResult | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<KioskQueueRecord | null>(null);
  const [companionCount, setCompanionCount] = useState<number>(0);
  const [submittingBranchId, setSubmittingBranchId] = useState<string>('');
  const [rejectReason, setRejectReason] = useState<string>('');
  const [cycleId, setCycleId] = useState<number>(0);

  // Discreet technician overlay menu & receipt preview modal (zero text on kiosk surface)
  const [operatorMenuOpen, setOperatorMenuOpen] = useState<boolean>(false);
  const [receiptPreviewOpen, setReceiptPreviewOpen] = useState<boolean>(false);
  const [previewSampleType, setPreviewSampleType] = useState<'express' | 'branch'>(variant);

  // Silent live WebRTC camera (automatically used if a physical camera is attached)
  const [webcamReady, setWebcamReady] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef<boolean>(true);
  const bestFaceRef = useRef<CapturedFaceCandidate | null>(null);
  const busyRef = useRef<boolean>(false);
  const operatorMenuRef = useRef<boolean>(false);

  useEffect(() => {
    operatorMenuRef.current = operatorMenuOpen || receiptPreviewOpen;
  }, [operatorMenuOpen, receiptPreviewOpen]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load GET /api/Kiosk/Config and GET /api/Kiosk/Branches quietly on mount
  useEffect(() => {
    let active = true;
    Promise.all([fetchKioskConfig(config), fetchKioskBranches(config)]).then(
      ([cfgRes, brRes]) => {
        if (!active) return;
        if (cfgRes.ok && cfgRes.data?.branchName) {
          setBranchTitle(cfgRes.data.branchName);
        }
        if (brRes.ok && brRes.branches.length > 0) {
          setBranches(brRes.branches);
        }
      }
    );
    return () => {
      active = false;
    };
  }, [config]);

  // Silently attempt live camera attachment (if kiosk hardware has USB webcam)
  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) return;

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: 1280, height: 720 } })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setWebcamReady(true);
      })
      .catch(() => {
        // Fallback smoothly to built-in optical preview when no physical webcam exists
        if (!cancelled) setWebcamReady(false);
      });

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  // Optional technician keyboard shortcut (Ctrl+Shift+M) if a service keyboard is ever plugged in
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setOperatorMenuOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const restartCycle = useCallback(() => {
    busyRef.current = false;
    bestFaceRef.current = null;
    setCapturedCount(0);
    setVerifyData(null);
    setSelectedRecord(null);
    setCompanionCount(0);
    setSubmittingBranchId('');
    setRejectReason('');
    setStage('detecting_face');
    setCycleId((c) => c + 1);
  }, []);

  // Reset immediately when switching between Page 1 (express) and Page 2 (branch)
  useEffect(() => {
    restartCycle();
  }, [variant, restartCycle]);

  const captureSingleFaceFrame = useCallback(
    async (frameIndex: number): Promise<CapturedFaceCandidate | 'corrupted'> => {
      if (webcamReady && videoRef.current && videoRef.current.videoWidth > 0) {
        const video = videoRef.current;
        const fullCanvas = document.createElement('canvas');
        fullCanvas.width = video.videoWidth;
        fullCanvas.height = video.videoHeight;
        const fctx = fullCanvas.getContext('2d');
        if (fctx) {
          fctx.translate(fullCanvas.width, 0);
          fctx.scale(-1, 1);
          fctx.drawImage(video, 0, 0);
        }
        const metrics = computeCanvasMetrics(fullCanvas);
        if (isFrameCorrupted(metrics.meanBrightness, 10)) {
          return 'corrupted';
        }
        const cropCanvas = document.createElement('canvas');
        const cw = Math.round(fullCanvas.width * 0.42);
        const ch = Math.round(fullCanvas.height * 0.56);
        const cx = Math.round((fullCanvas.width - cw) / 2);
        const cy = Math.round((fullCanvas.height - ch) / 2);
        cropCanvas.width = cw;
        cropCanvas.height = ch;
        const cctx = cropCanvas.getContext('2d');
        if (cctx) {
          cctx.drawImage(fullCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
        }
        const cropMetrics = computeCanvasMetrics(cropCanvas);
        return {
          id: frameIndex,
          fullDataUrl: fullCanvas.toDataURL('image/jpeg', 0.85),
          cropDataUrl: cropCanvas.toDataURL('image/jpeg', 0.9),
          sharpness: cropMetrics.sharpness,
          timestamp: getTimeNow(),
        };
      }

      const jitter = (frameIndex - 3) * 0.004;
      const result = await imageUrlToCroppedDataUrls(VISITOR_SAMPLE_URL, {
        rx: 0.38 + jitter,
        ry: 0.14,
        rw: 0.25,
        rh: 0.36,
      });
      const sharpness =
        Math.round((result.sharpness + [1.2, 4.1, 7.6, 5.3, 3.4][frameIndex - 1]) * 10) /
        10;
      return {
        id: frameIndex,
        fullDataUrl: result.fullDataUrl,
        cropDataUrl: result.cropDataUrl,
        sharpness,
        timestamp: getTimeNow(),
      };
    },
    [webcamReady]
  );

  const actuateGate = useCallback(
    async (alreadyOpenedByVerify?: boolean) => {
      if (
        config.apiMode === 'kiosk_v2' &&
        !config.openGateLocal &&
        alreadyOpenedByVerify
      ) {
        onLog('INFO', 'درب گیت توسط سرور مرکزی (Verify) بازگشایی شد.');
        return;
      }
      const gateUrl = buildOpenGateUrl(config);
      const res = await triggerOpenGate(config);
      onTrace({
        method: res.method,
        url: gateUrl,
        detail: `بازگشایی خودکار گیت (${variant})`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.ok ? 'HTTP 200 OK' : res.error,
      });
      onLog(
        res.ok ? 'INFO' : 'ERROR',
        res.ok
          ? `درب گیت باز شد (${gateUrl})`
          : `خطا در بازگشایی گیت: ${res.error || 'خطای رله'}`
      );
    },
    [config, variant, onLog, onTrace]
  );

  // Automatic Hands-Free State Machine:
  // 1) detecting_face -> capturing_face (5 frames, sharpest selected)
  // 2) awaiting_card (under-monitor slot guidance -> automatic card detection)
  // 3) verifying (POST /api/Kiosk/Verify or legacy /ImageUpload/upload)
  // 4) express -> gate_open -> auto reset | branch -> select_branch (touch-only)
  useEffect(() => {
    let cancelled = false;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    const waitWhileOperatorMenuOpen = async () => {
      while (!cancelled && operatorMenuRef.current) {
        await sleep(250);
      }
    };

    const runAutomaticPipeline = async () => {
      if (busyRef.current) return;
      busyRef.current = true;

      // Step 1A: Visitor steps in front of the kiosk -> automatic face lock
      await sleep(1400);
      await waitWhileOperatorMenuOpen();
      if (cancelled || !mountedRef.current) return;

      // Step 1B: Automatic 5-frame sharpness capture
      setStage('capturing_face');
      const frames: CapturedFaceCandidate[] = [];
      for (let i = 1; i <= 5; i++) {
        await sleep(260);
        if (cancelled || !mountedRef.current) return;
        const candidate = await captureSingleFaceFrame(i);
        if (candidate === 'corrupted') {
          setRejectReason('تصویر دوربین واضح نیست؛ لطفاً مجدداً مقابل دوربین قرار بگیرید');
          setStage('rejected');
          await sleep(3200);
          if (!cancelled && mountedRef.current) restartCycle();
          return;
        }
        frames.push(candidate);
        setCapturedCount(i);
      }

      const best = selectSharpestFrame(frames);
      if (!best || cancelled || !mountedRef.current) return;
      bestFaceRef.current = best.best;
      onLog('INFO', `چهره مراجع به‌صورت خودکار ثبت شد (فریم #${best.best.id}).`);

      // Step 2: Guide visitor to place National ID in tray beneath monitor -> auto capture
      setStage('awaiting_card');
      await sleep(3200);
      await waitWhileOperatorMenuOpen();
      if (cancelled || !mountedRef.current) return;

      // Step 3: Biometric verification via POST /api/Kiosk/Verify (or legacy /ImageUpload/upload)
      setStage('verifying');
      const docImages = await imageUrlToCroppedDataUrls(
        CARD_SAMPLE_URL,
        { rx: 0.23, ry: 0.4, rw: 0.16, rh: 0.34 },
        0
      );
      if (cancelled || !mountedRef.current) return;

      const uploadUrl = buildUploadUrl(config, 'Cart');
      const response = await sendBiometricPackage({
        config,
        currentMadrak: 'Cart',
        faceFullDataUrl: best.best.fullDataUrl,
        faceCropDataUrl: best.best.cropDataUrl,
        docFullDataUrl: docImages.fullDataUrl,
        docCropDataUrl: docImages.cropDataUrl,
      });
      if (cancelled || !mountedRef.current) return;

      onTrace({
        method: 'POST',
        url: uploadUrl,
        detail: `کیوسک خودکار (${variant}) · 4x JPEG`,
        status: !response.networkError && response.parsed.kind === 'approved' ? 'ok' : 'error',
        responsePreview: response.rawBody || response.networkError,
      });

      if (response.networkError || response.parsed.kind !== 'approved') {
        const msg =
          response.networkError ||
          response.parsed.displayMessage ||
          'عدم تطابق چهره با مدرک هویتی';
        setRejectReason(msg);
        setStage('rejected');
        onLog('WARN', `عدم تائید در کیوسک خودکار: ${msg}`);
        await sleep(3800);
        if (!cancelled && mountedRef.current) restartCycle();
        return;
      }

      // Approved!
      setVerifyData(response.parsed);
      onLog(
        'INFO',
        `احراز هویت خودکار تائید شد — نوبت ${response.parsed.ticketNumber}`
      );

      if (variant === 'express') {
        // Page 1: Express Gate — Open door immediately & show full-screen approval
        await actuateGate(response.parsed.gateOpened);
        if (cancelled || !mountedRef.current) return;
        setStage('gate_open');
        await sleep(5200);
        if (!cancelled && mountedRef.current) restartCycle();
        return;
      }

      // Page 2: Branch Selection Gate — Show full-screen touch-only destination branches
      setStage('select_branch');
      busyRef.current = false;
    };

    runAutomaticPipeline();

    return () => {
      cancelled = true;
      busyRef.current = false;
    };
  }, [cycleId, variant, config, captureSingleFaceFrame, actuateGate, onLog, onTrace, restartCycle]);

  // Safety auto-reset timeout if visitor walks away on Page 2 branch selection screen (35s)
  useEffect(() => {
    if (stage !== 'select_branch' || operatorMenuOpen) return;
    const timer = window.setTimeout(() => {
      restartCycle();
    }, 35000);
    return () => window.clearTimeout(timer);
  }, [stage, operatorMenuOpen, companionCount, restartCycle]);

  // Page 2 Touch Handler: Visitor taps a destination branch tile -> POST /api/Kiosk/PreRegister -> Open Gate
  const handleTouchBranch = async (branch: KioskBranch) => {
    if (submittingBranchId || !verifyData) return;
    setSubmittingBranchId(branch.id);

    const turnNum = Number.parseInt(verifyData.ticketNumber, 10) || 1001;
    const built = buildPreRegisterPayload({
      entryId: verifyData.entryId ?? 0,
      turnNumber: turnNum,
      gateNumber: Number.parseInt(config.gateNumber, 10) || 1,
      departmentId: branch.id,
      nationalId: '',
      fullName: '',
      phone: '',
      visitPurpose: '',
      companions: buildTouchCompanions(companionCount),
    });

    if (built.payload) {
      const res = await submitPreRegister(config, built.payload, branches);
      onTrace({
        method: 'POST',
        url: res.url,
        detail: `انتخاب لمسی شعبه (${branch.name}) · همراهان: ${companionCount}`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.rawBody || res.error,
      });
      if (res.ok && res.record) {
        setSelectedRecord(res.record);
        onLog(
          'INFO',
          `مرکز مراجعه «${branch.name}» ثبت و با صف باجه همگام‌سازی شد (همراهان: ${companionCount}).`
        );
      } else {
        // Fallback visual record so gate still opens cleanly
        setSelectedRecord({
          id: verifyData.queueRecordId || `gq-${turnNum}`,
          entryId: verifyData.entryId ?? 0,
          turnNumber: turnNum,
          gateNumber: Number.parseInt(config.gateNumber, 10) || 1,
          status: 'waiting',
          departmentId: branch.id,
          departmentName: branch.name,
          building: branch.building,
          floor: branch.floor,
          roomNumber: branch.roomRange,
          hostName: branch.defaultHost,
          companionsCount: companionCount,
          companions: buildTouchCompanions(companionCount),
          createdAt: new Date().toISOString(),
        });
      }
    }

    await actuateGate(verifyData.gateOpened);
    setSubmittingBranchId('');
    setStage('gate_open');

    window.setTimeout(() => {
      if (mountedRef.current) {
        restartCycle();
      }
    }, 6000);
  };

  const serverStatusLabel =
    signalState === 'connected'
      ? 'اتصال سرور برقرار است'
      : signalState === 'reconnecting'
        ? 'در حال اتصال مجدد به سرور'
        : 'قطع ارتباط با سرور';

  const nowForReceipt = new Date();
  const activeTicketReceipt: ReceiptRecord | null = verifyData?.ticketNumber
    ? {
        ticketNumber: verifyData.ticketNumber,
        entryId: verifyData.entryId,
        queueRecordId: selectedRecord?.id || verifyData.queueRecordId,
        jalaliDate: getPersianDateTime(nowForReceipt, true),
        timeStr: getTimeNow(nowForReceipt),
        branchName: branchTitle,
        gateNumber: config.gateNumber,
        printerName: config.printerName,
        madrakType: 'Cart',
        departmentName: selectedRecord?.departmentName,
        departmentLocation: selectedRecord
          ? [
              selectedRecord.building,
              selectedRecord.floor,
              selectedRecord.roomNumber
                ? `اتاق ${toPersianNumbers(selectedRecord.roomNumber)}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ')
          : undefined,
        hostName: selectedRecord?.hostName,
        companionsCount: selectedRecord?.companionsCount,
      }
    : null;

  const sampleReceiptForModal: ReceiptRecord = {
    ticketNumber: '1319',
    entryId: 154,
    queueRecordId: 'gq-154',
    jalaliDate: getPersianDateTime(nowForReceipt, true),
    timeStr: getTimeNow(nowForReceipt),
    branchName: branchTitle,
    gateNumber: config.gateNumber,
    printerName: config.printerName,
    madrakType: 'Cart',
    ...(previewSampleType === 'branch'
      ? {
          departmentName: branches[0]?.name || 'شعبه اول بازپرسی',
          departmentLocation: `${branches[0]?.building || 'ساختمان مرکزی'} · ${branches[0]?.floor || 'طبقه دوم'} · اتاق ${toPersianNumbers(branches[0]?.roomRange || '201-204')}`,
          hostName: branches[0]?.defaultHost || 'دکتر کریمی',
          companionsCount: 1,
        }
      : {}),
  };

  return (
    <div
      className="relative flex h-dvh w-screen select-none flex-col overflow-hidden bg-[#050914] text-slate-50"
      data-auto-kiosk-variant={variant}
      data-auto-kiosk-stage={stage}
    >
      {/* Corner Status & Discreet Operator Trigger (Icon-only, zero text clutter) */}
      <div className="fixed top-4 left-4 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOperatorMenuOpen(true)}
          aria-label="منوی اپراتور کیوسک"
          title="تغییر صفحه کیوسک / تنظیمات"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-700/40 bg-slate-900/40 text-slate-400 opacity-25 backdrop-blur-sm transition-opacity hover:opacity-95 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <LayoutGrid className="h-4 w-4" aria-hidden="true" />
        </button>

        <div
          role="status"
          aria-label={serverStatusLabel}
          title={serverStatusLabel}
          data-server-status={signalState}
          className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-sm transition-colors ${
            signalState === 'connected'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
              : signalState === 'reconnecting'
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                : 'border-red-500/50 bg-red-500/20 text-red-400'
          }`}
        >
          {signalState === 'disconnected' ? (
            <WifiOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Wifi
              className={`h-4 w-4 ${signalState === 'reconnecting' ? 'animate-pulse' : ''}`}
              aria-hidden="true"
            />
          )}
        </div>
      </div>

      {/* =====================================================================
          STAGE 1: AUTOMATIC FACE DETECTION & 5-FRAME CAPTURE (FULL-BLEED)
          ===================================================================== */}
      {(stage === 'detecting_face' || stage === 'capturing_face') && (
        <div className="relative flex h-full w-full items-center justify-center">
          {/* Full-bleed optical camera feed */}
          {webcamReady ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="absolute inset-0 h-full w-full -scale-x-100 object-cover opacity-90"
            />
          ) : (
            <img
              src={VISITOR_SAMPLE_URL}
              alt="نمای دوربین چهره کیوسک"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover object-[50%_20%] opacity-85"
            />
          )}

          {/* Cinematic deep radial vignette so ONLY the face reticle and single instruction command attention */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,transparent_24%,rgba(5,9,20,0.82)_72%,rgba(5,9,20,0.96)_100%)]"
          />

          {/* Top minimal emblem + single instruction */}
          <div className="pointer-events-none absolute inset-x-0 top-6 z-10 flex flex-col items-center px-6 text-center">
            <img
              src={EMBLEM_URL}
              alt="دادبان"
              referrerPolicy="no-referrer"
              className="h-11 w-11 rounded-xl border border-amber-400/30 object-cover opacity-90 shadow-lg"
            />
            <h1 className="mt-3.5 text-3xl font-extrabold tracking-tight text-white drop-shadow-md sm:text-4xl">
              {stage === 'capturing_face'
                ? 'چهره شناسایی شد · لطفاً ثابت بمانید'
                : 'لطفاً مقابل دوربین بایستید'}
            </h1>
          </div>

          {/* Center Biometric Face Alignment Frame */}
          <div className="pointer-events-none relative z-10 flex items-center justify-center">
            <div className="relative -translate-y-12 h-72 w-60 sm:h-88 sm:w-72">
              <svg viewBox="0 0 240 280" className="h-full w-full" aria-hidden="true">
                <g
                  fill="none"
                  stroke={stage === 'capturing_face' ? '#10B981' : '#F59E0B'}
                  strokeWidth="4"
                  strokeLinecap="round"
                >
                  <path d="M10 46 V14 Q10 10 14 10 H46" />
                  <path d="M194 10 H226 Q230 10 230 14 V46" />
                  <path d="M10 234 V266 Q10 270 14 270 H46" />
                  <path d="M194 270 H226 Q230 270 230 266 V234" />
                </g>
                <ellipse
                  cx="120"
                  cy="138"
                  rx="78"
                  ry="100"
                  fill="none"
                  stroke={
                    stage === 'capturing_face'
                      ? 'rgba(16, 185, 129, 0.65)'
                      : 'rgba(245, 158, 11, 0.5)'
                  }
                  strokeWidth="2"
                  strokeDasharray="7 7"
                />
              </svg>

              {stage === 'capturing_face' && (
                <div className="absolute inset-x-4 inset-y-5 overflow-hidden rounded-2xl">
                  <div className="animate-scan-sweep h-1 w-full bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_16px_rgba(16,185,129,0.9)]" />
                </div>
              )}
            </div>
          </div>

          {/* Minimal 5-frame progress indicator at bottom (zero clutter) */}
          <div className="pointer-events-none absolute inset-x-0 bottom-12 z-10 flex flex-col items-center gap-3">
            <div className="flex items-center gap-2.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((idx) => (
                <span
                  key={idx}
                  className={`h-2 w-10 rounded-full transition-colors duration-200 ${
                    capturedCount >= idx ? 'bg-emerald-400' : 'bg-slate-700/80'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 2: GUIDE TO PLACE NATIONAL ID IN SLOT UNDER MONITOR
          ===================================================================== */}
      {stage === 'awaiting_card' && (
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-[#060B18] px-8 py-14 text-center">
          <div className="flex flex-col items-center">
            <img
              src={EMBLEM_URL}
              alt="دادبان"
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-xl border border-amber-400/30 object-cover opacity-90"
            />
            <h1 className="mt-8 max-w-3xl text-3xl font-extrabold leading-snug text-white sm:text-5xl [text-wrap:balance]">
              لطفاً کارت ملی خود را در محفظه زیر مانیتور قرار دهید
            </h1>
          </div>

          {/* Clear National Card visual + glowing slot */}
          <div className="relative flex flex-col items-center justify-center">
            <div className="relative flex h-44 w-72 flex-col justify-between rounded-2xl border-2 border-amber-400/80 bg-gradient-to-br from-slate-900 to-slate-950 p-5 shadow-[0_0_60px_rgba(245,158,11,0.16)] sm:h-48 sm:w-80">
              <div className="flex items-center justify-between">
                <CreditCard className="h-8 w-8 text-amber-400" aria-hidden="true" />
                <div className="h-2.5 w-24 rounded-full bg-slate-700" />
              </div>
              <div className="flex items-end justify-between">
                <div className="space-y-2 text-right">
                  <div className="h-2.5 w-32 rounded-full bg-slate-700" />
                  <div className="h-2.5 w-20 rounded-full bg-slate-800" />
                </div>
                <div className="flex h-16 w-14 items-center justify-center rounded-lg border border-amber-400/40 bg-slate-800/80">
                  <UserCheck className="h-7 w-7 text-amber-300/80" aria-hidden="true" />
                </div>
              </div>
            </div>
          </div>

          {/* Unmistakable downward arrows pointing to the physical slot directly under the screen */}
          <div className="flex flex-col items-center gap-1 pb-2" aria-hidden="true">
            <ChevronDown className="h-10 w-10 text-amber-400/40 animate-bounce" />
            <ChevronDown className="h-12 w-12 -mt-5 text-amber-400/75 animate-bounce" />
            <ChevronDown className="h-14 w-14 -mt-5 text-amber-400 animate-bounce" />
            <div className="mt-2 h-1.5 w-52 rounded-full bg-gradient-to-r from-transparent via-amber-400 to-transparent shadow-[0_0_18px_rgba(245,158,11,0.9)]" />
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 3: BIOMETRIC MATCHING IN PROGRESS
          ===================================================================== */}
      {stage === 'verifying' && (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#060B18] px-8 text-center">
          <div className="flex h-28 w-28 items-center justify-center rounded-full border border-amber-400/30 bg-amber-500/10">
            <Loader2 className="h-14 w-14 animate-spin text-amber-400" aria-hidden="true" />
          </div>
          <h1 className="mt-8 text-3xl font-extrabold text-white sm:text-4xl">
            در حال تطبیق تصویر چهره با مدرک هویتی
          </h1>
          <p className="mt-3 text-lg text-slate-400">لطفاً چند لحظه منتظر بمانید</p>
        </div>
      )}

      {/* =====================================================================
          STAGE 4 (PAGE 2 ONLY): TOUCH-ONLY DESTINATION BRANCH SELECTION
          Zero keyboard inputs, zero search boxes — pure large touch tiles!
          ===================================================================== */}
      {stage === 'select_branch' && variant === 'branch' && (
        <div className="flex h-full w-full flex-col justify-between bg-[#060B18] px-6 py-8 sm:px-12 sm:py-10">
          {/* Minimal Header */}
          <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 pb-5 pl-24">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-400/40 bg-emerald-500/15">
                <CheckCircle2 className="h-7 w-7 text-emerald-400" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-white sm:text-3xl">
                  هویت شما تائید شد · مرکز مراجعه خود را لمس کنید
                </h1>
                <p className="mt-1 text-sm text-slate-400">{branchTitle}</p>
              </div>
            </div>

            {verifyData?.ticketNumber && (
              <div className="text-left tabular-nums">
                <div className="text-xs text-slate-400">شماره نوبت</div>
                <div className="text-3xl font-black text-amber-400">
                  {toPersianNumbers(verifyData.ticketNumber)}
                </div>
              </div>
            )}
          </div>

          {/* Large Touch-Friendly Branch Grid */}
          <div className="my-6 grid flex-1 grid-cols-1 gap-4 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {branches.map((branch) => {
              const isSaving = submittingBranchId === branch.id;
              return (
                <button
                  key={branch.id}
                  type="button"
                  disabled={submittingBranchId !== ''}
                  onClick={() => handleTouchBranch(branch)}
                  className="group flex min-h-[140px] flex-col justify-between rounded-2xl border border-slate-800 bg-[#0F172A] p-6 text-right transition-all hover:border-amber-400/70 hover:bg-slate-800/90 active:scale-[0.98] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Building2
                        className="h-6 w-6 shrink-0 text-amber-400"
                        aria-hidden="true"
                      />
                      <span className="text-xl font-extrabold text-slate-50 group-hover:text-amber-300">
                        {branch.name}
                      </span>
                    </div>
                    {isSaving && (
                      <Loader2
                        className="h-5 w-5 shrink-0 animate-spin text-emerald-400"
                        aria-hidden="true"
                      />
                    )}
                  </div>

                  <div className="mt-4 space-y-1.5 text-sm text-slate-300 tabular-nums">
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                      <span>
                        {branch.building} · {branch.floor} · اتاق{' '}
                        {toPersianNumbers(branch.roomRange)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1 text-xs text-slate-400">
                      <span>
                        {branch.defaultHost} ({branch.hostRole})
                      </span>
                      <span className="font-semibold text-emerald-400">
                        انتظار {toPersianNumbers(branch.waitMinutes)} دقیقه
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Touch-Only Companion Count Selector (Zero Keyboard Needed) */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-5">
            <div className="flex items-center gap-2.5 text-base font-bold text-slate-200">
              <Users className="h-5 w-5 text-amber-400" aria-hidden="true" />
              <span>تعداد همراهان شما:</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label="تعداد همراهان">
              {COMPANION_COUNTS.map((cnt) => {
                const active = companionCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setCompanionCount(cnt)}
                    aria-pressed={active}
                    className={`min-w-[88px] rounded-xl border px-4 py-3 text-base font-bold tabular-nums transition-colors ${
                      active
                        ? 'border-amber-400 bg-amber-500 text-slate-950'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500'
                    }`}
                  >
                    {cnt === 0 ? 'بدون همراه' : `${toPersianNumbers(cnt)} نفر`}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 5: GATE OPENED CONFIRMATION + LIVE 60MM TICKET PRINTOUT
          ===================================================================== */}
      {stage === 'gate_open' && (
        <div className="flex h-full w-full items-center justify-center bg-[#04120E] px-6 py-8 sm:px-12">
          <div className="flex w-full max-w-5xl flex-col items-center justify-center gap-10 lg:flex-row lg:gap-16">
            <div className="flex flex-col items-center text-center">
              <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-emerald-400/50 bg-emerald-500/15 shadow-[0_0_70px_rgba(16,185,129,0.28)]">
                <DoorOpen className="h-12 w-12 text-emerald-400" aria-hidden="true" />
              </div>

              <h1 className="mt-6 text-3xl font-black text-emerald-300 sm:text-5xl">
                درب گیت باز شد · لطفاً عبور کنید
              </h1>

              {verifyData?.ticketNumber && (
                <div className="mt-5 text-4xl font-black tracking-wide text-white tabular-nums sm:text-5xl">
                  نوبت شما : {toPersianNumbers(verifyData.ticketNumber)}
                </div>
              )}

              {selectedRecord?.departmentName && (
                <div className="mt-6 max-w-xl rounded-2xl border border-emerald-500/30 bg-slate-950/60 px-7 py-4">
                  <div className="text-xl font-extrabold text-amber-300">
                    {selectedRecord.departmentName}
                  </div>
                  <div className="mt-1.5 text-base text-slate-200 tabular-nums">
                    {[
                      selectedRecord.building,
                      selectedRecord.floor,
                      selectedRecord.roomNumber
                        ? `اتاق ${toPersianNumbers(selectedRecord.roomNumber)}`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                  {selectedRecord.companionsCount > 0 && (
                    <div className="mt-1 text-sm text-emerald-300 tabular-nums">
                      تعداد همراه ثبت‌شده: {toPersianNumbers(selectedRecord.companionsCount)} نفر
                    </div>
                  )}
                </div>
              )}
            </div>

            {activeTicketReceipt && (
              <div className="flex shrink-0 flex-col items-center">
                <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-300/90">
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>قبض نوبت چاپ‌شده ({config.printerName})</span>
                </div>
                <ThermalReceipt
                  receipt={activeTicketReceipt}
                  showPrintButton={false}
                  showPrinterSlot
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          REJECTED / RETRY SCREEN (AUTO-RESETS FOR NEXT ATTEMPT)
          ===================================================================== */}
      {stage === 'rejected' && (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#14060A] px-8 text-center">
          <div className="flex h-28 w-28 items-center justify-center rounded-full border-2 border-red-400/50 bg-red-500/15">
            <XCircle className="h-14 w-14 text-red-400" aria-hidden="true" />
          </div>
          <h1 className="mt-8 text-3xl font-black text-red-300 sm:text-4xl">
            {rejectReason || 'احراز هویت تائید نشد'}
          </h1>
          <p className="mt-4 text-xl text-slate-300">
            لطفاً مجدداً مقابل دوربین قرار بگیرید
          </p>
        </div>
      )}

      {/* =====================================================================
          DISCREET OPERATOR MODE SWITCHER MODAL (ONLY WHEN TAPPED IN CORNER)
          ===================================================================== */}
      {operatorMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تغییر حالت صفحه کیوسک"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-6 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0F172A] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5 text-base font-bold text-slate-100">
                <Settings2 className="h-5 w-5 text-amber-400" aria-hidden="true" />
                <span>انتخاب صفحه کیوسک و پنل مدیریت</span>
              </div>
              <button
                type="button"
                onClick={() => setOperatorMenuOpen(false)}
                aria-label="بستن منو"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setOperatorMenuOpen(false);
                  onNavigate('kiosk_express');
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-4 py-4 text-right transition-colors ${
                  variant === 'express'
                    ? 'border-amber-400/70 bg-amber-500/12 text-amber-300'
                    : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">
                    صفحه ۱ — کیوسک تردد سریع (تمام‌صفحه خودکار)
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    ضبط خودکار چهره ← کارت ملی در محفظه زیر مانیتور ← تطبیق و بازگشایی درب
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-400" dir="ltr">
                  #kiosk-express
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOperatorMenuOpen(false);
                  onNavigate('kiosk_branch');
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-4 py-4 text-right transition-colors ${
                  variant === 'branch'
                    ? 'border-amber-400/70 bg-amber-500/12 text-amber-300'
                    : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">
                    صفحه ۲ — کیوسک با انتخاب مرکز مراجعه (تمام‌صفحه لمسی)
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    احراز هویت خودکار ← انتخاب لمسی شعبه/مرکز ← ثبت در صف و بازگشایی درب
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-400" dir="ltr">
                  #kiosk-branch
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setOperatorMenuOpen(false);
                  setPreviewSampleType(variant);
                  setReceiptPreviewOpen(true);
                }}
                className="flex w-full items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-right text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
              >
                <span className="inline-flex items-center gap-2">
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>پیش‌نمایش پرینت قبض شماره مراجعه‌کننده (۶۰ میلی‌متر · POS80)</span>
                </span>
              </button>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOperatorMenuOpen(false);
                    onNavigate('diagnostics');
                  }}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-xs font-semibold text-slate-200 hover:border-amber-500/40"
                >
                  عیب‌یابی و تست API
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOperatorMenuOpen(false);
                    onNavigate('settings');
                  }}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-xs font-semibold text-slate-200 hover:border-amber-500/40"
                >
                  تنظیمات پیشرفته و دوربین
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          DEDICATED 60MM POS80 TICKET PRINT PREVIEW MODAL
          ===================================================================== */}
      {receiptPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="پیش‌نمایش پرینت قبض شماره مراجعه‌کننده"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-6 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0F172A] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
                <Printer className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>نمای پرینت قبض شماره مراجعه‌کننده (POS80)</span>
              </div>
              <button
                type="button"
                onClick={() => setReceiptPreviewOpen(false)}
                aria-label="بستن پیش‌نمایش"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 flex justify-center">
              <div
                role="group"
                aria-label="نوع نمونه قبض"
                className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => setPreviewSampleType('express')}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    previewSampleType === 'express'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  قبض تردد سریع
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSampleType('branch')}
                  className={`rounded-md px-3 py-1.5 font-medium ${
                    previewSampleType === 'branch'
                      ? 'bg-slate-800 text-amber-400'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  قبض با مرکز مراجعه
                </button>
              </div>
            </div>

            <div className="mt-5">
              <ThermalReceipt
                receipt={sampleReceiptForModal}
                showPrinterSlot
                onPrint={() => {
                  onLog('INFO', `چاپ نمونه قبض نوبت ${sampleReceiptForModal.ticketNumber} ارسال شد.`);
                  window.print();
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
