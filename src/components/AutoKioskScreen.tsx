import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ClipboardList,
  DoorOpen,
  FileText,
  Gavel,
  HandHelping,
  HeartHandshake,
  LayoutGrid,
  Loader2,
  MapPin,
  Printer,
  Scale,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { CARD_SAMPLE_URL, EMBLEM_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  autoNormalizeCardAngle,
  buildOpenGateUrl,
  buildPreRegisterPayload,
  buildTouchCompanions,
  buildUploadUrl,
  getBranchVisualMeta,
  getPersianDateTime,
  getTimeNow,
  isFrameCorrupted,
  isTouchDebounced,
  selectSharpestFrame,
  shouldAutoTriggerGuardAlert,
  toPersianNumbers,
} from '../core/kioskLogic';
import type {
  ActiveView,
  AutoKioskStage,
  BranchVisualMeta,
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
import { HandCardSlotAnimation } from './HandCardSlotAnimation';
import { ThermalReceipt } from './ThermalReceipt';
import {
  computeCanvasMetrics,
  fetchKioskBranches,
  fetchKioskConfig,
  imageUrlToCroppedDataUrls,
  sendBiometricPackage,
  sendGuardHelpAlert,
  submitPreRegister,
  triggerOpenGate,
} from '../services/gateApi';
import {
  STAGE_VOICE_PROMPTS,
  speakPersianCalm,
  stopPersianVoice,
} from '../utils/kioskVoice';

interface AutoKioskScreenProps {
  variant: KioskScreenVariant;
  config: GateConfig;
  signalState: SignalConnectionState;
  onNavigate: (view: ActiveView) => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onTrace: (trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => void;
}

const COMPANION_COUNTS = [0, 1, 2, 3, 4] as const;

function renderBranchIcon(iconKey: BranchVisualMeta['iconKey'], className: string) {
  switch (iconKey) {
    case 'scale':
      return <Scale className={className} aria-hidden="true" />;
    case 'file':
      return <FileText className={className} aria-hidden="true" />;
    case 'gavel':
      return <Gavel className={className} aria-hidden="true" />;
    case 'clipboard':
      return <ClipboardList className={className} aria-hidden="true" />;
    case 'shield':
      return <ShieldCheck className={className} aria-hidden="true" />;
    case 'heart':
      return <HeartHandshake className={className} aria-hidden="true" />;
  }
}

/**
 * Full-screen (100dvh), zero-chrome, senior-accessible hands-free & touch-only Kiosk Screen.
 * - Calm Persian Voice Guidance (fa-IR) with single automatic pause repeat
 * - Universal traffic-light color coding (Green = OK/Pass, Amber = Wait/Prepare, Red = Retry)
 * - Animated Hand + Card slot visual & 4-way National ID auto-rotation
 * - Numbered, color-coded, and audio-readable destination branches (Page 2)
 * - Large "نیاز به کمک" button + automatic SignalR guard alert on 2 consecutive failures or timeout
 * - Shaky-hand touch debouncing (650ms) and generous timers for elderly / wheelchair visitors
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
  const [selectedVisualMeta, setSelectedVisualMeta] = useState<BranchVisualMeta | null>(null);
  const [companionCount, setCompanionCount] = useState<number>(0);
  const [submittingBranchId, setSubmittingBranchId] = useState<string>('');
  const [rejectReason, setRejectReason] = useState<string>('');
  const [cycleId, setCycleId] = useState<number>(0);

  // Accessibility: Voice guidance, captions, touch debounce, failure counter & guard alert
  const [voiceMuted, setVoiceMuted] = useState<boolean>(false);
  const [activeVoiceCaption, setActiveVoiceCaption] = useState<string>(
    STAGE_VOICE_PROMPTS.detecting_face
  );
  const [consecutiveFailures, setConsecutiveFailures] = useState<number>(0);
  const [guardHelpModal, setGuardHelpModal] = useState<{
    reason: 'visitor_button' | 'consecutive_failures' | 'timeout';
  } | null>(null);
  const [interactionNonce, setInteractionNonce] = useState<number>(0);
  const [normalizedCardDeg] = useState<number>(() =>
    autoNormalizeCardAngle(config.madrakCameraRotationCart)
  );

  // Discreet technician overlay menu & receipt preview modal
  const [operatorMenuOpen, setOperatorMenuOpen] = useState<boolean>(false);
  const [receiptPreviewOpen, setReceiptPreviewOpen] = useState<boolean>(false);
  const [previewSampleType, setPreviewSampleType] = useState<'express' | 'branch'>(variant);

  // Silent live WebRTC camera (automatically used if a physical camera is attached)
  const [webcamReady, setWebcamReady] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef<boolean>(true);
  const bestFaceRef = useRef<CapturedFaceCandidate | null>(null);
  const pipelineTokenRef = useRef<number>(0);
  const operatorMenuRef = useRef<boolean>(false);
  const lastTapMsRef = useRef<number>(0);
  const autoGuardTriggeredRef = useRef<boolean>(false);
  const stageRef = useRef<AutoKioskStage>(stage);
  const consecutiveFailuresRef = useRef<number>(consecutiveFailures);
  const voiceMutedRef = useRef<boolean>(voiceMuted);

  useEffect(() => {
    stageRef.current = stage;
  }, [stage]);

  useEffect(() => {
    consecutiveFailuresRef.current = consecutiveFailures;
  }, [consecutiveFailures]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  useEffect(() => {
    operatorMenuRef.current = operatorMenuOpen || receiptPreviewOpen || guardHelpModal !== null;
  }, [operatorMenuOpen, receiptPreviewOpen, guardHelpModal]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPersianVoice();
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

  // Trigger Guard / Assistant Alert (via SignalR + /api/Kiosk/Health)
  // Uses refs for stage/consecutiveFailures/voiceMuted so its identity remains stable across pipeline stages.
  const triggerGuardHelp = useCallback(
    async (
      reason: 'visitor_button' | 'consecutive_failures' | 'timeout',
      failuresOverride?: number
    ) => {
      const failures = failuresOverride ?? consecutiveFailuresRef.current;
      const currentStage = stageRef.current;
      setGuardHelpModal({ reason });
      setActiveVoiceCaption(STAGE_VOICE_PROMPTS.help_requested);
      speakPersianCalm(STAGE_VOICE_PROMPTS.help_requested, {
        muted: voiceMutedRef.current,
        tone: 'alert',
      });

      const res = await sendGuardHelpAlert(config, {
        reason,
        stage: currentStage,
        consecutiveFailures: failures,
      });

      const reasonLabel =
        reason === 'visitor_button'
          ? 'فشار دکمه نیاز به کمک توسط مراجع'
          : reason === 'consecutive_failures'
            ? `هشدار خودکار پس از ${failures} بار خطای پیاپی احراز هویت`
            : 'هشدار خودکار تاخیر طولانی مراجع در کیوسک';

      onTrace({
        method: 'WS',
        url: res.url,
        detail: reasonLabel,
        status: res.ok ? 'ok' : 'error',
        responsePreview: `HELP_NEEDED (${reason})`,
      });
      onLog('WARN', `${reasonLabel} — به نگهبانی و اپراتور باجه اطلاع داده شد.`);
    },
    [config, onLog, onTrace]
  );

  // Step-by-step Persian Voice Guidance + single automatic repeat if visitor pauses
  useEffect(() => {
    if (operatorMenuOpen || receiptPreviewOpen || guardHelpModal !== null) return;

    const prompt = STAGE_VOICE_PROMPTS[stage];
    const tone: 'prompt' | 'success' | 'alert' =
      stage === 'gate_open' || stage === 'select_branch'
        ? 'success'
        : stage === 'rejected'
          ? 'alert'
          : 'prompt';

    setActiveVoiceCaption(prompt);
    speakPersianCalm(prompt, { muted: voiceMuted, tone });

    // Repeat once automatically if the visitor pauses on awaiting_card or select_branch
    let repeatTimer: number | undefined;
    if (stage === 'awaiting_card' || stage === 'select_branch') {
      const repeatDelayMs = stage === 'awaiting_card' ? 3600 : 6500;
      repeatTimer = window.setTimeout(() => {
        if (!mountedRef.current || operatorMenuRef.current) return;
        speakPersianCalm(prompt, { muted: voiceMuted, tone });
      }, repeatDelayMs);
    }

    return () => {
      if (repeatTimer) window.clearTimeout(repeatTimer);
    };
  }, [stage, cycleId, voiceMuted, operatorMenuOpen, receiptPreviewOpen, guardHelpModal]);

  const restartCycle = useCallback(() => {
    pipelineTokenRef.current += 1;
    bestFaceRef.current = null;
    autoGuardTriggeredRef.current = false;
    setCapturedCount(0);
    setVerifyData(null);
    setSelectedRecord(null);
    setSelectedVisualMeta(null);
    setCompanionCount(0);
    setSubmittingBranchId('');
    setRejectReason('');
    setStage('detecting_face');
    setCycleId((c) => c + 1);
  }, []);

  // Reset immediately when switching between Page 1 (express) and Page 2 (branch)
  useEffect(() => {
    setConsecutiveFailures(0);
    setGuardHelpModal(null);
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

  // Automatic Hands-Free State Machine with generous patient timings for seniors
  useEffect(() => {
    let cancelled = false;
    const myToken = ++pipelineTokenRef.current;
    const isStale = () => cancelled || !mountedRef.current || myToken !== pipelineTokenRef.current;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    const waitWhileModalOpen = async () => {
      while (!isStale() && operatorMenuRef.current) {
        await sleep(250);
      }
    };

    const runAutomaticPipeline = async () => {
      // Step 1A: Visitor steps in front of the kiosk -> automatic face alignment
      await sleep(1600);
      await waitWhileModalOpen();
      if (isStale()) return;

      // Step 1B: Automatic 5-frame sharpness capture
      setStage('capturing_face');
      const frames: CapturedFaceCandidate[] = [];
      for (let i = 1; i <= 5; i++) {
        await sleep(260);
        if (isStale()) return;
        const candidate = await captureSingleFaceFrame(i);
        if (candidate === 'corrupted') {
          setRejectReason('تصویر دوربین واضح نیست؛ لطفاً مجدداً مقابل دوربین قرار بگیرید');
          setStage('rejected');
          setConsecutiveFailures((prev) => {
            const next = prev + 1;
            if (
              shouldAutoTriggerGuardAlert({
                consecutiveFailures: next,
                idleSecondsInStage: 0,
              })
            ) {
              void triggerGuardHelp('consecutive_failures', next);
            }
            return next;
          });
          await sleep(4200);
          await waitWhileModalOpen();
          if (!cancelled && mountedRef.current) restartCycle();
          return;
        }
        frames.push(candidate);
        setCapturedCount(i);
      }

      const best = selectSharpestFrame(frames);
      if (!best || isStale()) return;
      bestFaceRef.current = best.best;
      onLog('INFO', `چهره مراجع به‌صورت خودکار ثبت شد (فریم #${best.best.id}).`);

      // Step 2: Generous patient wait (5.2s) for elderly visitor to place National ID in under-monitor slot
      setStage('awaiting_card');
      await sleep(5200);
      await waitWhileModalOpen();
      if (isStale()) return;

      // Step 3: Biometric verification + 4-way card orientation auto-normalization
      setStage('verifying');
      const docImages = await imageUrlToCroppedDataUrls(
        CARD_SAMPLE_URL,
        { rx: 0.23, ry: 0.4, rw: 0.16, rh: 0.34 },
        autoNormalizeCardAngle(config.madrakCameraRotationCart)
      );
      if (isStale()) return;

      const uploadUrl = buildUploadUrl(config, 'Cart');
      const response = await sendBiometricPackage({
        config,
        currentMadrak: 'Cart',
        faceFullDataUrl: best.best.fullDataUrl,
        faceCropDataUrl: best.best.cropDataUrl,
        docFullDataUrl: docImages.fullDataUrl,
        docCropDataUrl: docImages.cropDataUrl,
      });
      if (isStale()) return;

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

        setConsecutiveFailures((prev) => {
          const next = prev + 1;
          if (
            shouldAutoTriggerGuardAlert({
              consecutiveFailures: next,
              idleSecondsInStage: 0,
            })
          ) {
            void triggerGuardHelp('consecutive_failures', next);
          }
          return next;
        });

        await sleep(4500);
        await waitWhileModalOpen();
        if (!cancelled && mountedRef.current) restartCycle();
        return;
      }

      // Approved! Reset failure streak
      setConsecutiveFailures(0);
      setVerifyData(response.parsed);
      onLog(
        'INFO',
        `احراز هویت خودکار تائید شد — نوبت ${response.parsed.ticketNumber}`
      );

      if (variant === 'express') {
        await actuateGate(response.parsed.gateOpened);
        if (isStale()) return;
        setStage('gate_open');
        await sleep(6500);
        await waitWhileModalOpen();
        if (!cancelled && mountedRef.current) restartCycle();
        return;
      }

      // Page 2: Branch Selection Gate — Show full-screen touch-only destination branches
      if (!isStale()) {
        setStage('select_branch');
      }
    };

    void runAutomaticPipeline();

    return () => {
      cancelled = true;
    };
  }, [
    cycleId,
    variant,
    config,
    captureSingleFaceFrame,
    actuateGate,
    onLog,
    onTrace,
    restartCycle,
    triggerGuardHelp,
  ]);

  // Generous 60s timeout + prolonged inactivity automatic guard alert on Page 2 branch selection
  useEffect(() => {
    if (stage !== 'select_branch' || operatorMenuOpen || receiptPreviewOpen || guardHelpModal !== null) {
      return;
    }

    const warnTimer = window.setTimeout(() => {
      if (
        !autoGuardTriggeredRef.current &&
        shouldAutoTriggerGuardAlert({
          consecutiveFailures: 0,
          idleSecondsInStage: 45,
          maxPatienceSeconds: 45,
        })
      ) {
        autoGuardTriggeredRef.current = true;
        void triggerGuardHelp('timeout', consecutiveFailures);
      }
    }, 45000);

    const resetTimer = window.setTimeout(() => {
      restartCycle();
    }, 60000);

    return () => {
      window.clearTimeout(warnTimer);
      window.clearTimeout(resetTimer);
    };
  }, [
    stage,
    operatorMenuOpen,
    receiptPreviewOpen,
    guardHelpModal,
    companionCount,
    interactionNonce,
    consecutiveFailures,
    triggerGuardHelp,
    restartCycle,
  ]);

  const markTouchAccepted = (): boolean => {
    const now = Date.now();
    if (isTouchDebounced(lastTapMsRef.current, now, 650)) {
      return false;
    }
    lastTapMsRef.current = now;
    setInteractionNonce((n) => n + 1);
    return true;
  };

  // Speak a specific branch tile aloud without selecting it (for low-literacy visitors)
  const handleSpeakBranch = (branch: KioskBranch, meta: BranchVisualMeta) => {
    if (!markTouchAccepted()) return;
    const text = `مرکز شماره ${toPersianNumbers(meta.number)}، رنگ ${meta.colorName}، ${branch.name}، ${branch.building}، ${branch.floor}`;
    setActiveVoiceCaption(text);
    speakPersianCalm(text, { muted: voiceMuted, tone: 'prompt', rate: 0.85 });
  };

  // Page 2 Touch Handler: Visitor taps a destination branch tile -> POST /api/Kiosk/PreRegister -> Open Gate
  const handleTouchBranch = async (branch: KioskBranch, meta: BranchVisualMeta) => {
    if (submittingBranchId || !verifyData) return;
    if (!markTouchAccepted()) return;

    setSubmittingBranchId(branch.id);
    setSelectedVisualMeta(meta);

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
        detail: `انتخاب لمسی شعبه (${branch.name} · شماره ${meta.number}) · همراهان: ${companionCount}`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.rawBody || res.error,
      });
      if (res.ok && res.record) {
        setSelectedRecord(res.record);
        onLog(
          'INFO',
          `مرکز مراجعه «${branch.name}» (مرکز ${toPersianNumbers(meta.number)} ${meta.colorName}) ثبت و با صف باجه همگام‌سازی شد.`
        );
      } else {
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
    }, 6500);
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
        branchVisualNumber: selectedVisualMeta?.number,
        branchColorName: selectedVisualMeta?.colorName,
        branchColorHex: selectedVisualMeta?.accentHex,
      }
    : null;

  const firstBranchMeta = getBranchVisualMeta(0);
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
          branchVisualNumber: firstBranchMeta.number,
          branchColorName: firstBranchMeta.colorName,
          branchColorHex: firstBranchMeta.accentHex,
        }
      : {}),
  };

  // Universal Traffic-Light Color Coding for Elderly / Low-Literacy Visitors:
  // Green = Correct / Pass, Amber = Wait / Prepare, Red = Retry
  const trafficLight =
    stage === 'gate_open' || stage === 'select_branch' || stage === 'capturing_face'
      ? {
          tone: 'green' as const,
          badgeClass: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200',
          dotClass: 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)]',
          label:
            stage === 'gate_open'
              ? 'سبز · تائید شد، لطفاً عبور کنید'
              : stage === 'select_branch'
                ? 'سبز · هویت شما تائید شد'
                : 'سبز · چهره شناسایی شد، ثابت بمانید',
        }
      : stage === 'rejected'
        ? {
            tone: 'red' as const,
            badgeClass: 'border-red-400/60 bg-red-500/20 text-red-200',
            dotClass: 'bg-red-400 shadow-[0_0_12px_rgba(248,113,113,0.9)]',
            label: 'قرمز · لطفاً دوباره تلاش کنید',
          }
        : {
            tone: 'amber' as const,
            badgeClass: 'border-amber-400/60 bg-amber-500/20 text-amber-200',
            dotClass: 'bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.9)]',
            label: 'زرد · کمی صبر کنید و راهنما را دنبال کنید',
          };

  const showFloatingHelpButton =
    stage === 'detecting_face' ||
    stage === 'capturing_face' ||
    stage === 'awaiting_card' ||
    stage === 'verifying' ||
    stage === 'rejected';

  return (
    <div
      className="relative flex h-dvh w-screen select-none flex-col overflow-hidden bg-[#050914] text-slate-50"
      data-auto-kiosk-variant={variant}
      data-auto-kiosk-stage={stage}
    >
      {/* Top-Left Corner Controls: Operator Menu + Live Server Status + Calm Voice Mute Toggle */}
      <div className="fixed top-4 left-4 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOperatorMenuOpen(true)}
          aria-label="منوی اپراتور کیوسک"
          title="تغییر صفحه کیوسک / تنظیمات"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/40 bg-slate-900/50 text-slate-300 opacity-35 backdrop-blur-sm transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <LayoutGrid className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => {
            setVoiceMuted((prev) => {
              const next = !prev;
              if (next) stopPersianVoice();
              return next;
            });
          }}
          aria-label={voiceMuted ? 'وصل راهنمای صوتی فارسی' : 'قطع راهنمای صوتی فارسی'}
          aria-pressed={!voiceMuted}
          title={voiceMuted ? 'صدای راهنما قطع است' : 'راهنمای صوتی فارسی روشن است'}
          className={`flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-sm transition-colors ${
            voiceMuted
              ? 'border-slate-700 bg-slate-900/75 text-slate-400'
              : 'border-amber-400/50 bg-amber-500/15 text-amber-300'
          }`}
        >
          {voiceMuted ? (
            <VolumeX className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <div
          role="status"
          aria-label={serverStatusLabel}
          title={serverStatusLabel}
          data-server-status={signalState}
          className={`flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-sm transition-colors ${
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

      {/* Prominent "نیاز به کمک" Button for Elderly / Low-Literacy Visitors (Camera / Card / Retry stages) */}
      {showFloatingHelpButton && (
        <button
          type="button"
          onClick={() => {
            if (!markTouchAccepted()) return;
            void triggerGuardHelp('visitor_button');
          }}
          className="fixed bottom-6 right-6 z-30 flex min-h-[68px] items-center gap-3 rounded-2xl border-2 border-amber-400/75 bg-amber-500 px-6 py-3.5 text-xl font-black text-slate-950 shadow-[0_12px_36px_rgba(245,158,11,0.35)] transition-transform hover:bg-amber-400 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-300"
        >
          <HandHelping className="h-7 w-7 shrink-0" aria-hidden="true" />
          <span>نیاز به کمک</span>
        </button>
      )}

      {/* =====================================================================
          STAGE 1: AUTOMATIC FACE DETECTION + DISTANCE ARROWS + VOICE CAPTION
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

          {/* Cinematic radial vignette */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_46%,transparent_24%,rgba(5,9,20,0.82)_72%,rgba(5,9,20,0.96)_100%)]"
          />

          {/* Top Traffic-Light Badge + Simple Heading */}
          <div className="pointer-events-none absolute inset-x-0 top-5 z-10 flex flex-col items-center px-6 text-center">
            <div className="flex items-center gap-3">
              <img
                src={EMBLEM_URL}
                alt="دادبان"
                referrerPolicy="no-referrer"
                className="h-11 w-11 rounded-xl border border-amber-400/30 object-cover opacity-95 shadow-lg"
              />
              <div
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-extrabold backdrop-blur-md ${trafficLight.badgeClass}`}
              >
                <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
                <span>{trafficLight.label}</span>
              </div>
            </div>

            <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-white drop-shadow-md sm:text-4xl">
              {stage === 'capturing_face'
                ? 'چهره شناسایی شد · لطفاً ثابت بمانید'
                : 'لطفاً مستقیم به دوربین نگاه کنید'}
            </h1>
            <p className="mt-1.5 text-base font-semibold text-amber-200/95">
              {stage === 'capturing_face'
                ? 'در حال ثبت تصویر باکیفیت...'
                : 'در صورت فاصله، کمی نزدیک‌تر بیایید'}
            </p>
          </div>

          {/* Center Biometric Face Alignment Frame + Visual Distance Arrows */}
          <div className="pointer-events-none relative z-10 flex items-center justify-center">
            <div className="relative -translate-y-10 flex items-center justify-center">
              {stage === 'detecting_face' && (
                <>
                  <ArrowDown className="absolute -top-9 h-7 w-7 animate-bounce text-amber-400" aria-hidden="true" />
                  <ArrowUp className="absolute -bottom-9 h-7 w-7 animate-bounce text-amber-400" aria-hidden="true" />
                  <ArrowLeft className="absolute -right-10 h-7 w-7 animate-pulse text-amber-400" aria-hidden="true" />
                  <ArrowRight className="absolute -left-10 h-7 w-7 animate-pulse text-amber-400" aria-hidden="true" />
                </>
              )}

              <div className="relative h-72 w-60 sm:h-84 sm:w-72">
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
                        ? 'rgba(16, 185, 129, 0.7)'
                        : 'rgba(245, 158, 11, 0.55)'
                    }
                    strokeWidth="2.5"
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
          </div>

          {/* Bottom 5-Frame Progress + Subtle Spoken Caption */}
          <div className="pointer-events-none absolute inset-x-0 bottom-8 z-10 flex flex-col items-center gap-3 px-6">
            <div className="flex items-center gap-2.5" aria-hidden="true">
              {[1, 2, 3, 4, 5].map((idx) => (
                <span
                  key={idx}
                  className={`h-2.5 w-11 rounded-full transition-colors duration-200 ${
                    capturedCount >= idx ? 'bg-emerald-400' : 'bg-slate-700/80'
                  }`}
                />
              ))}
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-700/70 bg-slate-950/75 px-4 py-1.5 text-sm font-medium text-slate-200 backdrop-blur-md">
              <Volume2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>{activeVoiceCaption}</span>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 2: ALL-VISUAL HAND + NATIONAL ID CARD SLOT ANIMATION
          ===================================================================== */}
      {stage === 'awaiting_card' && (
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-[#060B18] px-8 py-10 text-center">
          <div className="flex flex-col items-center">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
            >
              <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
              <span>{trafficLight.label}</span>
            </div>

            <h1 className="mt-5 max-w-3xl text-3xl font-extrabold leading-snug text-white sm:text-5xl [text-wrap:balance]">
              لطفاً کارت ملی خود را در محفظه زیر مانیتور قرار دهید
            </h1>
          </div>

          {/* Animated Hand placing National ID into illuminated under-monitor tray */}
          <HandCardSlotAnimation />

          {/* Voice Guidance Caption */}
          <div className="inline-flex items-center gap-2.5 rounded-full border border-slate-800 bg-slate-900/85 px-5 py-2 text-sm font-semibold text-amber-200">
            <Volume2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>{activeVoiceCaption}</span>
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 3: BIOMETRIC MATCHING + 4-WAY AUTO-ROTATION REASSURANCE
          ===================================================================== */}
      {stage === 'verifying' && (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#060B18] px-8 text-center">
          <div
            className={`mb-6 inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
          >
            <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
            <span>{trafficLight.label}</span>
          </div>

          <div className="flex h-28 w-28 items-center justify-center rounded-full border-2 border-amber-400/40 bg-amber-500/10">
            <Loader2 className="h-14 w-14 animate-spin text-amber-400" aria-hidden="true" />
          </div>
          <h1 className="mt-7 text-3xl font-extrabold text-white sm:text-4xl">
            در حال تطبیق تصویر چهره با کارت ملی
          </h1>
          <p className="mt-3 text-lg font-medium text-slate-300">
            لطفاً کمی صبر کنید · زاویه کارت به‌صورت خودکار اصلاح می‌شود (
            {toPersianNumbers(normalizedCardDeg)}°)
          </p>
        </div>
      )}

      {/* =====================================================================
          STAGE 4 (PAGE 2 ONLY): NUMBERED, COLOR-CODED & VOICE-READABLE BRANCHES
          Zero scrollbars at 1440x900, valid non-nested <button> DOM, 650ms debounce
          ===================================================================== */}
      {stage === 'select_branch' && variant === 'branch' && (
        <div className="flex h-full w-full flex-col justify-between bg-[#060B18] px-6 py-5 sm:px-10 sm:py-6">
          {/* Header with Traffic-Light Green Banner + Prominent Help Button */}
          <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 pb-4 pl-36">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-emerald-400/50 bg-emerald-500/20">
                <CheckCircle2 className="h-7 w-7 text-emerald-400" aria-hidden="true" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/15 px-3 py-0.5 text-xs font-extrabold text-emerald-300">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                    <span>سبز · هویت تائید شد</span>
                  </span>
                  <span className="text-xs text-slate-400">{branchTitle}</span>
                </div>
                <h1 className="mt-1 text-xl font-black text-white sm:text-2xl">
                  شماره یا رنگ مرکز خود را لمس کنید (یا دکمه صدا را بزنید)
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-4">
              {verifyData?.ticketNumber && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-1.5 text-center tabular-nums">
                  <div className="text-[11px] text-slate-400">شماره نوبت</div>
                  <div className="text-2xl font-black text-amber-400">
                    {toPersianNumbers(verifyData.ticketNumber)}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  if (!markTouchAccepted()) return;
                  void triggerGuardHelp('visitor_button');
                }}
                className="flex min-h-[54px] items-center gap-2.5 rounded-xl border-2 border-amber-400/75 bg-amber-500 px-5 py-2.5 text-base font-black text-slate-950 shadow-lg transition-transform hover:bg-amber-400 active:scale-[0.97]"
              >
                <HandHelping className="h-6 w-6 shrink-0" aria-hidden="true" />
                <span>نیاز به کمک</span>
              </button>
            </div>
          </div>

          {/* 3x2 Color-Coded, Numbered Touch Branch Grid (Fits cleanly without scrolling) */}
          <div className="my-4 grid flex-1 grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {branches.slice(0, 6).map((branch, idx) => {
              const meta = getBranchVisualMeta(idx);
              const isSaving = submittingBranchId === branch.id;
              return (
                <div
                  key={branch.id}
                  className={`flex min-h-[152px] flex-col justify-between overflow-hidden rounded-2xl border-2 bg-[#0F172A] transition-colors ${meta.borderClass}`}
                >
                  {/* Top Distinct Color Strip */}
                  <div
                    className="h-2 w-full"
                    style={{ backgroundColor: meta.accentHex }}
                    aria-hidden="true"
                  />

                  {/* Main Touch Area (Selects Branch) */}
                  <button
                    type="button"
                    disabled={submittingBranchId !== ''}
                    onClick={() => handleTouchBranch(branch, meta)}
                    className="flex flex-1 flex-col justify-between px-4 pt-3 pb-2 text-right transition-colors hover:bg-slate-800/70 active:scale-[0.99] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span
                          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-2xl font-black shadow-md tabular-nums ${meta.badgeBgClass}`}
                        >
                          {toPersianNumbers(meta.number)}
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            {renderBranchIcon(meta.iconKey, `h-5 w-5 shrink-0 ${meta.textClass}`)}
                            <span className="text-lg font-extrabold text-white">
                              {branch.name}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-xs font-bold">
                            <span
                              className="inline-block h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: meta.accentHex }}
                              aria-hidden="true"
                            />
                            <span className={meta.textClass}>
                              مرکز {toPersianNumbers(meta.number)} · رنگ {meta.colorName}
                            </span>
                          </div>
                        </div>
                      </div>

                      {isSaving && (
                        <Loader2
                          className="h-6 w-6 shrink-0 animate-spin text-emerald-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-xs text-slate-300 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {branch.building} · {branch.floor} · اتاق {toPersianNumbers(branch.roomRange)}
                      </span>
                      <span className="font-bold text-emerald-400">
                        {toPersianNumbers(branch.waitMinutes)} دقیقه
                      </span>
                    </div>
                  </button>

                  {/* Sibling Speaker Button (Reads Branch Name & Color Aloud without selecting) */}
                  <div className="border-t border-slate-800/80 bg-slate-950/55 px-3 py-1.5">
                    <button
                      type="button"
                      onClick={() => handleSpeakBranch(branch, meta)}
                      aria-label={`پخش صدای ${branch.name}`}
                      className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-sm font-bold text-slate-100 transition-colors hover:border-amber-400/60 hover:bg-slate-800 active:scale-[0.98]"
                    >
                      <Volume2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      <span>شنیدن نام مرکز ({toPersianNumbers(meta.number)})</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Touch-Only Large Companion Count Selector (Shaky-hand friendly) */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800/80 pt-3.5">
            <div className="flex items-center gap-2.5 text-base font-extrabold text-slate-100">
              <Users className="h-6 w-6 text-amber-400" aria-hidden="true" />
              <span>تعداد همراهان شما:</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5" role="group" aria-label="تعداد همراهان">
              {COMPANION_COUNTS.map((cnt) => {
                const active = companionCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      if (!markTouchAccepted()) return;
                      setCompanionCount(cnt);
                    }}
                    aria-pressed={active}
                    className={`min-h-[52px] min-w-[104px] rounded-xl border-2 px-5 py-2.5 text-base font-black tabular-nums transition-colors ${
                      active
                        ? 'border-amber-300 bg-amber-400 text-slate-950 shadow-md'
                        : 'border-slate-700 bg-slate-900 text-slate-100 hover:border-slate-500'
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
          STAGE 5: GREEN GATE OPENED + COLOR/NUMBERED 60MM RECEIPT PRINTOUT
          ===================================================================== */}
      {stage === 'gate_open' && (
        <div className="flex h-full w-full items-center justify-center bg-[#04120E] px-6 py-8 sm:px-12">
          <div className="flex w-full max-w-5xl flex-col items-center justify-center gap-10 lg:flex-row lg:gap-16">
            <div className="flex flex-col items-center text-center">
              <div
                className={`mb-5 inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
              >
                <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
                <span>{trafficLight.label}</span>
              </div>

              <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-emerald-400/60 bg-emerald-500/20 shadow-[0_0_70px_rgba(16,185,129,0.3)]">
                <DoorOpen className="h-12 w-12 text-emerald-400" aria-hidden="true" />
              </div>

              <h1 className="mt-5 text-3xl font-black text-emerald-300 sm:text-5xl">
                درب باز شد · لطفاً عبور کنید
              </h1>

              <p className="mt-2.5 text-lg font-bold text-emerald-100">
                برگه نوبت چاپ‌شده را از دستگاه بردارید
              </p>

              {verifyData?.ticketNumber && (
                <div className="mt-4 text-4xl font-black tracking-wide text-white tabular-nums sm:text-5xl">
                  نوبت شما : {toPersianNumbers(verifyData.ticketNumber)}
                </div>
              )}

              {selectedRecord?.departmentName && (
                <div className="mt-5 max-w-xl rounded-2xl border-2 border-emerald-400/40 bg-slate-950/70 px-7 py-4">
                  {selectedVisualMeta && (
                    <div className="mb-2 flex items-center justify-center gap-2.5">
                      <span
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-lg font-black ${selectedVisualMeta.badgeBgClass}`}
                      >
                        {toPersianNumbers(selectedVisualMeta.number)}
                      </span>
                      <span className={`text-base font-extrabold ${selectedVisualMeta.textClass}`}>
                        مرکز شماره {toPersianNumbers(selectedVisualMeta.number)} · رنگ{' '}
                        {selectedVisualMeta.colorName}
                      </span>
                    </div>
                  )}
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
          RED STAGE: REJECTED / RETRY SCREEN (TRACKS 2 CONSECUTIVE FAILURES)
          ===================================================================== */}
      {stage === 'rejected' && (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#14060A] px-8 text-center">
          <div
            className={`mb-6 inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
          >
            <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
            <span>{trafficLight.label}</span>
          </div>

          <div className="flex h-28 w-28 items-center justify-center rounded-full border-2 border-red-400/60 bg-red-500/15">
            <XCircle className="h-14 w-14 text-red-400" aria-hidden="true" />
          </div>
          <h1 className="mt-7 text-3xl font-black text-red-300 sm:text-4xl">
            {rejectReason || 'احراز هویت تائید نشد'}
          </h1>
          <p className="mt-3 text-xl font-bold text-slate-200">
            لطفاً مجدداً مقابل دوربین قرار بگیرید یا دکمه «نیاز به کمک» را بزنید
          </p>
        </div>
      )}

      {/* =====================================================================
          GUARD / ASSISTANT HELP DISPATCHED OVERLAY (MANUAL OR AUTO-SIGNALR)
          ===================================================================== */}
      {guardHelpModal && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-label="درخواست کمک و حضور راهنما"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-6 backdrop-blur-md"
        >
          <div className="w-full max-w-xl rounded-3xl border-2 border-amber-400/70 bg-[#0F172A] p-8 text-center shadow-2xl">
            <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full border-2 border-amber-400/60 bg-amber-500/20">
              <ShieldAlert className="h-12 w-12 text-amber-300" aria-hidden="true" />
            </div>

            <h2 className="mt-6 text-3xl font-black text-white">
              راهنما و نگهبان در حال آمدن است
            </h2>
            <p className="mt-3 text-xl font-bold text-amber-200">
              لطفاً همین جا منتظر بمانید تا همکار ما شما را راهنمایی کند
            </p>
            <p className="mt-2 text-sm text-slate-400">
              {guardHelpModal.reason === 'consecutive_failures'
                ? 'به دلیل دو بار خطای پیاپی، پیام کمک به‌صورت خودکار به باجه نگهبانی ارسال شد.'
                : guardHelpModal.reason === 'timeout'
                  ? 'به دلیل مکث طولانی، درخواست راهنما به‌صورت خودکار به نگهبانی ارسال شد.'
                  : 'درخواست شما از طریق سیستم مرکزی به نگهبان و اپراتور باجه ارسال شد.'}
            </p>

            <button
              type="button"
              onClick={() => {
                setGuardHelpModal(null);
                setConsecutiveFailures(0);
                restartCycle();
              }}
              className="mt-8 min-h-[60px] w-full rounded-2xl bg-emerald-500 px-6 py-4 text-xl font-black text-slate-950 transition-colors hover:bg-emerald-400"
            >
              متوجه شدم · شروع مجدد
            </button>
          </div>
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
