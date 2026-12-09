import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Camera,
  CameraOff,
  CheckCircle2,
  CreditCard,
  DoorOpen,
  FileText,
  Loader2,
  ScanFace,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { CARD_SAMPLE_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  buildKioskBranchesUrl,
  buildKioskPreRegisterUrl,
  buildOpenGateUrl,
  buildUploadUrl,
  getPersianDateTime,
  getTimeNow,
  isFrameCorrupted,
  selectSharpestFrame,
  toPersianNumbers,
} from '../core/kioskLogic';
import type {
  CapturedFaceCandidate,
  EndpointTrace,
  GateConfig,
  KioskBranch,
  KioskPublicConfig,
  KioskQueueRecord,
  KioskStage,
  MadrakType,
  ReceiptRecord,
  SignalConnectionState,
  SimulationOutcome,
  VerificationResult,
} from '../core/types';
import {
  computeCanvasMetrics,
  fetchKioskBranches,
  fetchKioskConfig,
  imageUrlToCroppedDataUrls,
  sendBiometricPackage,
  triggerOpenGate,
} from '../services/gateApi';
import { BranchPreRegisterPanel } from './BranchPreRegisterPanel';
import { ThermalReceipt } from './ThermalReceipt';

interface KioskViewProps {
  config: GateConfig;
  signalState: SignalConnectionState;
  resetSignal: number;
  onUpdateConfig: (partial: Partial<GateConfig>) => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onTrace: (trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => void;
}

const OUTCOME_LABELS: Array<{ id: SimulationOutcome; label: string }> = [
  { id: 'approved', label: 'تائید هویت و بازگشایی گیت' },
  { id: 'liveness_fail', label: 'عدم تشخیص چهره زنده' },
  { id: 'mismatch_fail', label: 'عدم تطابق چهره و مدرک' },
  { id: 'invalid_json', label: 'پاسخ نامعتبر سرور' },
  { id: 'network_error', label: 'خطای ارتباط با سرور' },
];

export function KioskView({
  config,
  signalState,
  resetSignal,
  onUpdateConfig,
  onLog,
  onTrace,
}: KioskViewProps) {
  const [stage, setStage] = useState<KioskStage>('ready');
  const [nowDate, setNowDate] = useState<Date>(() => new Date());

  // Face 5-frame sharpness stack (Cam2Faces_Stack / Cam2Frame_Stack / Cam2Faces_score)
  const [faceCandidates, setFaceCandidates] = useState<CapturedFaceCandidate[]>([]);
  const [bestFace, setBestFace] = useState<CapturedFaceCandidate | null>(null);

  // Document capture state (madrakFaces / currentMadrak)
  const [currentMadrak, setCurrentMadrak] = useState<MadrakType | ''>('');
  const [docFullUrl, setDocFullUrl] = useState<string>('');
  const [docCropUrl, setDocCropUrl] = useState<string>('');

  // Server result, receipt, and gate actuation state
  const [topLabel, setTopLabel] = useState<string>(
    'لطفا چهره خود را درون کادر زرد رنگ قرار دهید.'
  );
  const [bottomLabel, setBottomLabel] = useState<string>('آماده اسکن چهره');
  const [ticketNumber, setTicketNumber] = useState<string>('');
  const [rawServerReply, setRawServerReply] = useState<string>('');
  const [lastVerify, setLastVerify] = useState<VerificationResult | null>(null);
  const [receipt, setReceipt] = useState<ReceiptRecord | null>(null);
  const [gateOpened, setGateOpened] = useState<boolean>(false);
  const [autoResetSeconds, setAutoResetSeconds] = useState<number | null>(null);
  const [autoResetPaused, setAutoResetPaused] = useState<boolean>(false);

  // New Kiosk API public config & active branches catalog (GET /api/Kiosk/Config & /api/Kiosk/Branches)
  const [publicConfig, setPublicConfig] = useState<KioskPublicConfig | null>(null);
  const [branches, setBranches] = useState<KioskBranch[]>([]);
  const [branchesLoading, setBranchesLoading] = useState<boolean>(false);

  // Live WebRTC webcam state
  const [useWebcam, setUseWebcam] = useState<boolean>(false);
  const [webcamError, setWebcamError] = useState<string>('');
  const [liveBrightness, setLiveBrightness] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sendingRef = useRef<boolean>(false);
  const timersRef = useRef<number[]>([]);

  const clearPendingTimers = useCallback(() => {
    for (const t of timersRef.current) {
      window.clearTimeout(t);
    }
    timersRef.current = [];
  }, []);

  const refreshControls = useCallback(() => {
    clearPendingTimers();
    sendingRef.current = false;
    setStage('ready');
    setFaceCandidates([]);
    setBestFace(null);
    setCurrentMadrak('');
    setDocFullUrl('');
    setDocCropUrl('');
    setTopLabel('لطفا چهره خود را درون کادر زرد رنگ قرار دهید.');
    setBottomLabel('آماده اسکن چهره');
    setTicketNumber('');
    setRawServerReply('');
    setLastVerify(null);
    setReceipt(null);
    setGateOpened(false);
    setAutoResetSeconds(null);
    setAutoResetPaused(false);
  }, [clearPendingTimers]);

  const loadKioskMetadata = useCallback(async () => {
    setBranchesLoading(true);
    const [cfgRes, brRes] = await Promise.all([
      fetchKioskConfig(config),
      fetchKioskBranches(config),
    ]);
    setBranchesLoading(false);

    if (cfgRes.ok && cfgRes.data) {
      setPublicConfig(cfgRes.data);
    }
    if (brRes.ok) {
      setBranches(brRes.branches);
    }
  }, [config]);

  useEffect(() => {
    loadKioskMetadata();
  }, [loadKioskMetadata]);

  // Reset when TopNav reset button is triggered
  useEffect(() => {
    if (resetSignal > 0) {
      refreshControls();
      onLog('INFO', 'چرخه کیوسک به حالت آماده اسکن چهره بازنشانی شد.');
    }
  }, [resetSignal, refreshControls, onLog]);

  // Real-time Jalali clock
  useEffect(() => {
    const id = window.setInterval(() => setNowDate(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-reset countdown after terminal state (mirrors await Task.Delay(3000); refreshControls();)
  useEffect(() => {
    if (autoResetSeconds === null || autoResetPaused) return;
    if (autoResetSeconds <= 0) {
      refreshControls();
      return;
    }
    const id = window.setTimeout(() => {
      setAutoResetSeconds((s) => (s !== null ? s - 1 : null));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [autoResetSeconds, autoResetPaused, refreshControls]);

  // Manage optional live WebRTC camera stream
  useEffect(() => {
    let cancelled = false;

    const stopStream = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };

    if (!useWebcam) {
      stopStream();
      setWebcamError('');
      setLiveBrightness(null);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setWebcamError('مرورگر فعلی از دسترسی مستقیم به وب‌کم پشتیبانی نمی‌کند.');
      setUseWebcam(false);
      return;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: 800, height: 600 } })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setWebcamError('');
        onLog('INFO', `دوربین چهره (ایندکس ${config.faceCameraIndex}) با موفقیت متصل شد.`);
      })
      .catch(() => {
        if (!cancelled) {
          setWebcamError('امکان دسترسی به دوربین سیستم وجود ندارد؛ نمایشگر شبیه‌سازی فعال باقی ماند.');
          setUseWebcam(false);
        }
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [useWebcam, config.faceCameraIndex, onLog]);

  // Cleanup on unmount
  useEffect(() => () => clearPendingTimers(), [clearPendingTimers]);

  // Capture frame from live webcam OR realistic studio sample
  const captureFaceFrameFromSource = useCallback(
    async (frameIndex: number): Promise<CapturedFaceCandidate | 'corrupted'> => {
      if (useWebcam && videoRef.current && videoRef.current.videoWidth > 0) {
        const video = videoRef.current;
        const fullCanvas = document.createElement('canvas');
        fullCanvas.width = video.videoWidth;
        fullCanvas.height = video.videoHeight;
        const fctx = fullCanvas.getContext('2d');
        if (fctx) {
          // Horizontal mirror matching faceImage.Flip(FlipType.Horizontal)
          fctx.translate(fullCanvas.width, 0);
          fctx.scale(-1, 1);
          fctx.drawImage(video, 0, 0);
        }

        const metrics = computeCanvasMetrics(fullCanvas);
        setLiveBrightness(metrics.meanBrightness);
        if (isFrameCorrupted(metrics.meanBrightness, 10)) {
          return 'corrupted';
        }

        // Crop center region mirroring faceRect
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

      // Studio sample portrait crop (face centered in sample_visitor_portrait)
      const jitter = (frameIndex - 3) * 0.004;
      const result = await imageUrlToCroppedDataUrls(VISITOR_SAMPLE_URL, {
        rx: 0.38 + jitter,
        ry: 0.14,
        rw: 0.25,
        rh: 0.36,
      });

      const simulatedSharpness =
        Math.round((result.sharpness + [1.2, 4.1, 7.6, 5.3, 3.4][frameIndex - 1]) * 10) /
        10;

      return {
        id: frameIndex,
        fullDataUrl: result.fullDataUrl,
        cropDataUrl: result.cropDataUrl,
        sharpness: simulatedSharpness,
        timestamp: getTimeNow(),
      };
    },
    [useWebcam]
  );

  // Stage 1 -> Stage 2: Exact 5-frame centered capture + sharpness selection (Cam2Faces_Stack.Count > 4)
  const handleStartFaceScan = useCallback(async () => {
    if (sendingRef.current || stage === 'scanning_face') return;

    clearPendingTimers();
    setStage('scanning_face');
    setFaceCandidates([]);
    setBestFace(null);
    setTopLabel('لطفا چهره خود را درون کادر زرد رنگ قرار دهید.');
    setBottomLabel('در حال ثبت ۵ فریم استاندارد چهره...');
    onLog(
      'INFO',
      `شروع اسکن چهره (آستانه مرکزیت: ±${config.faceCenterThreshold}px، چرخش: ${config.faceCameraRotation}°)`
    );

    const collected: CapturedFaceCandidate[] = [];
    for (let i = 1; i <= 5; i++) {
      await new Promise((r) => setTimeout(r, 240));
      const candidate = await captureFaceFrameFromSource(i);
      if (candidate === 'corrupted') {
        setStage('camera_corrupted');
        setBottomLabel('فریم دوربین سیاه یا مخدوش است — در حال راه‌اندازی مجدد دوربین');
        onLog('WARN', 'face frame corrupted -> RestartFaceCamera');
        const t = window.setTimeout(() => refreshControls(), 2400);
        timersRef.current.push(t);
        return;
      }
      collected.push(candidate);
      setFaceCandidates([...collected]);
    }

    const picked = selectSharpestFrame(collected);
    if (!picked) {
      refreshControls();
      return;
    }

    setBestFace(picked.best);
    setStage('awaiting_document');
    setTopLabel('لطفا مدرک هویتی خود را داخل محل اسکن مناسب قرار دهید');
    setBottomLabel('آماده اسکن مدرک هویتی');
    onLog(
      'INFO',
      `بهترین فریم چهره انتخاب شد (فریم #${picked.best.id} با امتیاز وضوح لاپلاسین ${picked.best.sharpness}). انتقال به مرحله اسکن مدرک.`
    );
  }, [
    stage,
    clearPendingTimers,
    config.faceCenterThreshold,
    config.faceCameraRotation,
    captureFaceFrameFromSource,
    refreshControls,
    onLog,
  ]);

  // Stage 2 -> Stage 3 -> Stage 4: Exact Document Capture + sendToServer + PrintAppointment + OpenGate
  const handleScanDocument = useCallback(
    async (docType: 'Cart' | 'Doc') => {
      if (!bestFace || sendingRef.current) return;
      sendingRef.current = true;

      const appliedRotation =
        docType === 'Cart'
          ? config.madrakCameraRotationCart
          : config.madrakCameraRotationDocs;

      setCurrentMadrak(docType);
      setStage('processing');
      setTopLabel('درحال بررسی تصاویر و احراز هویت در سرور مرکزی');
      setBottomLabel('درحال پردازش تصاویر');

      onLog(
        'INFO',
        `مدرک هویتی با کلاس ${docType} تشخیص داده شد (چرخش اعمال‌شده: ${appliedRotation}°). استخراج تصویر پرسنلی مدرک...`
      );

      // Extract full doc + portrait crop mirroring ProcessMadrakFrame
      const docImages = await imageUrlToCroppedDataUrls(
        CARD_SAMPLE_URL,
        { rx: 0.23, ry: 0.4, rw: 0.16, rh: 0.34 },
        0
      );
      setDocFullUrl(docImages.fullDataUrl);
      setDocCropUrl(docImages.cropDataUrl);

      const uploadUrl = buildUploadUrl(config, docType);
      onLog(
        'INFO',
        `ارسال ۴ فایل (face1.jpg, face2.jpg, cart1.jpg, cart2.jpg) به ${uploadUrl}`
      );

      const response = await sendBiometricPackage({
        config,
        currentMadrak: docType,
        faceFullDataUrl: bestFace.fullDataUrl,
        faceCropDataUrl: bestFace.cropDataUrl,
        docFullDataUrl: docImages.fullDataUrl,
        docCropDataUrl: docImages.cropDataUrl,
      });

      setRawServerReply(response.rawBody || response.networkError || '');

      if (response.networkError) {
        onTrace({
          method: 'POST',
          url: uploadUrl,
          detail: `multipart/form-data (4 files, gn=${config.gateNumber}, cm=${docType})`,
          status: 'error',
          responsePreview: response.networkError,
        });
        onLog('ERROR', `sendToServer error: ${response.networkError}`);
        setStage('error_network');
        setTopLabel('ارتباط با سرور مرکزی برقرار نشد');
        setBottomLabel('خطا در ارتباط با سرور');
        setAutoResetSeconds(8);
        sendingRef.current = false;
        return;
      }

      onTrace({
        method: 'POST',
        url: uploadUrl,
        detail: `multipart/form-data (face1, face2, cart1, cart2)`,
        status: response.parsed.kind === 'approved' ? 'ok' : 'error',
        responsePreview: response.rawBody,
      });

      const parsed = response.parsed;

      if (parsed.kind === 'invalid_json') {
        setStage('error_invalid_json');
        setTopLabel('پاسخ دریافتی از سرور قابل پردازش نبود');
        setBottomLabel('پاسخ سرور نامعتبر است');
        onLog('ERROR', 'پاسخ سرور نامعتبر است (Invalid JSON)');
        setAutoResetSeconds(8);
        sendingRef.current = false;
        return;
      }

      if (parsed.kind === 'approved') {
        const now = new Date();
        const nobat = parsed.ticketNumber || '101';
        setStage('approved');
        setTicketNumber(nobat);
        setLastVerify(parsed);
        setTopLabel('احراز هویت شما با موفقیت تائید شد');
        setBottomLabel('لطفا وارد شوید و منتظر اعلام نوبت بمانید');

        const newReceipt: ReceiptRecord = {
          ticketNumber: nobat,
          entryId: parsed.entryId,
          queueRecordId: parsed.queueRecordId,
          jalaliDate: getPersianDateTime(now, true),
          timeStr: getTimeNow(now),
          branchName: publicConfig?.branchName || config.branchName,
          gateNumber: config.gateNumber,
          printerName: config.printerName,
          madrakType: docType,
        };
        setReceipt(newReceipt);
        onLog(
          'INFO',
          `هویت تائید شد — نوبت ${nobat}${parsed.queueRecordId ? ` (${parsed.queueRecordId})` : ''} روی چاپگر ${config.printerName} صادر شد.`
        );

        // If POST /api/Kiosk/Verify already opened the gate server-side and openGateLocal is false, mark opened directly.
        if (
          config.apiMode === 'kiosk_v2' &&
          !config.openGateLocal &&
          parsed.gateOpened
        ) {
          setGateOpened(true);
          onLog(
            'INFO',
            'درب گیت به صورت خودکار توسط POST /api/Kiosk/Verify بازگشایی و رویداد SignalR (refreshList) ارسال شد.'
          );
          setAutoResetSeconds(25);
          sendingRef.current = false;
          return;
        }

        // Mirrors await Task.Delay(1000) -> PrintAppointment -> await Task.Delay(3000) -> OpenGate()
        const openTimer = window.setTimeout(async () => {
          const gateUrl = buildOpenGateUrl(config);
          const gateRes = await triggerOpenGate(config);
          setGateOpened(gateRes.ok);
          onTrace({
            method: gateRes.method,
            url: gateUrl,
            detail: config.openGateLocal
              ? 'فرمان مستقیم به رله محلی گیت (openGateLocal=true)'
              : config.apiMode === 'kiosk_v2'
                ? 'بازگشایی رله گیت از طریق POST /api/Kiosk/OpenGate'
                : 'فرمان بازگشایی گیت از طریق سرور مرکزی (openGateLocal=false)',
            status: gateRes.ok ? 'ok' : 'error',
            responsePreview: gateRes.ok ? 'HTTP 200 OK' : gateRes.error,
          });
          if (gateRes.ok) {
            onLog('INFO', `فرمان بازگشایی گیت با موفقیت ارسال شد: ${gateUrl}`);
          } else {
            onLog('ERROR', `OpenGate Error: ${gateRes.error || 'خطای رله'}`);
          }
          // Start gentle countdown so operator/visitor can pick a branch & companions or print the 60mm receipt
          setAutoResetSeconds(config.apiMode === 'kiosk_v2' ? 25 : 12);
          sendingRef.current = false;
        }, 900);
        timersRef.current.push(openTimer);
        return;
      }

      if (parsed.kind === 'liveness_fail') {
        setStage('rejected_liveness');
        setTopLabel('بررسی زنده‌بودن چهره تائید نشد');
        setBottomLabel('عدم تشخیص چهره زنده یا واقعی');
        onLog('WARN', 'احراز هویت رد شد: عدم تشخیص چهره زنده یا واقعی');
        setAutoResetSeconds(8);
        sendingRef.current = false;
        return;
      }

      setStage('rejected_mismatch');
      setTopLabel('تصویر چهره با عکس مدرک هویتی همخوانی ندارد');
      setBottomLabel('عدم تطابق چهره و تصویر مدرک');
      onLog('WARN', 'احراز هویت رد شد: عدم تطابق چهره و تصویر مدرک');
      setAutoResetSeconds(8);
      sendingRef.current = false;
    },
    [bestFace, config, publicConfig?.branchName, onLog, onTrace]
  );

  const handlePreRegisterSaved = useCallback((record: KioskQueueRecord) => {
    setReceipt((prev) =>
      prev
        ? {
            ...prev,
            queueRecordId: record.id,
            departmentName: record.departmentName,
            departmentLocation: [
              record.building,
              record.floor,
              record.roomNumber ? `اتاق ${toPersianNumbers(record.roomNumber)}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
            hostName: record.hostName,
            visitorName: record.fullName,
            visitPurpose: record.visitPurpose,
            companionsCount: record.companionsCount,
          }
        : prev
    );
  }, []);

  // Compute current active step index (1..4)
  const stepIndex =
    stage === 'ready' || stage === 'scanning_face' || stage === 'camera_corrupted'
      ? 1
      : stage === 'awaiting_document'
        ? 2
        : stage === 'processing'
          ? 3
          : 4;

  const isSuccess = stage === 'approved';
  const isError =
    stage === 'rejected_liveness' ||
    stage === 'rejected_mismatch' ||
    stage === 'error_invalid_json' ||
    stage === 'error_network' ||
    stage === 'camera_corrupted';

  const activeUploadPreview = buildUploadUrl(
    config,
    currentMadrak || 'Cart'
  );
  const activeGatePreview = buildOpenGateUrl(config);
  const activePreRegPreview = buildKioskPreRegisterUrl(config);
  const activeBranchesPreview = buildKioskBranchesUrl(config);
  const gateHttpMethod =
    !config.openGateLocal && config.apiMode === 'kiosk_v2' ? 'POST' : 'GET';

  const signalLabel =
    signalState === 'connected'
      ? 'متصل به هاب SignalR'
      : signalState === 'reconnecting'
        ? 'در حال اتصال مجدد به SignalR'
        : 'قطع ارتباط با SignalR';

  const signalDotClass =
    signalState === 'connected'
      ? 'bg-emerald-400'
      : signalState === 'reconnecting'
        ? 'bg-amber-400'
        : 'bg-red-500';

  return (
    <div
      className="mx-auto max-w-[1440px] space-y-4 px-4 py-4 sm:px-6 lg:px-8"
      data-kiosk-stage={stage}
    >
      {/* Institutional Context Row (Zero static pills, unboxed metadata with typographic separators) */}
      <div className="flex flex-col justify-between gap-3 border-b border-slate-800/80 pb-3.5 md:flex-row md:items-center">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-50 sm:text-xl [text-wrap:balance]">
            {publicConfig?.branchName || config.branchName}
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums sm:text-sm">
            <span>گیت شماره {toPersianNumbers(config.gateNumber)}</span>
            <span aria-hidden="true">·</span>
            <span>{toPersianNumbers(getPersianDateTime(nowDate, true))}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{toPersianNumbers(getTimeNow(nowDate))}</span>
            <span aria-hidden="true">·</span>
            <span>
              {config.apiMode === 'kiosk_v2' ? 'API کیوسک (/api/Kiosk)' : 'حالت سازگار (/ImageUpload)'}
            </span>
            {publicConfig && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  آستانه تطبیق {toPersianNumbers(Math.round(publicConfig.minCompareScore * 100))}٪
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <span
                className={`h-2 w-2 rounded-full ${signalDotClass}`}
                aria-hidden="true"
              />
              <span>{signalLabel}</span>
            </span>
          </div>
        </div>

        {/* Execution Mode Segmented Control */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="حالت اجرای سخت‌افزار"
            className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900/90 p-1"
          >
            <button
              type="button"
              onClick={() => onUpdateConfig({ executionMode: 'simulation' })}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                config.executionMode === 'simulation'
                  ? 'bg-slate-800 text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              حالت شبیه‌سازی
            </button>
            <button
              type="button"
              onClick={() => onUpdateConfig({ executionMode: 'live' })}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                config.executionMode === 'live'
                  ? 'bg-slate-800 text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              اتصال مستقیم سرور
            </button>
          </div>

          <button
            type="button"
            onClick={() => setUseWebcam((prev) => !prev)}
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              useWebcam
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
            }`}
          >
            {useWebcam ? (
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <CameraOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{useWebcam ? 'وب‌کم واقعی فعال' : 'اتصال وب‌کم واقعی'}</span>
          </button>
        </div>
      </div>

      {webcamError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
        >
          {webcamError}
        </div>
      )}

      {/* Main 2-Column 1440px Balanced Split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-stretch">
        {/* Primary Focal Anchor: Biometric Optical Viewport (7 cols) */}
        <section
          aria-label="نمای دوربین بیومتریک و هدایت مراجع"
          className="flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0F172A] lg:col-span-7"
        >
          {/* Top Guidance Banner (topLable) */}
          <div className="flex items-center justify-between gap-4 border-b border-slate-800/90 bg-slate-900/70 px-5 py-3.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-slate-400">
                راهنمای مرحله {toPersianNumbers(stepIndex)} از ۴
              </p>
              <h2 className="mt-0.5 text-base font-bold text-slate-50 sm:text-lg">
                {topLabel}
              </h2>
            </div>
            <div className="shrink-0 text-left font-mono text-xs text-slate-400 tabular-nums">
              {stage === 'awaiting_document'
                ? `CAM #${config.madrakCameraIndex}`
                : `CAM #${config.faceCameraIndex}`}
              {liveBrightness !== null && (
                <div className="text-[11px] text-slate-500">
                  Luma {liveBrightness}
                </div>
              )}
            </div>
          </div>

          {/* Optical Viewport */}
          <div className="relative flex h-[390px] flex-1 items-center justify-center overflow-hidden bg-[#060A13] sm:h-[450px] lg:min-h-[430px]">
            {/* Visual Source: Live WebRTC Video OR Realistic Studio Preview */}
            {useWebcam && stage !== 'awaiting_document' ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
            ) : (
              <img
                src={
                  stage === 'awaiting_document'
                    ? CARD_SAMPLE_URL
                    : VISITOR_SAMPLE_URL
                }
                alt={
                  stage === 'awaiting_document'
                    ? 'محل اسکن مدرک هویتی'
                    : 'تصویر دوربین چهره مراجع'
                }
                referrerPolicy="no-referrer"
                className={`h-full w-full object-cover transition-opacity duration-300 ${
                  stage === 'awaiting_document'
                    ? 'object-center'
                    : 'object-[50%_18%]'
                } ${stage === 'processing' ? 'opacity-45' : 'opacity-95'}`}
              />
            )}

            {/* Architectural Alignment Reticle positioned cleanly around the face */}
            {(stage === 'ready' || stage === 'scanning_face') && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative -translate-y-7 h-56 w-48 sm:h-64 sm:w-56">
                  <svg
                    viewBox="0 0 240 280"
                    className="h-full w-full"
                    aria-hidden="true"
                  >
                    {/* Corner brackets: Amber while positioning, Emerald on 5/5 lock */}
                    <g
                      fill="none"
                      stroke={
                        faceCandidates.length >= 5 ? '#10B981' : '#F59E0B'
                      }
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    >
                      <path d="M10 42 V14 Q10 10 14 10 H42" />
                      <path d="M198 10 H226 Q230 10 230 14 V42" />
                      <path d="M10 238 V266 Q10 270 14 270 H42" />
                      <path d="M198 270 H226 Q230 270 230 266 V238" />
                    </g>
                    {/* Subtle biometric center oval */}
                    <ellipse
                      cx="120"
                      cy="136"
                      rx="76"
                      ry="98"
                      fill="none"
                      stroke={
                        faceCandidates.length >= 5
                          ? 'rgba(16, 185, 129, 0.55)'
                          : 'rgba(245, 158, 11, 0.45)'
                      }
                      strokeWidth="1.5"
                      strokeDasharray="6 6"
                    />
                  </svg>

                  {/* Scanning sweep line during active 5-frame capture */}
                  {stage === 'scanning_face' && (
                    <div className="absolute inset-x-3 inset-y-4 overflow-hidden rounded-xl">
                      <div className="animate-scan-sweep h-0.5 w-full bg-gradient-to-r from-transparent via-amber-400 to-transparent shadow-[0_0_12px_rgba(245,158,11,0.8)]" />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Document Guide Overlay (replaces Arrows_down_animated.gif) */}
            {stage === 'awaiting_document' && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-slate-950/35">
                <div className="flex h-48 w-72 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-amber-400/80 bg-slate-950/30 sm:w-80">
                  <ArrowDown
                    className="h-9 w-9 text-amber-400 animate-bounce"
                    aria-hidden="true"
                  />
                  <span className="mt-2 text-sm font-semibold text-amber-200">
                    محل قرارگیری کارت ملی یا شناسنامه
                  </span>
                </div>
              </div>
            )}

            {/* Processing Spinner Overlay (replaces amalie-steiness.gif) */}
            {stage === 'processing' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/65 backdrop-blur-[2px]">
                <Loader2
                  className="h-12 w-12 animate-spin text-amber-400"
                  aria-hidden="true"
                />
                <p className="mt-4 text-base font-bold text-slate-100">
                  درحال پردازش تصاویر و ارسال به سرور
                </p>
                <p className="mt-1 font-mono text-xs text-slate-400" dir="ltr">
                  POST {activeUploadPreview}
                </p>
              </div>
            )}

            {/* Verified / Rejected Center Emblem Overlay (replaces check-mark-verified.gif / close.gif) */}
            {isSuccess && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/80 px-6 text-center backdrop-blur-xs">
                <div className="flex h-16 w-16 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-500/15">
                  <CheckCircle2
                    className="h-10 w-10 text-emerald-400"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-4 text-xl font-bold text-emerald-300 sm:text-2xl">
                  لطفا وارد شوید و منتظر اعلام نوبت بمانید
                </p>
                <p className="mt-2 text-3xl font-extrabold text-white tabular-nums">
                  نوبت شما : {toPersianNumbers(ticketNumber)}
                </p>
                {(lastVerify?.compareScore !== undefined || lastVerify?.queueRecordId) && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-300 tabular-nums">
                    {lastVerify.livenessScore !== undefined && (
                      <span>
                        زنده‌سنجی {toPersianNumbers(Math.round(lastVerify.livenessScore * 100))}٪
                      </span>
                    )}
                    {lastVerify.compareScore !== undefined && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          تطبیق چهره {toPersianNumbers(Math.round(lastVerify.compareScore * 100))}٪
                        </span>
                      </>
                    )}
                    {lastVerify.queueRecordId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-emerald-300" dir="ltr">
                          {lastVerify.queueRecordId}
                        </span>
                      </>
                    )}
                  </div>
                )}
                <div className="mt-3.5 flex items-center gap-2 text-sm text-emerald-200">
                  <DoorOpen className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {gateOpened
                      ? 'فرمان بازگشایی گیت با موفقیت اجرا شد'
                      : 'در حال ارسال فرمان بازگشایی گیت...'}
                  </span>
                </div>
              </div>
            )}

            {isError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/82 px-6 text-center backdrop-blur-xs">
                <div className="flex h-16 w-16 items-center justify-center rounded-full border border-red-400/40 bg-red-500/15">
                  <XCircle
                    className="h-10 w-10 text-red-400"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-4 text-xl font-bold text-red-300 sm:text-2xl">
                  {bottomLabel}
                </p>
                <p className="mt-2 max-w-md text-xs text-slate-400">
                  دسترسی به گیت صادر نشد. لطفاً وضعیت نور و مدرک هویتی را بررسی و مجدداً اقدام نمایید.
                </p>
              </div>
            )}

            {/* Measured Bottom Scrim (hidden during terminal full-screen overlays to avoid duplication) */}
            {!isSuccess && !isError && stage !== 'processing' && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#060A13]/95 via-[#060A13]/70 to-transparent px-5 pb-3.5 pt-10">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <div className="text-[11px] text-slate-400">وضعیت فعلی گیت</div>
                    <div className="mt-0.5 text-base font-bold text-slate-50">
                      {bottomLabel}
                    </div>
                  </div>

                  {/* 5-Frame Progress Bars (Cam2Faces_Stack) */}
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-xs text-slate-400 tabular-nums">
                      نمونه‌برداری چهره: {toPersianNumbers(faceCandidates.length)} از ۵ فریم
                    </span>
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      {[1, 2, 3, 4, 5].map((idx) => {
                        const done = faceCandidates.length >= idx;
                        return (
                          <span
                            key={idx}
                            className={`h-1.5 w-7 rounded-full transition-colors ${
                              done ? 'bg-emerald-400' : 'bg-slate-700'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Primary Action Footer of Optical Stage */}
          <div className="flex flex-col gap-3 border-t border-slate-800/90 bg-slate-900/60 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              {(stage === 'ready' || stage === 'scanning_face') && (
                <button
                  type="button"
                  disabled={stage === 'scanning_face'}
                  onClick={handleStartFaceScan}
                  className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950 whitespace-nowrap transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  <ScanFace className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {stage === 'scanning_face'
                      ? 'در حال ثبت ۵ فریم چهره...'
                      : 'شروع اسکن چهره'}
                  </span>
                </button>
              )}

              {stage === 'awaiting_document' && (
                <>
                  <button
                    type="button"
                    onClick={() => handleScanDocument('Cart')}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 whitespace-nowrap transition-colors hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    <CreditCard className="h-4 w-4" aria-hidden="true" />
                    <span>قرار دادن کارت ملی (Cart)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleScanDocument('Doc')}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-100 whitespace-nowrap transition-colors hover:border-amber-500/50 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    <FileText className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    <span>قرار دادن شناسنامه / گذرنامه (Doc)</span>
                  </button>
                </>
              )}

              {(isSuccess || isError) && (
                <>
                  <button
                    type="button"
                    onClick={refreshControls}
                    className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 whitespace-nowrap transition-colors hover:bg-amber-400"
                  >
                    <span>شروع نوبت جدید</span>
                  </button>
                  {autoResetSeconds !== null && (
                    <button
                      type="button"
                      onClick={() => setAutoResetPaused((p) => !p)}
                      className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-300 tabular-nums hover:text-slate-100"
                    >
                      {autoResetPaused
                        ? 'بازنشانی خودکار متوقف شد'
                        : `بازنشانی خودکار تا ${toPersianNumbers(autoResetSeconds)} ثانیه (توقف)`}
                    </button>
                  )}
                </>
              )}
            </div>

            {/* Clean Simulation Outcome Selector (Only shown in simulation mode) */}
            {config.executionMode === 'simulation' && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="sim-outcome-select"
                  className="text-xs text-slate-400 whitespace-nowrap"
                >
                  پاسخ شبیه‌سازی سرور:
                </label>
                <select
                  id="sim-outcome-select"
                  value={config.simulationOutcome}
                  onChange={(e) =>
                    onUpdateConfig({
                      simulationOutcome: e.target.value as SimulationOutcome,
                    })
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-400 focus:outline-none"
                >
                  {OUTCOME_LABELS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </section>

        {/* Secondary Column: Process Rail, Captured Biometrics & Receipt/Endpoint Panel (5 cols) */}
        <aside
          aria-label="جزئیات فرایند احراز هویت و قبض نوبت"
          className="flex flex-col gap-4 lg:col-span-5"
        >
          {/* 1. Process Stepper — Clean Hairline Grid (Zero Nested Card Boxes) */}
          <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-4">
            <h3 className="text-sm font-bold text-slate-100">
              روند استاندارد احراز هویت گیت
            </h3>
            <ol className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-slate-800/80 pt-3">
              {[
                {
                  num: 1,
                  title: 'اسکن چهره زنده',
                  desc: 'ثبت ۵ فریم و انتخاب بیشترین وضوح',
                },
                {
                  num: 2,
                  title: 'تشخیص و اسکن مدرک',
                  desc: 'کلاس‌بندی Cart / Doc و برش چهره',
                },
                {
                  num: 3,
                  title: 'تطبیق در سرور مرکزی',
                  desc:
                    config.apiMode === 'kiosk_v2'
                      ? 'ارسال ۴ تصویر به /api/Kiosk/Verify'
                      : 'ارسال ۴ تصویر به ImageUpload',
                },
                {
                  num: 4,
                  title:
                    config.apiMode === 'kiosk_v2'
                      ? 'بازگشایی، قبض و انتخاب شعبه'
                      : 'چاپ قبض و بازگشایی',
                  desc:
                    config.apiMode === 'kiosk_v2'
                      ? `ثبت شعبه مقصد، همراهان و چاپ ${config.printerName}`
                      : `چاپگر ${config.printerName} و فرمان OpenGate`,
                },
              ].map((item) => {
                const completed =
                  stepIndex > item.num || (item.num === 4 && isSuccess);
                const active = stepIndex === item.num && !isError;
                const failedHere = item.num === 4 && isError;
                return (
                  <li
                    key={item.num}
                    className={`rounded-lg px-2.5 py-2 transition-colors ${
                      failedHere
                        ? 'bg-red-500/10'
                        : completed
                          ? 'bg-emerald-500/8'
                          : active
                            ? 'bg-amber-500/10'
                            : 'bg-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
                      <span
                        className={
                          failedHere
                            ? 'text-red-400'
                            : completed
                              ? 'text-emerald-400'
                              : active
                                ? 'text-amber-400'
                                : 'text-slate-500'
                        }
                      >
                        مرحله {toPersianNumbers(item.num)}
                      </span>
                      {completed && (
                        <CheckCircle2
                          className="h-3.5 w-3.5 text-emerald-400"
                          aria-hidden="true"
                        />
                      )}
                      {failedHere && (
                        <ShieldAlert
                          className="h-3.5 w-3.5 text-red-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-100">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {item.desc}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>

          {/* 2. Captured Biometric Pair (person_face & madrak_face) */}
          <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-100">
                تصاویر استخراج‌شده برای تطبیق
              </h3>
              <span className="font-mono text-[11px] text-slate-400">
                4x JPEG · multipart
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3.5">
              {/* person_face */}
              <div className="space-y-1.5">
                <div className="relative aspect-[4/3.6] overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
                  {bestFace ? (
                    <img
                      src={bestFace.cropDataUrl}
                      alt="تصویر برش‌خورده چهره مراجع"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center px-3 text-center text-xs text-slate-500">
                      <ScanFace className="mb-1.5 h-6 w-6 text-slate-700" aria-hidden="true" />
                      <span>در انتظار ثبت چهره</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">چهره مراجع</span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {bestFace ? `وضوح ${bestFace.sharpness}` : 'face2.jpg'}
                  </span>
                </div>
              </div>

              {/* madrak_face */}
              <div className="space-y-1.5">
                <div className="relative aspect-[4/3.6] overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
                  {docCropUrl ? (
                    <img
                      src={docCropUrl}
                      alt="تصویر پرسنلی استخراج‌شده از مدرک هویتی"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center px-3 text-center text-xs text-slate-500">
                      <CreditCard className="mb-1.5 h-6 w-6 text-slate-700" aria-hidden="true" />
                      <span>در انتظار اسکن مدرک</span>
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-200">چهره مدرک</span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {currentMadrak ? `کلاس ${currentMadrak}` : 'cart2.jpg'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Dynamic Outcome / Thermal Receipt OR Active Endpoint Contract */}
          <div className="flex flex-1 flex-col justify-between rounded-2xl border border-slate-800 bg-[#0F172A] p-4">
            {receipt && isSuccess ? (
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-emerald-300">
                    پیش‌نمایش قبض نوبت صادرشده
                  </h3>
                  <span className="text-xs text-slate-400 tabular-nums">
                    ۶۰ میلی‌متر · {receipt.printerName}
                  </span>
                </div>
                <ThermalReceipt
                  receipt={receipt}
                  onPrint={() => {
                    onLog(
                      'INFO',
                      `چاپ مجدد قبض نوبت ${receipt.ticketNumber} ارسال شد.`
                    );
                    window.print();
                  }}
                />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-100">
                    اندپوینت‌ها و بسته ارسالی فعال
                  </h3>
                  <span className="text-xs text-slate-400">
                    {config.openGateLocal ? 'رله محلی' : 'رله سرور مرکزی'}
                  </span>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="border-b border-slate-800/80 pb-2">
                    <div className="text-[11px] text-slate-400">
                      {config.apiMode === 'kiosk_v2'
                        ? 'احراز هویت یک‌مرحله‌ای کیوسک (POST)'
                        : 'آپلود تصاویر بیومتریک (POST)'}
                    </div>
                    <div
                      className="mt-0.5 truncate font-mono text-[11px] text-amber-300/90"
                      dir="ltr"
                      title={activeUploadPreview}
                    >
                      {activeUploadPreview}
                    </div>
                  </div>

                  {config.apiMode === 'kiosk_v2' && (
                    <div className="border-b border-slate-800/80 pb-2">
                      <div className="text-[11px] text-slate-400">
                        ثبت شعبه مقصد و همراهان (POST) · لیست شعب (GET)
                      </div>
                      <div
                        className="mt-0.5 truncate font-mono text-[11px] text-sky-300/90"
                        dir="ltr"
                        title={`${activePreRegPreview} | ${activeBranchesPreview}`}
                      >
                        {activePreRegPreview}
                      </div>
                    </div>
                  )}

                  <div className="border-b border-slate-800/80 pb-2">
                    <div className="text-[11px] text-slate-400">
                      فرمان بازگشایی گیت ({gateHttpMethod})
                    </div>
                    <div
                      className="mt-0.5 truncate font-mono text-[11px] text-emerald-300/90"
                      dir="ltr"
                      title={activeGatePreview}
                    >
                      {activeGatePreview}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-400">
                      هاب SignalR (refreshList · QUEUE_UPDATED)
                    </div>
                    <div
                      className="mt-0.5 truncate font-mono text-[11px] text-slate-300"
                      dir="ltr"
                      title={config.signalServer}
                    >
                      {config.signalServer}
                    </div>
                  </div>
                </div>

                {/* 4 File Readiness Indicator */}
                <div className="border-t border-slate-800/80 pt-2.5">
                  <div className="mb-1.5 text-[11px] text-slate-400">
                    فایل‌های فرم multipart (کلید <span className="font-mono">files</span>):
                  </div>
                  <div className="grid grid-cols-4 gap-2 text-center font-mono text-[11px]" dir="ltr">
                    {[
                      { name: 'face1.jpg', ready: Boolean(bestFace?.fullDataUrl) },
                      { name: 'face2.jpg', ready: Boolean(bestFace?.cropDataUrl) },
                      { name: 'cart1.jpg', ready: Boolean(docFullUrl) },
                      { name: 'cart2.jpg', ready: Boolean(docCropUrl) },
                    ].map((f) => (
                      <div
                        key={f.name}
                        className={`rounded-lg border py-1 transition-colors ${
                          f.ready
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : 'border-slate-800 bg-slate-950/70 text-slate-500'
                        }`}
                      >
                        {f.name}
                      </div>
                    ))}
                  </div>
                </div>

                {rawServerReply && isError && (
                  <div className="rounded-lg border border-red-500/30 bg-red-950/20 p-2.5">
                    <div className="text-[11px] font-semibold text-red-300">
                      پاسخ خام سرور:
                    </div>
                    <pre
                      className="mt-1 overflow-x-auto font-mono text-[11px] text-slate-300"
                      dir="ltr"
                    >
                      {rawServerReply}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Post-Verification Destination Branch & Companions Registration (/api/Kiosk/PreRegister & PUT /api/Kiosk/Queue/{id}) */}
      {isSuccess && config.apiMode === 'kiosk_v2' && (
        <BranchPreRegisterPanel
          config={config}
          branches={branches}
          branchesLoading={branchesLoading}
          onRefreshBranches={loadKioskMetadata}
          entryId={lastVerify?.entryId ?? 0}
          turnNumber={Number.parseInt(ticketNumber, 10) || 1001}
          queueRecordId={lastVerify?.queueRecordId}
          onInteract={() => setAutoResetPaused(true)}
          onSaved={handlePreRegisterSaved}
          onLog={onLog}
          onTrace={onTrace}
        />
      )}
    </div>
  );
}
