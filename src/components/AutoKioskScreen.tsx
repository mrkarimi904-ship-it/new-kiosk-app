import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  DoorOpen,
  FileText,
  Gavel,
  HandHelping,
  HeartHandshake,
  LayoutGrid,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Printer,
  RotateCw,
  Scale,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Ticket,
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
  buildOpenGateUrl,
  buildPreRegisterPayload,
  buildSignalRHubUrl,
  buildTouchCompanions,
  buildTrafficEntryPayload,
  buildUploadUrl,
  decideOpenGateTransition,
  decidePrintIsolation,
  formatRoomLabel,
  getBranchVisualMeta,
  getCameraVideoRotationClasses,
  getPersianDateTime,
  getTimeNow,
  getTrafficModeDefaults,
  getTrafficModeLabel,
  isFrameCorrupted,
  isTouchDebounced,
  normalizeCameraRotationDeg,
  resolveEffectiveTrafficMode,
  rotateCameraStep90,
  selectSharpestFrame,
  shouldAutoTriggerGuardAlert,
  toPersianNumbers,
  validateBiometricPackageInputs,
  type FaceGuidanceHint,
} from '../core/kioskLogic';
import type {
  ActiveView,
  AutoKioskStage,
  BranchVisualMeta,
  CapturedFaceCandidate,
  EndpointTrace,
  FaceRect,
  GateConfig,
  KioskBranch,
  KioskQueueRecord,
  KioskScreenVariant,
  KioskTrafficMode,
  KioskTrafficModeConfig,
  ReceiptRecord,
  SignalConnectionState,
  VerificationResult,
} from '../core/types';
import { CameraCalibrationModal } from './CameraCalibrationModal';
import { HandCardSlotAnimation } from './HandCardSlotAnimation';
import { ThermalReceipt } from './ThermalReceipt';
import {
  computeCanvasMetrics,
  evaluateCapturedDocumentFeatures,
  evaluateFaceFrameSimilarity,
  fetchKioskBranches,
  fetchKioskConfig,
  fetchKioskTrafficMode,
  imageUrlToCroppedDataUrls,
  safePrintAppointment,
  sendBiometricPackage,
  sendGuardHelpAlert,
  submitKioskTrafficEntry,
  submitPreRegister,
  triggerOpenGate,
} from '../services/gateApi';
import {
  captureMadrakImagesFromVideo,
  captureSharpFaceCandidate,
  evaluateLiveFaceVideoFrame,
  evaluateLiveMadrakVideoFrame,
  openDualKioskCameras,
  sampleVideoRgba,
} from '../utils/kioskCamera';
import {
  STAGE_VOICE_PROMPTS,
  speakPersianCalm,
  stopPersianVoice,
} from '../utils/kioskVoice';

interface AutoKioskScreenProps {
  variant: KioskScreenVariant;
  config: GateConfig;
  signalState: SignalConnectionState;
  onSignalStateChange?: (state: SignalConnectionState) => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onUpdateConfig?: (partial: Partial<GateConfig>) => void;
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
  onSignalStateChange,
  isFullscreen = false,
  onToggleFullscreen,
  onUpdateConfig,
  onNavigate,
  onLog,
  onTrace,
}: AutoKioskScreenProps) {
  const initialMode: KioskTrafficMode = config.trafficMode || 'normal';
  const [trafficModeConfig, setTrafficModeConfig] = useState<KioskTrafficModeConfig>(() =>
    getTrafficModeDefaults(initialMode, config.gateNumber)
  );
  const activeTrafficMode = trafficModeConfig.kioskTrafficMode;

  const [stage, setStage] = useState<AutoKioskStage>(() =>
    initialMode === 'fast_2' ? 'fast_button_ready' : 'detecting_face'
  );
  const [fastSubmitting, setFastSubmitting] = useState<boolean>(false);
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
    initialMode === 'fast_2'
      ? STAGE_VOICE_PROMPTS.fast_button_ready
      : initialMode === 'fast_1'
        ? STAGE_VOICE_PROMPTS.detecting_face_fast1
        : STAGE_VOICE_PROMPTS.detecting_face
  );
  const [consecutiveFailures, setConsecutiveFailures] = useState<number>(0);
  const [guardHelpModal, setGuardHelpModal] = useState<{
    reason: 'visitor_button' | 'consecutive_failures' | 'timeout' | 'relay_failure';
  } | null>(null);
  const [gateRelayFailed, setGateRelayFailed] = useState<boolean>(false);
  const [gateRelayError, setGateRelayError] = useState<string>('');
  const [printWarning, setPrintWarning] = useState<string>('');
  const [interactionNonce, setInteractionNonce] = useState<number>(0);
  const normFaceDeg = normalizeCameraRotationDeg(config.faceCameraRotation);
  const normalizedCardDeg = normalizeCameraRotationDeg(config.madrakCameraRotationCart);

  // Discreet mode selector modal & Live dual-camera calibration modal
  const [operatorMenuOpen, setOperatorMenuOpen] = useState<boolean>(false);
  const [cameraModalOpen, setCameraModalOpen] = useState<boolean>(false);

  // Auto-detected dual live WebRTC cameras:
  // 1) Tablet front/integrated camera for visitor face capture
  // 2) Connected external USB webcam for National ID card scanning
  const [webcamReady, setWebcamReady] = useState<boolean>(false);
  const [madrakReady, setMadrakReady] = useState<boolean>(false);
  const [activeFaceStream, setActiveFaceStream] = useState<MediaStream | null>(null);
  const [activeMadrakStream, setActiveMadrakStream] = useState<MediaStream | null>(null);
  const [cameraRefreshNonce, setCameraRefreshNonce] = useState<number>(0);
  const [faceCamLabel, setFaceCamLabel] = useState<string>('');
  const [madrakCamLabel, setMadrakCamLabel] = useState<string>('');
  const [cameraAccessNote, setCameraAccessNote] = useState<string>('');
  const [faceHint, setFaceHint] = useState<FaceGuidanceHint>('no_face');
  const [faceHintText, setFaceHintText] = useState<string>(
    'لطفاً مقابل دوربین در مرکز کادر بایستید'
  );
  const [cardDetectedNotice, setCardDetectedNotice] = useState<boolean>(false);
  const [manualCardConfirmCount, setManualCardConfirmCount] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const madrakVideoRef = useRef<HTMLVideoElement | null>(null);
  const madrakPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const madrakStreamRef = useRef<MediaStream | null>(null);
  const webcamReadyRef = useRef<boolean>(false);
  const madrakReadyRef = useRef<boolean>(false);
  const faceRotationRef = useRef<number>(normFaceDeg);
  const madrakRotationRef = useRef<number>(normalizedCardDeg);
  const lastFaceRectRef = useRef<FaceRect | null>(null);
  const manualCardConfirmRef = useRef<number>(0);
  const camerasProbedRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const bestFaceRef = useRef<CapturedFaceCandidate | null>(null);
  const sendingLockRef = useRef<boolean>(false);
  const madrakHasFrameRef = useRef<boolean>(false);
  const pipelineTokenRef = useRef<number>(0);
  const actionResetTimerRef = useRef<number | null>(null);
  const operatorMenuRef = useRef<boolean>(false);
  const lastTapMsRef = useRef<number>(0);
  const autoGuardTriggeredRef = useRef<boolean>(false);
  const stageRef = useRef<AutoKioskStage>(stage);
  const consecutiveFailuresRef = useRef<number>(consecutiveFailures);
  const voiceMutedRef = useRef<boolean>(voiceMuted);
  const pendingServerTrafficModeRef = useRef<KioskTrafficModeConfig | null>(null);
  const trafficPollInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    stageRef.current = stage;
    if (
      pendingServerTrafficModeRef.current &&
      stage !== 'verifying' &&
      stage !== 'gate_open'
    ) {
      const pending = pendingServerTrafficModeRef.current;
      pendingServerTrafficModeRef.current = null;
      setTrafficModeConfig((prev) =>
        prev.kioskTrafficMode === pending.kioskTrafficMode &&
        prev.modeCode === pending.modeCode &&
        prev.gateNumber === pending.gateNumber
          ? prev
          : pending
      );
    }
  }, [stage]);

  useEffect(() => {
    consecutiveFailuresRef.current = consecutiveFailures;
  }, [consecutiveFailures]);

  useEffect(() => {
    voiceMutedRef.current = voiceMuted;
  }, [voiceMuted]);

  useEffect(() => {
    webcamReadyRef.current = webcamReady;
  }, [webcamReady]);

  useEffect(() => {
    madrakReadyRef.current = madrakReady;
  }, [madrakReady]);

  useEffect(() => {
    faceRotationRef.current = normFaceDeg;
  }, [normFaceDeg]);

  useEffect(() => {
    madrakRotationRef.current = normalizedCardDeg;
  }, [normalizedCardDeg]);

  useEffect(() => {
    manualCardConfirmRef.current = manualCardConfirmCount;
  }, [manualCardConfirmCount]);

  useEffect(() => {
    operatorMenuRef.current = operatorMenuOpen || cameraModalOpen || guardHelpModal !== null;
  }, [operatorMenuOpen, cameraModalOpen, guardHelpModal]);

  useEffect(() => {
    setBranchTitle(config.branchName);
  }, [config.branchName]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (actionResetTimerRef.current !== null) {
        window.clearTimeout(actionResetTimerRef.current);
        actionResetTimerRef.current = null;
      }
      stopPersianVoice();
    };
  }, []);

  // Immediately reflect simulation / manual TrafficMode overrides before async polling resolves
  useEffect(() => {
    if (config.executionMode === 'simulation' || config.syncTrafficModeFromServer === false) {
      pendingServerTrafficModeRef.current = null;
      setTrafficModeConfig(getTrafficModeDefaults(config.trafficMode || 'normal', config.gateNumber));
    }
  }, [
    config.executionMode,
    config.trafficMode,
    config.syncTrafficModeFromServer,
    config.gateNumber,
  ]);

  // Load static/semi-static GET /api/Kiosk/Config and /Branches (decoupled from camera rotation changes)
  useEffect(() => {
    let active = true;
    const cfgSnapshot: GateConfig = {
      ...config,
      kioskApiBase: config.kioskApiBase,
      signalServer: config.signalServer,
      gateNumber: config.gateNumber,
      executionMode: config.executionMode,
    };

    const loadCatalog = async () => {
      const [cfgRes, brRes] = await Promise.all([
        fetchKioskConfig(cfgSnapshot),
        fetchKioskBranches(cfgSnapshot),
      ]);
      if (!active) return;
      if (cfgRes.ok && cfgRes.data?.branchName) {
        setBranchTitle(cfgRes.data.branchName);
      }
      if (brRes.ok && brRes.branches.length > 0) {
        setBranches(brRes.branches);
      }
    };

    void loadCatalog();
    return () => {
      active = false;
    };
  }, [
    config.executionMode,
    config.kioskApiBase,
    config.signalServer,
    config.gateNumber,
    config.branchName,
  ]);

  // Live automatic TrafficMode sync: instant SignalR (/message) push via SSE + 5s backup polling
  useEffect(() => {
    let active = true;
    if (config.executionMode !== 'live' || config.syncTrafficModeFromServer === false) {
      return;
    }

    const syncSnapshot: GateConfig = {
      ...config,
      kioskApiBase: config.kioskApiBase,
      signalServer: config.signalServer,
      gateNumber: config.gateNumber,
      executionMode: config.executionMode,
      trafficMode: config.trafficMode,
      syncTrafficModeFromServer: config.syncTrafficModeFromServer,
    };

    const applyServerMode = (nextMode: KioskTrafficModeConfig, sourceLabel = 'سرور') => {
      if (stageRef.current === 'verifying' || stageRef.current === 'gate_open') {
        pendingServerTrafficModeRef.current = nextMode;
        return;
      }
      pendingServerTrafficModeRef.current = null;
      setTrafficModeConfig((prev) => {
        if (
          prev.kioskTrafficMode === nextMode.kioskTrafficMode &&
          prev.modeCode === nextMode.modeCode &&
          prev.gateNumber === nextMode.gateNumber
        ) {
          return prev;
        }
        onLog(
          'INFO',
          `حالت تردد کیوسک از ${sourceLabel} به‌روزرسانی شد: ${getTrafficModeLabel(nextMode.kioskTrafficMode)}`
        );
        return nextMode;
      });
    };

    const pollServerTrafficMode = async (isInitial: boolean) => {
      if (!active || trafficPollInFlightRef.current) return;
      trafficPollInFlightRef.current = true;
      try {
        const tmRes = await fetchKioskTrafficMode(syncSnapshot);
        if (!active) return;
        if (tmRes.ok) {
          applyServerMode(tmRes.data, 'استعلام سرور');
        } else if (isInitial) {
          const resolved = resolveEffectiveTrafficMode({
            executionMode: syncSnapshot.executionMode,
            configuredMode: syncSnapshot.trafficMode,
            syncFromServer: syncSnapshot.syncTrafficModeFromServer,
            gateNumber: syncSnapshot.gateNumber,
            serverResult: tmRes,
          });
          applyServerMode(resolved, 'تنظیمات اولیه');
        }
      } finally {
        trafficPollInFlightRef.current = false;
      }
    };

    // 1) Subscribe to instant SignalR (/message) push stream via server bridge
    let eventSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      const hubUrl = buildSignalRHubUrl(syncSnapshot);
      const streamUrl = `/api/kiosk/signalr/stream?hubUrl=${encodeURIComponent(
        hubUrl
      )}&gateNumber=${encodeURIComponent(syncSnapshot.gateNumber || '1')}`;
      try {
        eventSource = new EventSource(streamUrl);
        eventSource.addEventListener('traffic_mode', (ev: MessageEvent) => {
          if (!active) return;
          try {
            const payload = JSON.parse(String(ev.data || '{}')) as {
              eventName?: string;
              data?: KioskTrafficModeConfig;
            };
            if (payload.data?.kioskTrafficMode) {
              applyServerMode(payload.data, `SignalR (${payload.eventName || 'Hub'})`);
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
        eventSource.addEventListener('status', (ev: MessageEvent) => {
          if (!active) return;
          try {
            const payload = JSON.parse(String(ev.data || '{}')) as {
              status?: SignalConnectionState;
            };
            if (
              payload.status === 'connected' ||
              payload.status === 'reconnecting' ||
              payload.status === 'disconnected'
            ) {
              onSignalStateChange?.(payload.status);
            }
          } catch {
            // Ignore malformed status event
          }
        });
      } catch {
        // Backup polling below guarantees sync even if EventSource fails
      }
    }

    // 2) Initial query + backup polling every 5s
    void pollServerTrafficMode(true);

    const pollId = window.setInterval(() => {
      void pollServerTrafficMode(false);
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(pollId);
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [
    config.executionMode,
    config.syncTrafficModeFromServer,
    config.kioskApiBase,
    config.signalServer,
    config.gateNumber,
    config.trafficMode,
    onLog,
    onSignalStateChange,
  ]);

  // Automatically detect & attach dual cameras:
  // 1) Tablet built-in front camera (face)
  // 2) Connected external USB webcam (National ID card)
  useEffect(() => {
    let cancelled = false;
    let recheckTimer: number | undefined;
    const stopStreamTracks = (stream: MediaStream | null) => {
      if (!stream) return;
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore track stop error
        }
      });
    };

    const syncCameras = async () => {
      if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
        if (!cancelled) {
          setWebcamReady(false);
          setMadrakReady(false);
          setCameraAccessNote('مرورگر از شناسایی خودکار دوربین پشتیبانی نمی‌کند');
        }
        return;
      }

      // Stop current streams briefly before re-opening so Windows/USB exclusive locks stay clean
      stopStreamTracks(streamRef.current);
      streamRef.current = null;
      stopStreamTracks(madrakStreamRef.current);
      madrakStreamRef.current = null;

      const opened = await openDualKioskCameras({
        faceCameraIndex: config.faceCameraIndex,
        madrakCameraIndex: config.madrakCameraIndex,
        swapDualCameras: config.swapDualCameras,
      });

      if (cancelled) {
        stopStreamTracks(opened.faceStream);
        stopStreamTracks(opened.madrakStream);
        return;
      }

      streamRef.current = opened.faceStream;
      madrakStreamRef.current = opened.madrakStream;
      setActiveFaceStream(opened.faceStream);
      setActiveMadrakStream(opened.madrakStream);

      const hasFace = Boolean(opened.faceStream);
      const hasMadrak = Boolean(opened.madrakStream);
      webcamReadyRef.current = hasFace;
      madrakReadyRef.current = hasMadrak;
      camerasProbedRef.current = true;
      setWebcamReady(hasFace);
      setMadrakReady(hasMadrak);
      setFaceCamLabel(opened.faceLabel);
      setMadrakCamLabel(opened.madrakLabel);
      setCameraAccessNote(
        !hasFace
          ? opened.permissionError || 'دوربین چهره تبلت یافت نشد — در انتظار اتصال دوربین...'
          : !hasMadrak && config.executionMode === 'live'
            ? 'دوربین چهره متصل است؛ وب‌کم USB کارت ملی هنوز شناسایی نشده است.'
            : ''
      );

      if (videoRef.current) {
        videoRef.current.srcObject = opened.faceStream;
        if (opened.faceStream) {
          void videoRef.current.play().catch(() => {});
        }
      }
      if (madrakVideoRef.current) {
        madrakVideoRef.current.srcObject = opened.madrakStream;
        if (opened.madrakStream) {
          void madrakVideoRef.current.play().catch(() => {});
        }
      }
      if (madrakPreviewVideoRef.current) {
        madrakPreviewVideoRef.current.srcObject = opened.madrakStream;
        if (opened.madrakStream) {
          void madrakPreviewVideoRef.current.play().catch(() => {});
        }
      }

      if (hasFace || hasMadrak) {
        onLog(
          'INFO',
          `شناسایی خودکار دوربین‌ها: چهره (${opened.faceLabel || 'متصل نیست'}) · کارت ملی (${opened.madrakLabel || 'متصل نیست'})`
        );
      }
    };

    void syncCameras();

    const handleDeviceChange = () => {
      if (recheckTimer) window.clearTimeout(recheckTimer);
      recheckTimer = window.setTimeout(() => {
        if (!cancelled) {
          void syncCameras();
        }
      }, 500);
    };

    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      cancelled = true;
      if (recheckTimer) window.clearTimeout(recheckTimer);
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      stopStreamTracks(streamRef.current);
      streamRef.current = null;
      stopStreamTracks(madrakStreamRef.current);
      madrakStreamRef.current = null;
    };
  }, [
    config.faceCameraIndex,
    config.madrakCameraIndex,
    config.swapDualCameras,
    config.executionMode,
    cameraRefreshNonce,
    onLog,
  ]);

  // Keep video elements bound across stage transitions / cycle restarts
  useEffect(() => {
    if (
      videoRef.current &&
      streamRef.current &&
      videoRef.current.srcObject !== streamRef.current
    ) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {});
    }
    if (
      madrakVideoRef.current &&
      madrakStreamRef.current &&
      madrakVideoRef.current.srcObject !== madrakStreamRef.current
    ) {
      madrakVideoRef.current.srcObject = madrakStreamRef.current;
      void madrakVideoRef.current.play().catch(() => {});
    }
    if (
      madrakPreviewVideoRef.current &&
      madrakStreamRef.current &&
      madrakPreviewVideoRef.current.srcObject !== madrakStreamRef.current
    ) {
      madrakPreviewVideoRef.current.srcObject = madrakStreamRef.current;
      void madrakPreviewVideoRef.current.play().catch(() => {});
    }
  }, [stage, webcamReady, madrakReady, cameraModalOpen]);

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
      reason: 'visitor_button' | 'consecutive_failures' | 'timeout' | 'relay_failure',
      failuresOverride?: number
    ) => {
      const failures = failuresOverride ?? consecutiveFailuresRef.current;
      const currentStage = stageRef.current;
      setGuardHelpModal({ reason });
      const voiceText =
        reason === 'relay_failure'
          ? STAGE_VOICE_PROMPTS.gate_relay_failed
          : STAGE_VOICE_PROMPTS.help_requested;
      setActiveVoiceCaption(voiceText);
      speakPersianCalm(voiceText, {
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
          : reason === 'relay_failure'
            ? 'هشدار خودکار عدم پاسخ رله گیت پس از تائید هویت'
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
    if (operatorMenuOpen || guardHelpModal !== null) return;

    const prompt =
      stage === 'gate_open' && gateRelayFailed
        ? STAGE_VOICE_PROMPTS.gate_relay_failed
        : stage === 'detecting_face' && activeTrafficMode === 'fast_1'
          ? STAGE_VOICE_PROMPTS.detecting_face_fast1
          : stage === 'verifying' && activeTrafficMode === 'fast_1'
            ? STAGE_VOICE_PROMPTS.verifying_fast1
            : STAGE_VOICE_PROMPTS[stage];
    const tone: 'prompt' | 'success' | 'alert' =
      stage === 'gate_open' && gateRelayFailed
        ? 'alert'
        : stage === 'gate_open' || stage === 'select_branch' || stage === 'fast_button_ready'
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
  }, [
    stage,
    activeTrafficMode,
    cycleId,
    voiceMuted,
    operatorMenuOpen,
    guardHelpModal,
    gateRelayFailed,
  ]);

  const clearActionResetTimer = useCallback(() => {
    if (actionResetTimerRef.current !== null) {
      window.clearTimeout(actionResetTimerRef.current);
      actionResetTimerRef.current = null;
    }
  }, []);

  const restartCycle = useCallback(() => {
    clearActionResetTimer();
    pipelineTokenRef.current += 1;
    bestFaceRef.current = null;
    lastFaceRectRef.current = null;
    sendingLockRef.current = false;
    madrakHasFrameRef.current = false;
    autoGuardTriggeredRef.current = false;
    setFastSubmitting(false);
    setCapturedCount(0);
    setFaceHint('no_face');
    setFaceHintText('لطفاً مقابل دوربین در مرکز کادر بایستید');
    setCardDetectedNotice(false);
    setVerifyData(null);
    setSelectedRecord(null);
    setSelectedVisualMeta(null);
    setCompanionCount(0);
    setSubmittingBranchId('');
    setRejectReason('');
    setGateRelayFailed(false);
    setGateRelayError('');
    setPrintWarning('');
    setStage(activeTrafficMode === 'fast_2' ? 'fast_button_ready' : 'detecting_face');
    setCycleId((c) => c + 1);
  }, [activeTrafficMode, clearActionResetTimer]);

  const scheduleModalSafeReset = useCallback(
    (delayMs: number, expectedToken: number) => {
      clearActionResetTimer();
      const pollReset = (waitMs: number) => {
        actionResetTimerRef.current = window.setTimeout(() => {
          actionResetTimerRef.current = null;
          if (!mountedRef.current || pipelineTokenRef.current !== expectedToken) return;
          if (operatorMenuRef.current) {
            pollReset(300);
            return;
          }
          restartCycle();
        }, waitMs);
      };
      pollReset(delayMs);
    },
    [clearActionResetTimer, restartCycle]
  );

  // Reset immediately when switching between Page 1 / Page 2 or changing TrafficMode
  useEffect(() => {
    setConsecutiveFailures(0);
    setGuardHelpModal(null);
    restartCycle();
  }, [variant, activeTrafficMode, restartCycle]);

  const captureSingleFaceFrame = useCallback(
    async (frameIndex: number): Promise<CapturedFaceCandidate | 'corrupted'> => {
      if (webcamReadyRef.current && videoRef.current && videoRef.current.videoWidth > 0) {
        const candidate = captureSharpFaceCandidate(
          videoRef.current,
          frameIndex,
          lastFaceRectRef.current,
          faceRotationRef.current
        );
        const probeCanvas = document.createElement('canvas');
        probeCanvas.width = 64;
        probeCanvas.height = 48;
        const pctx = probeCanvas.getContext('2d');
        if (pctx) {
          pctx.drawImage(videoRef.current, 0, 0, 64, 48);
          const metrics = computeCanvasMetrics(probeCanvas);
          if (isFrameCorrupted(metrics.meanBrightness, 10)) {
            return 'corrupted';
          }
        }
        return candidate;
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
    []
  );

  const actuateGate = useCallback(
    async (
      alreadyOpenedByVerify?: boolean,
      relayOverride?: { relayIp?: string; relayNum?: number }
    ): Promise<{ ok: boolean; error?: string; userMessage: string }> => {
      if (!config.openGateLocal && alreadyOpenedByVerify === true) {
        onLog('INFO', 'درب گیت توسط سرور مرکزی بازگشایی شد.');
        return {
          ok: true,
          userMessage: 'درب گیت باز شد · لطفاً عبور کنید',
        };
      }
      const gateUrl = buildOpenGateUrl(config);
      const res = await triggerOpenGate(config, relayOverride);
      const transition = decideOpenGateTransition({
        verifyApproved: true,
        gateOpenedByServer: false,
        relayAttemptedOk: res.ok,
        relayError: res.error,
      });

      onTrace({
        method: res.method,
        url: res.url || gateUrl,
        detail: `بازگشایی خودکار گیت (${variant})`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.ok ? 'HTTP 200 OK' : res.error,
      });
      onLog(
        transition.relayState === 'opened' ? 'INFO' : 'ERROR',
        transition.relayState === 'opened'
          ? `درب گیت باز شد (${res.url || gateUrl})`
          : `خطا در بازگشایی گیت: ${transition.userMessage}`
      );

      return {
        ok: transition.relayState === 'opened',
        error: transition.relayState === 'failed' ? transition.userMessage : undefined,
        userMessage: transition.userMessage,
      };
    },
    [config, variant, onLog, onTrace]
  );

  // Automatic Hands-Free State Machine with generous patient timings + strict try/finally lock hygiene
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

    const waitForSteadyLiveFace = async (): Promise<boolean> => {
      let steadyPassTicks = 0;
      while (!isStale()) {
        await waitWhileModalOpen();
        if (isStale()) return false;

        if (!webcamReadyRef.current || !videoRef.current || videoRef.current.videoWidth < 16) {
          await sleep(180);
          continue;
        }

        const check = await evaluateLiveFaceVideoFrame(
          videoRef.current,
          config.faceCenterThreshold,
          faceRotationRef.current
        );
        if (isStale()) return false;

        setFaceHint(check.hint);
        setFaceHintText(check.hintTextFa);
        lastFaceRectRef.current = check.faceRect;

        if (check.passed) {
          steadyPassTicks += 1;
          if (steadyPassTicks >= 2) {
            return true;
          }
        } else {
          steadyPassTicks = 0;
        }

        await sleep(150);
      }
      return false;
    };

    const waitAndCaptureCardFromWebcam = async (
      videoEl: HTMLVideoElement,
      startManualCount: number
    ): Promise<{ fullDataUrl: string; cropDataUrl: string; sharpness: number } | null> => {
      // Allow USB card webcam auto-exposure to settle after switching to National ID prompt
      await sleep(450);
      if (isStale()) return null;

      let baseline = sampleVideoRgba(videoEl);
      let retries = 0;
      while (!baseline && retries < 14 && !isStale()) {
        await sleep(150);
        baseline = sampleVideoRgba(videoEl);
        retries += 1;
      }

      let cardSteadyTicks = 0;
      while (!isStale()) {
        await waitWhileModalOpen();
        if (isStale()) return null;

        if (manualCardConfirmRef.current !== startManualCount) {
          break;
        }

        if (baseline) {
          const slot = evaluateLiveMadrakVideoFrame(videoEl, baseline);
          if (slot.detected) {
            cardSteadyTicks += 1;
            setCardDetectedNotice(true);
            if (cardSteadyTicks >= 2) break;
          } else {
            cardSteadyTicks = 0;
            setCardDetectedNotice(false);
          }
        }

        await sleep(240);
      }
      if (isStale()) return null;

      if (sendingLockRef.current || madrakHasFrameRef.current) return null;
      sendingLockRef.current = true;
      madrakHasFrameRef.current = true;
      setStage('verifying');

      return captureMadrakImagesFromVideo(videoEl, madrakRotationRef.current);
    };

    const runAutomaticPipeline = async () => {
      // Mode fast_2 (Touch "دریافت شماره" button): wait on fast_button_ready without camera/card scan
      if (activeTrafficMode === 'fast_2') {
        setStage('fast_button_ready');
        return;
      }

      try {
        // Step 1A: Wait for initial dual-camera auto-detection probe, then patiently hold detecting_face
        // until a real, centered, sharp, well-lit face photo is captured.
        setStage('detecting_face');
        setCapturedCount(0);

        let probeWaitMs = 0;
        while (!isStale() && !camerasProbedRef.current && probeWaitMs < 2500) {
          await sleep(80);
          probeWaitMs += 80;
        }
        if (isStale()) return;

        while (!isStale() && config.executionMode === 'live' && !webcamReadyRef.current) {
          setFaceHint('no_face');
          setFaceHintText('در انتظار اتصال یا مجوز دوربین چهره تبلت...');
          await sleep(400);
        }
        if (isStale()) return;

        let frames: CapturedFaceCandidate[] = [];
        let similarityScores: number[] = [];

        if (webcamReadyRef.current) {
          const readyToCapture = await waitForSteadyLiveFace();
          if (!readyToCapture || isStale()) return;

          // Step 1B: Collect 5 high-quality sharp face frames; if person leaves/moves, return to detecting_face
          setStage('capturing_face');
          let consecutiveMisses = 0;

          while (!isStale() && frames.length < 5) {
            await waitWhileModalOpen();
            if (isStale()) return;
            await sleep(190);
            if (isStale()) return;

            if (!webcamReadyRef.current || !videoRef.current || videoRef.current.videoWidth < 16) {
              continue;
            }

            const check = await evaluateLiveFaceVideoFrame(
              videoRef.current,
              config.faceCenterThreshold,
              faceRotationRef.current
            );
            if (isStale()) return;

            setFaceHint(check.hint);
            setFaceHintText(check.hintTextFa);
            lastFaceRectRef.current = check.faceRect;

            if (!check.passed) {
              consecutiveMisses += 1;
              if (consecutiveMisses >= 3) {
                frames = [];
                similarityScores = [];
                consecutiveMisses = 0;
                setCapturedCount(0);
                setStage('detecting_face');

                const reacquired = await waitForSteadyLiveFace();
                if (!reacquired || isStale()) return;
                setStage('capturing_face');
              }
              continue;
            }

            consecutiveMisses = 0;
            const candidate = captureSharpFaceCandidate(
              videoRef.current,
              frames.length + 1,
              check.faceRect,
              faceRotationRef.current
            );
            if (frames.length > 0) {
              similarityScores.push(
                evaluateFaceFrameSimilarity(
                  candidate.sharpness,
                  frames[frames.length - 1].sharpness
                )
              );
            }
            frames.push(candidate);
            setCapturedCount(frames.length);
          }
        } else {
          // Simulation fallback (headless preview with no physical camera connected)
          await sleep(1600);
          await waitWhileModalOpen();
          if (isStale()) return;

          setStage('capturing_face');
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
            if (frames.length > 0) {
              similarityScores.push(
                evaluateFaceFrameSimilarity(
                  candidate.sharpness,
                  frames[frames.length - 1].sharpness
                )
              );
            }
            frames.push(candidate);
            setCapturedCount(i);
          }
        }

        const avgSim =
          similarityScores.length > 0
            ? Math.round(
                (similarityScores.reduce((a, b) => a + b, 0) / similarityScores.length) * 100
              )
            : 100;

        const best = selectSharpestFrame(frames);
        if (!best || isStale()) return;
        bestFaceRef.current = best.best;
        onLog(
          'INFO',
          `چهره باکیفیت مراجع ثبت شد (فریم #${best.best.id} · وضوح: ${toPersianNumbers(best.best.sharpness)} · همگنی: ${toPersianNumbers(avgSim)}٪).`
        );

        // =====================================================================
        // FAST_1 MODE: Face capture ONLY -> skip ID card -> POST /api/Kiosk/TrafficEntry
        // =====================================================================
        if (activeTrafficMode === 'fast_1') {
          if (sendingLockRef.current) return;
          sendingLockRef.current = true;
          setStage('verifying');

          const entryPayload = buildTrafficEntryPayload({
            gateNumber: config.gateNumber,
            deviceId: `kiosk-${config.gateNumber}`,
            trafficMode: 'fast_1',
            faceImageBase64: best.best.cropDataUrl,
            faceFrameAddr: `/Data/kiosk/${config.gateNumber}/face.jpg`,
            livenessScore: 0.98,
          });
          const entryRes = await submitKioskTrafficEntry(config, entryPayload);
          if (isStale()) return;

          onTrace({
            method: 'POST',
            url: entryRes.url,
            detail: `تردد سریع ۱ (فقط عکس چهره · گیت ${config.gateNumber})`,
            status: entryRes.ok ? 'ok' : 'error',
            responsePreview: entryRes.rawBody || entryRes.error,
          });

          if (!entryRes.ok || !entryRes.data) {
            const msg = entryRes.error || 'خطا در ثبت تردد سریع';
            setRejectReason(msg);
            setStage('rejected');
            onLog('WARN', `خطا در تردد سریع ۱: ${msg}`);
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
            sendingLockRef.current = false;
            await sleep(4200);
            await waitWhileModalOpen();
            if (!cancelled && mountedRef.current) restartCycle();
            return;
          }

          sendingLockRef.current = false;
          setConsecutiveFailures(0);
          const entry = entryRes.data;
          const turnStr = String(entry.turnNumber || entry.entryId || 1001);
          setVerifyData({
            kind: 'approved',
            rawMessage: entry.message || 'تائید شد',
            displayMessage: 'درب باز شد، لطفاً عبور کنید و برگه نوبت را بردارید',
            ticketNumber: turnStr,
            entryId: entry.entryId,
            queueRecordId: `gq-${entry.entryId || entry.turnNumber}`,
            trafficMode: 'fast_1',
            trackingCode: entry.trackingCode,
            relayIp: entry.relayIp,
            relayNum: entry.relayNum,
            printedAt: entry.printedAt,
            gateOpened: Boolean(entry.gateOpened ?? entry.shouldOpenGate),
          });
          onLog(
            'INFO',
            `تردد سریع ۱ ثبت شد — نوبت ${turnStr} (${entry.trackingCode})${entry.relayIp ? ` · رله ${entry.relayIp}#${entry.relayNum ?? 1}` : ''}`
          );

          if (entry.shouldPrintTicket) {
            const now = new Date();
            const receiptForPrint: ReceiptRecord = {
              ticketNumber: turnStr,
              entryId: entry.entryId,
              queueRecordId: `gq-${entry.entryId || entry.turnNumber}`,
              trackingCode: entry.trackingCode,
              trafficMode: 'fast_1',
              jalaliDate: getPersianDateTime(now, true),
              timeStr: getTimeNow(now),
              branchName: branchTitle,
              gateNumber: config.gateNumber,
              printerName: config.printerName,
              madrakType: 'Cart',
            };
            const printRes = await safePrintAppointment(config, receiptForPrint);
            const printIso = decidePrintIsolation({
              printOk: printRes.printed,
              printError: printRes.error,
            });
            if (printIso.printerWarning) {
              setPrintWarning(printIso.printerWarning);
              onLog('WARN', `PrintAppointment Warning (Isolated): ${printIso.printerWarning}`);
            }
          }

          if (isStale()) return;

          if (entry.shouldOpenGate || entry.gateOpened) {
            const gateRes = await actuateGate(Boolean(entry.gateOpened), {
              relayIp: entry.relayIp,
              relayNum: entry.relayNum,
            });
            if (isStale()) return;
            if (!gateRes.ok) {
              setGateRelayFailed(true);
              setGateRelayError(gateRes.error || gateRes.userMessage);
              void triggerGuardHelp('relay_failure', 0);
            } else {
              setGateRelayFailed(false);
              setGateRelayError('');
            }
          }

          setStage('gate_open');
          await sleep(5500);
          await waitWhileModalOpen();
          if (!cancelled && mountedRef.current && myToken === pipelineTokenRef.current) {
            restartCycle();
          }
          return;
        }

        // =====================================================================
        // NORMAL MODE: Step 2 -> ONLY AFTER suitable face captured, show National ID prompt
        // =====================================================================
        setCardDetectedNotice(false);
        setStage('awaiting_card');
        await waitWhileModalOpen();
        if (isStale()) return;

        let docImages: { fullDataUrl: string; cropDataUrl: string; sharpness: number } | null =
          null;
        const startManualCount = manualCardConfirmRef.current;

        if (madrakReadyRef.current && madrakVideoRef.current) {
          docImages = await waitAndCaptureCardFromWebcam(
            madrakVideoRef.current,
            startManualCount
          );
          if (!docImages || isStale()) return;
        } else if (config.executionMode === 'live') {
          while (
            !isStale() &&
            !madrakReadyRef.current &&
            manualCardConfirmRef.current === startManualCount
          ) {
            await sleep(300);
          }
          if (isStale()) return;

          if (madrakReadyRef.current && madrakVideoRef.current) {
            docImages = await waitAndCaptureCardFromWebcam(
              madrakVideoRef.current,
              startManualCount
            );
            if (!docImages || isStale()) return;
          } else {
            if (sendingLockRef.current || madrakHasFrameRef.current) return;
            sendingLockRef.current = true;
            madrakHasFrameRef.current = true;
            setStage('verifying');
            docImages = await imageUrlToCroppedDataUrls(
              CARD_SAMPLE_URL,
              { rx: 0.23, ry: 0.4, rw: 0.16, rh: 0.34 },
              madrakRotationRef.current
            );
          }
        } else {
          // Simulation mode without USB card webcam
          await sleep(4200);
          await waitWhileModalOpen();
          if (isStale()) return;

          if (sendingLockRef.current || madrakHasFrameRef.current) return;
          sendingLockRef.current = true;
          madrakHasFrameRef.current = true;
          setStage('verifying');
          docImages = await imageUrlToCroppedDataUrls(
            CARD_SAMPLE_URL,
            { rx: 0.23, ry: 0.4, rw: 0.16, rh: 0.34 },
            madrakRotationRef.current
          );
        }
        if (isStale() || !docImages) return;

        const docEval = evaluateCapturedDocumentFeatures({
          sharpness: docImages.sharpness,
          meanBrightness: 145,
        });
        const lockCheck = validateBiometricPackageInputs({
          faceFullDataUrl: best.best.fullDataUrl,
          faceCropDataUrl: best.best.cropDataUrl,
          docCrops: [docImages.fullDataUrl, docImages.cropDataUrl],
        });
        if (!lockCheck.valid) {
          sendingLockRef.current = false;
          madrakHasFrameRef.current = false;
          onLog('WARN', lockCheck.error || 'تعداد فریم مدرک نامعتبر است؛ قفل آزاد شد.');
          setStage('awaiting_card');
          return;
        }
        onLog(
          'INFO',
          `تطبیق الگوی مدرک (${docEval.madrakType} · امتیاز ImageMatcher: ${toPersianNumbers(Math.round(docEval.layoutScore * 100))}٪)`
        );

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

          sendingLockRef.current = false;
          madrakHasFrameRef.current = false;
          await sleep(4500);
          await waitWhileModalOpen();
          if (!cancelled && mountedRef.current) restartCycle();
          return;
        }

        // Approved! Reset failure streak & upload locks
        sendingLockRef.current = false;
        madrakHasFrameRef.current = false;
        setConsecutiveFailures(0);
        setVerifyData({ ...response.parsed, trafficMode: 'normal' });
        onLog(
          'INFO',
          `احراز هویت خودکار تائید شد — نوبت ${response.parsed.ticketNumber}`
        );

        if (variant === 'express') {
          const now = new Date();
          const receiptForPrint: ReceiptRecord = {
            ticketNumber: response.parsed.ticketNumber || '1001',
            entryId: response.parsed.entryId,
            queueRecordId: response.parsed.queueRecordId,
            trafficMode: 'normal',
            jalaliDate: getPersianDateTime(now, true),
            timeStr: getTimeNow(now),
            branchName: branchTitle,
            gateNumber: config.gateNumber,
            printerName: config.printerName,
            madrakType: 'Cart',
          };

          // Isolated PrintAppointment: printer/spooler faults NEVER block OpenGate and NEVER claim network error
          const printRes = await safePrintAppointment(config, receiptForPrint);
          const printIso = decidePrintIsolation({
            printOk: printRes.printed,
            printError: printRes.error,
          });
          if (printIso.printerWarning) {
            setPrintWarning(printIso.printerWarning);
            onLog('WARN', `PrintAppointment Warning (Isolated): ${printIso.printerWarning}`);
          }

          if (isStale()) return;

          // Verify OpenGate result strictly so relay errors NEVER show a false green "Enter" screen
          const gateRes = await actuateGate(response.parsed.gateOpened);
          if (isStale()) return;
          if (!gateRes.ok) {
            setGateRelayFailed(true);
            setGateRelayError(gateRes.error || gateRes.userMessage);
            void triggerGuardHelp('relay_failure', 0);
          } else {
            setGateRelayFailed(false);
            setGateRelayError('');
          }

          setStage('gate_open');
          await sleep(6500);
          await waitWhileModalOpen();
          if (!cancelled && mountedRef.current && myToken === pipelineTokenRef.current) {
            restartCycle();
          }
          return;
        }

        // Page 2: Branch Selection Gate — Show full-screen touch-only destination branches
        if (!isStale()) {
          setStage('select_branch');
        }
      } catch (err) {
        if (!isStale()) {
          const msg = err instanceof Error ? err.message : 'خطای غیرمنتظره در کیوسک';
          onLog('ERROR', `Pipeline exception: ${msg}`);
          setRejectReason('خطای موقت در پردازش تصویر؛ لطفاً مجدداً تلاش کنید');
          setStage('rejected');
          await sleep(4000);
          if (!cancelled && mountedRef.current) restartCycle();
        }
      } finally {
        sendingLockRef.current = false;
        madrakHasFrameRef.current = false;
      }
    };

    void runAutomaticPipeline();

    return () => {
      cancelled = true;
    };
  }, [
    cycleId,
    variant,
    activeTrafficMode,
    branchTitle,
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
    if (stage !== 'select_branch' || operatorMenuOpen || guardHelpModal !== null) {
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

  // Mode fast_2: Single-tap "دریافت شماره" button -> POST /api/Kiosk/TrafficEntry -> Print -> Open Gate
  const handleFast2TicketClick = async () => {
    if (fastSubmitting) return;
    if (!markTouchAccepted()) return;

    const startToken = pipelineTokenRef.current;
    clearActionResetTimer();
    setFastSubmitting(true);
    setPrintWarning('');
    setGateRelayFailed(false);
    setGateRelayError('');

    try {
      const payload = buildTrafficEntryPayload({
        gateNumber: config.gateNumber,
        deviceId: `kiosk-${config.gateNumber}`,
        trafficMode: 'fast_2',
      });
      const res = await submitKioskTrafficEntry(config, payload);
      if (!mountedRef.current || pipelineTokenRef.current !== startToken) return;

      onTrace({
        method: 'POST',
        url: res.url,
        detail: `تردد سریع ۲ (دکمه دریافت شماره · گیت ${config.gateNumber})`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.rawBody || res.error,
      });

      if (!res.ok || !res.data) {
        const msg = res.error || 'خطا در صدور نوبت فوری';
        setRejectReason(msg);
        setStage('rejected');
        onLog('WARN', `خطا در تردد سریع ۲: ${msg}`);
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
        scheduleModalSafeReset(4000, startToken);
        return;
      }

      const entry = res.data;
      const turnStr = String(entry.turnNumber || entry.entryId || 1001);
      setConsecutiveFailures(0);
      setVerifyData({
        kind: 'approved',
        rawMessage: entry.message || 'نوبت صادر شد',
        displayMessage: 'درب باز شد، لطفاً عبور کنید و برگه نوبت را بردارید',
        ticketNumber: turnStr,
        entryId: entry.entryId,
        queueRecordId: `gq-${entry.entryId || entry.turnNumber}`,
        trafficMode: 'fast_2',
        trackingCode: entry.trackingCode,
        relayIp: entry.relayIp,
        relayNum: entry.relayNum,
        printedAt: entry.printedAt,
        gateOpened: Boolean(entry.gateOpened ?? entry.shouldOpenGate),
      });

      onLog(
        'INFO',
        `تردد سریع ۲ صادر شد — نوبت ${turnStr} (${entry.trackingCode})${entry.relayIp ? ` · رله ${entry.relayIp}#${entry.relayNum ?? 1}` : ''}`
      );

      if (entry.shouldPrintTicket) {
        const now = new Date();
        const receiptForPrint: ReceiptRecord = {
          ticketNumber: turnStr,
          entryId: entry.entryId,
          queueRecordId: `gq-${entry.entryId || entry.turnNumber}`,
          trackingCode: entry.trackingCode,
          trafficMode: 'fast_2',
          jalaliDate: getPersianDateTime(now, true),
          timeStr: getTimeNow(now),
          branchName: branchTitle,
          gateNumber: config.gateNumber,
          printerName: config.printerName,
          madrakType: 'Cart',
        };
        const printRes = await safePrintAppointment(config, receiptForPrint);
        if (!mountedRef.current || pipelineTokenRef.current !== startToken) return;
        const printIso = decidePrintIsolation({
          printOk: printRes.printed,
          printError: printRes.error,
        });
        if (printIso.printerWarning) {
          setPrintWarning(printIso.printerWarning);
          onLog('WARN', `PrintAppointment Warning (Isolated): ${printIso.printerWarning}`);
        }
      }

      if (entry.shouldOpenGate || entry.gateOpened) {
        const gateRes = await actuateGate(Boolean(entry.gateOpened), {
          relayIp: entry.relayIp,
          relayNum: entry.relayNum,
        });
        if (!mountedRef.current || pipelineTokenRef.current !== startToken) return;
        if (!gateRes.ok) {
          setGateRelayFailed(true);
          setGateRelayError(gateRes.error || gateRes.userMessage);
          void triggerGuardHelp('relay_failure', 0);
        }
      }

      setStage('gate_open');
      scheduleModalSafeReset(5500, startToken);
    } finally {
      if (mountedRef.current) {
        setFastSubmitting(false);
      }
    }
  };

  // Speak a specific branch tile aloud without selecting it (for low-literacy visitors)
  const handleSpeakBranch = (branch: KioskBranch, meta: BranchVisualMeta) => {
    if (!markTouchAccepted()) return;
    const text = `مرکز شماره ${toPersianNumbers(meta.number)}، رنگ ${meta.colorName}، ${branch.name}، ${branch.building}، ${branch.floor}`;
    setActiveVoiceCaption(text);
    speakPersianCalm(text, { muted: voiceMuted, tone: 'prompt', rate: 0.85 });
  };

  // Page 2 Touch Handler: Visitor taps a destination branch tile -> POST /api/Kiosk/PreRegister -> Isolated Print -> Verified Open Gate
  const handleTouchBranch = async (branch: KioskBranch, meta: BranchVisualMeta) => {
    if (submittingBranchId || !verifyData) return;
    if (!markTouchAccepted()) return;

    setSubmittingBranchId(branch.id);
    setSelectedVisualMeta(meta);
    setPrintWarning('');
    setGateRelayFailed(false);
    setGateRelayError('');

    try {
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

      let chosenRecord: KioskQueueRecord | undefined;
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
          chosenRecord = res.record;
          setSelectedRecord(res.record);
          onLog(
            'INFO',
            `مرکز مراجعه «${branch.name}» (مرکز ${toPersianNumbers(meta.number)} ${meta.colorName}) ثبت و با صف باجه همگام‌سازی شد.`
          );
        } else {
          chosenRecord = {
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
          };
          setSelectedRecord(chosenRecord);
        }
      }

      const now = new Date();
      const receiptForPrint: ReceiptRecord = {
        ticketNumber: verifyData.ticketNumber || String(turnNum),
        entryId: verifyData.entryId,
        queueRecordId: chosenRecord?.id || verifyData.queueRecordId,
        jalaliDate: getPersianDateTime(now, true),
        timeStr: getTimeNow(now),
        branchName: branchTitle,
        gateNumber: config.gateNumber,
        printerName: config.printerName,
        madrakType: 'Cart',
        departmentName: chosenRecord?.departmentName,
        departmentLocation: chosenRecord
          ? [
              chosenRecord.building,
              chosenRecord.floor,
              formatRoomLabel(chosenRecord.roomNumber),
            ]
              .filter(Boolean)
              .join(' · ')
          : undefined,
        hostName: chosenRecord?.hostName,
        companionsCount: chosenRecord?.companionsCount,
        branchVisualNumber: meta.number,
        branchColorName: meta.colorName,
        branchColorHex: meta.accentHex,
      };

      // Isolated PrintAppointment: printer/spooler failure NEVER aborts PreRegister or OpenGate
      const printRes = await safePrintAppointment(config, receiptForPrint);
      const printIso = decidePrintIsolation({
        printOk: printRes.printed,
        printError: printRes.error,
      });
      if (printIso.printerWarning) {
        setPrintWarning(printIso.printerWarning);
        onLog('WARN', `PrintAppointment Warning (Isolated): ${printIso.printerWarning}`);
      }

      const startToken = pipelineTokenRef.current;

      // Strictly verify OpenGate relay response before showing green entry screen
      const gateRes = await actuateGate(verifyData.gateOpened);
      if (!mountedRef.current || pipelineTokenRef.current !== startToken) return;
      if (!gateRes.ok) {
        setGateRelayFailed(true);
        setGateRelayError(gateRes.error || gateRes.userMessage);
        void triggerGuardHelp('relay_failure', 0);
      }

      setStage('gate_open');
      scheduleModalSafeReset(6500, startToken);
    } finally {
      sendingLockRef.current = false;
      madrakHasFrameRef.current = false;
      if (mountedRef.current) {
        setSubmittingBranchId('');
      }
    }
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
        trackingCode: verifyData.trackingCode,
        trafficMode: verifyData.trafficMode || activeTrafficMode,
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
              formatRoomLabel(selectedRecord.roomNumber),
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

  // Universal Traffic-Light Color Coding for Elderly / Low-Literacy Visitors:
  // Green = Correct / Pass, Amber = Wait / Prepare / Relay Attention, Red = Retry
  const trafficLight =
    stage === 'gate_open' && gateRelayFailed
      ? {
          tone: 'amber' as const,
          badgeClass: 'border-amber-400/70 bg-amber-500/20 text-amber-200',
          dotClass: 'bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.9)]',
          label: 'هشدار رله · هویت تائید شد اما درب باز نشد',
        }
      : stage === 'gate_open' ||
          stage === 'select_branch' ||
          stage === 'capturing_face' ||
          stage === 'fast_button_ready'
        ? {
            tone: 'green' as const,
            badgeClass: 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200',
            dotClass: 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.9)]',
            label:
              stage === 'gate_open'
                ? 'سبز · تائید شد، لطفاً عبور کنید'
                : stage === 'fast_button_ready'
                  ? 'سبز · آماده صدور فوری نوبت'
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
    stage === 'fast_button_ready' ||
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
      data-traffic-mode={activeTrafficMode}
      data-face-cam-ready={webcamReady ? 'true' : 'false'}
      data-madrak-cam-ready={madrakReady ? 'true' : 'false'}
      data-face-cam-label={faceCamLabel}
      data-madrak-cam-label={madrakCamLabel}
      data-face-rotation={String(normFaceDeg)}
      data-madrak-rotation={String(normalizedCardDeg)}
      data-face-hint={faceHint}
    >
      {/* Keep connected USB card webcam stream warmed cleanly across all stages for instant frame diffing */}
      <video
        ref={madrakVideoRef}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
        className="pointer-events-none fixed bottom-0 left-0 h-2 w-2 opacity-0"
      />
      {/* Top-Left Corner Controls: Operator Menu + Live Dual-Camera Rotation + Voice + Server Status + Fullscreen */}
      <div className="fixed top-4 left-4 z-40 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOperatorMenuOpen(true)}
          aria-label="تنظیم نوع تردد و محل مراجعه"
          title="انتخاب نوع تردد و محل مراجعه"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/40 bg-slate-900/50 text-slate-300 opacity-45 backdrop-blur-sm transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <LayoutGrid className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setCameraModalOpen(true)}
          aria-label="نمایش زنده و تنظیم چرخش دوربین فیس و مدارک"
          title="نمایش زنده دوربین چهره و مدارک و تنظیم چرخش"
          className="flex h-10 items-center gap-1.5 rounded-full border border-amber-400/50 bg-slate-900/80 px-3 text-xs font-extrabold text-amber-200 backdrop-blur-sm transition-colors hover:border-amber-300 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Camera className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <span className="hidden sm:inline">دوربین‌ها و چرخش</span>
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

        {onToggleFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'خروج از حالت تمام‌صفحه' : 'ورود به حالت تمام‌صفحه'}
            aria-pressed={isFullscreen}
            title={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه (Fullscreen)'}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/40 bg-slate-900/50 text-slate-300 opacity-35 backdrop-blur-sm transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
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
          FAST_2 STANDBY SCREEN: SINGLE GIANT "دریافت شماره" BUTTON
          ===================================================================== */}
      {stage === 'fast_button_ready' && (
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-[#060B18] px-6 py-8 text-center sm:px-10">
          <div className="flex flex-col items-center">
            <div className="flex items-center gap-3">
              <img
                src={EMBLEM_URL}
                alt="نشان دادبان"
                referrerPolicy="no-referrer"
                className="h-12 w-12 rounded-xl border border-amber-400/35 object-cover shadow-lg"
              />
              <div className="text-right">
                <div className="text-base font-extrabold text-white sm:text-lg">
                  {branchTitle}
                </div>
                <div className="text-xs font-medium text-slate-400 tabular-nums">
                  گیت شماره {toPersianNumbers(config.gateNumber)} · تردد سریع ۲
                </div>
              </div>
            </div>

            <div
              className={`mt-5 inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
            >
              <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
              <span>{trafficLight.label}</span>
            </div>
          </div>

          {/* Primary Center Touch Target */}
          <div className="flex w-full max-w-xl flex-col items-center gap-6">
            <div className="space-y-2">
              <h1 className="text-3xl font-black leading-tight text-white sm:text-5xl [text-wrap:balance]">
                برای ورود، دکمه زیر را لمس کنید
              </h1>
              <p className="text-base font-medium text-slate-300 sm:text-lg">
                برگه نوبت چاپ شده و درب گیت بلافاصله باز می‌شود
              </p>
            </div>

            <button
              type="button"
              disabled={fastSubmitting}
              onClick={handleFast2TicketClick}
              className="flex min-h-[144px] w-full max-w-md items-center justify-center gap-5 rounded-3xl border-2 border-emerald-300/80 bg-emerald-500 px-8 py-6 text-4xl font-black text-slate-950 shadow-[0_20px_60px_rgba(16,185,129,0.35)] transition-transform hover:bg-emerald-400 active:scale-[0.97] disabled:opacity-70 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 sm:text-5xl"
            >
              {fastSubmitting ? (
                <Loader2 className="h-12 w-12 shrink-0 animate-spin" aria-hidden="true" />
              ) : (
                <Ticket className="h-12 w-12 shrink-0" aria-hidden="true" />
              )}
              <span>{fastSubmitting ? 'در حال صدور نوبت...' : 'دریافت شماره'}</span>
            </button>
          </div>

          <div className="inline-flex items-center gap-2.5 rounded-full border border-slate-800 bg-slate-900/85 px-5 py-2 text-sm font-semibold text-emerald-200">
            <Volume2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span>{activeVoiceCaption}</span>
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 1: AUTOMATIC FACE DETECTION + DISTANCE ARROWS + VOICE CAPTION
          ===================================================================== */}
      {(stage === 'detecting_face' || stage === 'capturing_face') && (
        <div className="relative flex h-full w-full items-center justify-center">
          {/* Full-bleed optical camera feed with runtime faceCameraRotation applied */}
          {webcamReady ? (
            <div className="absolute inset-0 flex -scale-x-100 items-center justify-center overflow-hidden opacity-90">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={getCameraVideoRotationClasses(normFaceDeg, 'cover-fullscreen')}
              />
            </div>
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
              {activeTrafficMode === 'fast_1' && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/50 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-extrabold text-emerald-200 backdrop-blur-md">
                  <span>تردد سریع ۱ · فقط عکس چهره</span>
                </div>
              )}
            </div>

            <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-white drop-shadow-md sm:text-4xl">
              {stage === 'capturing_face'
                ? 'چهره شناسایی شد · لطفاً ثابت بمانید'
                : 'لطفاً مستقیم به دوربین نگاه کنید'}
            </h1>
            <p className="mt-1.5 text-base font-semibold text-amber-200/95">
              {stage === 'capturing_face'
                ? activeTrafficMode === 'fast_1'
                  ? 'در حال ثبت تصویر و صدور فوری نوبت...'
                  : 'در حال ثبت تصویر باکیفیت...'
                : webcamReady
                  ? faceHintText
                  : cameraAccessNote && config.executionMode === 'live'
                    ? cameraAccessNote
                    : activeTrafficMode === 'fast_1'
                      ? 'تردد سریع ۱ · نیاز به کارت ملی نیست'
                      : 'در صورت فاصله، کمی نزدیک‌تر بیایید'}
            </p>
          </div>

          {/* Center Biometric Face Alignment Frame + Dynamic Visual Guidance Arrows */}
          <div className="pointer-events-none relative z-10 flex items-center justify-center">
            <div className="relative -translate-y-10 flex items-center justify-center">
              {stage === 'detecting_face' && (
                <>
                  <ArrowUp
                    className={`absolute -top-9 h-8 w-8 transition-all ${
                      faceHint === 'move_up'
                        ? 'scale-125 animate-bounce text-amber-300 opacity-100'
                        : 'text-amber-400 opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                  <ArrowDown
                    className={`absolute -bottom-9 h-8 w-8 transition-all ${
                      faceHint === 'move_down'
                        ? 'scale-125 animate-bounce text-amber-300 opacity-100'
                        : 'text-amber-400 opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                  <ArrowLeft
                    className={`absolute -left-10 h-8 w-8 transition-all ${
                      faceHint === 'move_left'
                        ? 'scale-125 animate-pulse text-amber-300 opacity-100'
                        : 'text-amber-400 opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                  <ArrowRight
                    className={`absolute -right-10 h-8 w-8 transition-all ${
                      faceHint === 'move_right'
                        ? 'scale-125 animate-pulse text-amber-300 opacity-100'
                        : 'text-amber-400 opacity-30'
                    }`}
                    aria-hidden="true"
                  />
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
          STAGE 2: NATIONAL ID CARD SLOT ANIMATION + LIVE DOCUMENTS CAMERA VIEW
          ===================================================================== */}
      {stage === 'awaiting_card' && (
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-[#060B18] px-6 py-8 text-center sm:px-10">
          <div className="flex flex-col items-center">
            <div
              className={`inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
            >
              <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
              <span>{trafficLight.label}</span>
            </div>

            <h1 className="mt-4 max-w-3xl text-2xl font-extrabold leading-snug text-white sm:text-4xl [text-wrap:balance]">
              لطفاً کارت ملی خود را در محفظه زیر مانیتور قرار دهید
            </h1>
            <p className="mt-2 text-sm font-semibold text-amber-200/90 sm:text-base">
              {cardDetectedNotice
                ? 'کارت ملی در محفظه شناسایی شد · در حال ثبت تصویر...'
                : madrakReady
                  ? `وب‌کم کارت ملی آماده است${madrakCamLabel ? ` (${madrakCamLabel})` : ''}`
                  : config.executionMode === 'live'
                    ? 'در انتظار اتصال وب‌کم USB کارت ملی به دستگاه...'
                    : `تصویر چهره باکیفیت ثبت شد · در انتظار کارت ملی`}
            </p>
          </div>

          {/* Balanced Side-by-Side: Hand/Slot Visual Guide + Prominent Live Rotated Documents Camera View */}
          <div className="my-3 grid w-full max-w-5xl grid-cols-1 items-center gap-6 lg:grid-cols-2">
            <div className="flex items-center justify-center">
              <HandCardSlotAnimation />
            </div>

            <section
              aria-label="نمای زنده دوربین مدارک"
              data-awaiting-card-cam-preview="true"
              className={`flex flex-col overflow-hidden rounded-3xl border-2 bg-slate-950/90 p-3.5 shadow-2xl transition-colors ${
                cardDetectedNotice ? 'border-emerald-400/80' : 'border-amber-400/45'
              }`}
            >
              <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span className="text-xs font-extrabold text-white sm:text-sm">
                    نمای زنده دوربین مدارک (کارت ملی)
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const nextDeg = rotateCameraStep90(normalizedCardDeg, 90);
                    onUpdateConfig?.({ madrakCameraRotationCart: nextDeg });
                    onLog('INFO', `زاویه دوربین مدارک در زمان اجرا تنظیم شد: ${nextDeg}°`);
                  }}
                  aria-label="چرخش ۹۰ درجه دوربین مدارک"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-black text-amber-200 tabular-nums transition-colors hover:bg-amber-500/25"
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>چرخش ({toPersianNumbers(normalizedCardDeg)}°)</span>
                </button>
              </div>

              <div className="relative flex h-56 w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-black sm:h-64">
                {madrakReady ? (
                  <video
                    ref={madrakPreviewVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={getCameraVideoRotationClasses(normalizedCardDeg, 'contain-frame')}
                  />
                ) : config.executionMode === 'simulation' ? (
                  <img
                    src={CARD_SAMPLE_URL}
                    alt="نمای دوربین مدارک کیوسک"
                    referrerPolicy="no-referrer"
                    className={getCameraVideoRotationClasses(normalizedCardDeg, 'contain-frame')}
                  />
                ) : (
                  <div className="px-6 text-center text-sm font-semibold text-slate-400">
                    در انتظار اتصال وب‌کم USB مدارک...
                  </div>
                )}

                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <div
                    className={`h-36 w-56 rounded-xl border-2 border-dashed transition-colors ${
                      cardDetectedNotice ? 'border-emerald-400/80' : 'border-amber-400/50'
                    }`}
                  />
                </div>
              </div>
            </section>
          </div>

          {/* Voice Guidance Caption + Clean Manual Card Trigger */}
          <div className="flex flex-col items-center gap-2.5">
            <div className="inline-flex items-center gap-2.5 rounded-full border border-slate-800 bg-slate-900/85 px-5 py-2 text-sm font-semibold text-amber-200">
              <Volume2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <span>{activeVoiceCaption}</span>
            </div>

            {(madrakReady || config.executionMode === 'live') && (
              <button
                type="button"
                onClick={() => {
                  if (!markTouchAccepted()) return;
                  setManualCardConfirmCount((c) => c + 1);
                }}
                className="rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-2 text-xs font-bold text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200"
              >
                کارت ملی را در محفظه قرار دادم
              </button>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 3: BIOMETRIC MATCHING / FAST_1 TRAFFIC ENTRY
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
            {activeTrafficMode === 'fast_1'
              ? 'در حال ثبت عکس مراجع و صدور فوری نوبت'
              : 'در حال تطبیق تصویر چهره با کارت ملی'}
          </h1>
          <p className="mt-3 text-lg font-medium text-slate-300">
            {activeTrafficMode === 'fast_1'
              ? 'تردد سریع ۱ · برگه نوبت چاپ شده و درب باز می‌شود'
              : `لطفاً کمی صبر کنید · زاویه کارت به‌صورت خودکار اصلاح می‌شود (${toPersianNumbers(normalizedCardDeg)}°)`}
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
          <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 pb-4 pl-48">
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
                        {branch.building} · {branch.floor} · {formatRoomLabel(branch.roomRange)}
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
          STAGE 5: VERIFIED GATE RESULT (DISTINGUISHES OPENED VS RELAY_FAILED + PRINT ISOLATION)
          ===================================================================== */}
      {stage === 'gate_open' && (
        <div
          className={`flex h-full w-full items-center justify-center px-6 py-8 sm:px-12 ${
            gateRelayFailed ? 'bg-[#1A1104]' : 'bg-[#04120E]'
          }`}
        >
          <div className="flex w-full max-w-5xl flex-col items-center justify-center gap-10 lg:flex-row lg:gap-16">
            <div className="flex flex-col items-center text-center">
              <div
                className={`mb-5 inline-flex items-center gap-2 rounded-full border px-5 py-1.5 text-sm font-extrabold ${trafficLight.badgeClass}`}
              >
                <span className={`h-3 w-3 rounded-full ${trafficLight.dotClass}`} />
                <span>{trafficLight.label}</span>
              </div>

              {gateRelayFailed ? (
                <>
                  <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-amber-400/70 bg-amber-500/20 shadow-[0_0_70px_rgba(245,158,11,0.3)]">
                    <ShieldAlert className="h-12 w-12 text-amber-300" aria-hidden="true" />
                  </div>

                  <h1 className="mt-5 text-3xl font-black text-amber-300 sm:text-5xl">
                    هویت تائید شد — اما گیت باز نشد!
                  </h1>

                  <p className="mt-2.5 max-w-xl text-lg font-bold text-amber-100">
                    {gateRelayError || 'نوبت شما ثبت شد؛ همکار ما برای بازگشایی درب در راه است'}
                  </p>
                </>
              ) : (
                <>
                  <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-emerald-400/60 bg-emerald-500/20 shadow-[0_0_70px_rgba(16,185,129,0.3)]">
                    <DoorOpen className="h-12 w-12 text-emerald-400" aria-hidden="true" />
                  </div>

                  <h1 className="mt-5 text-3xl font-black text-emerald-300 sm:text-5xl">
                    درب باز شد · لطفاً عبور کنید
                  </h1>

                  <p className="mt-2.5 text-lg font-bold text-emerald-100">
                    {printWarning
                      ? 'شماره نوبت روی صفحه ثبت شد — لطفاً عبور کنید'
                      : 'برگه نوبت چاپ‌شده را از دستگاه بردارید'}
                  </p>
                </>
              )}

              {verifyData?.ticketNumber && (
                <div className="mt-4 flex flex-col items-center gap-1">
                  <div className="text-4xl font-black tracking-wide text-white tabular-nums sm:text-5xl">
                    نوبت شما : {toPersianNumbers(verifyData.ticketNumber)}
                  </div>
                  {(verifyData.trackingCode || (verifyData.trafficMode && verifyData.trafficMode !== 'normal')) && (
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs font-semibold text-emerald-200/90">
                      {verifyData.trafficMode && (
                        <span>{getTrafficModeLabel(verifyData.trafficMode)}</span>
                      )}
                      {verifyData.trackingCode && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono" dir="ltr">
                            {verifyData.trackingCode}
                          </span>
                        </>
                      )}
                    </div>
                  )}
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
                      formatRoomLabel(selectedRecord.roomNumber),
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
                {printWarning ? (
                  <div
                    role="status"
                    className="mb-3 flex max-w-[270px] items-center gap-2 rounded-xl border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-right text-xs font-bold text-amber-200"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>{printWarning}</span>
                  </div>
                ) : (
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-300/90">
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>قبض نوبت چاپ‌شده ({config.printerName})</span>
                  </div>
                )}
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
              {guardHelpModal.reason === 'relay_failure'
                ? 'هویت تائید شد · راهنما در حال بازگشایی گیت است'
                : 'راهنما و نگهبان در حال آمدن است'}
            </h2>
            <p className="mt-3 text-xl font-bold text-amber-200">
              {guardHelpModal.reason === 'relay_failure'
                ? 'نوبت شما ثبت شد، اما درب گیت به‌صورت خودکار باز نشد — لطفاً همین جا منتظر بمانید'
                : 'لطفاً همین جا منتظر بمانید تا همکار ما شما را راهنمایی کند'}
            </p>
            <p className="mt-2 text-sm text-slate-400">
              {guardHelpModal.reason === 'relay_failure'
                ? 'عدم پاسخ رله گیت بلافاصله به باجه نگهبانی اعلام شد تا درب بازگشایی شود.'
                : guardHelpModal.reason === 'consecutive_failures'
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
          OPERATIONAL MODE SWITCHER MODAL (TRAFFIC MODE & VISIT DESTINATION)
          ===================================================================== */}
      {operatorMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="انتخاب نوع تردد و محل مراجعه"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-6 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0F172A] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5 text-base font-bold text-slate-100">
                <Settings2 className="h-5 w-5 text-amber-400" aria-hidden="true" />
                <span>انتخاب نوع تردد و محل مراجعه</span>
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
              {/* 3-State Traffic Mode Switcher (Normal / Fast_1 / Fast_2) */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-200">
                    نوع تردد کیوسک (TrafficMode)
                  </span>
                  <span className="font-mono text-[11px] text-amber-400" dir="ltr">
                    {activeTrafficMode}
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'normal', title: 'معمولی', desc: 'چهره + کارت' },
                      { id: 'fast_1', title: 'سریع ۱', desc: 'فقط عکس چهره' },
                      { id: 'fast_2', title: 'سریع ۲', desc: 'دکمه شماره' },
                    ] as const
                  ).map((modeOpt) => {
                    const selected = activeTrafficMode === modeOpt.id;
                    return (
                      <button
                        key={modeOpt.id}
                        type="button"
                        onClick={() => {
                          setTrafficModeConfig(
                            getTrafficModeDefaults(modeOpt.id, config.gateNumber)
                          );
                          onUpdateConfig?.({
                            trafficMode: modeOpt.id,
                            syncTrafficModeFromServer: false,
                          });
                          onLog(
                            'INFO',
                            `حالت تردد کیوسک تغییر یافت: ${getTrafficModeLabel(modeOpt.id)}`
                          );
                          setOperatorMenuOpen(false);
                        }}
                        className={`rounded-lg border px-2.5 py-2 text-center transition-colors ${
                          selected
                            ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                            : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-bold">{modeOpt.title}</div>
                        <div className="mt-0.5 text-[10px] text-slate-400">{modeOpt.desc}</div>
                      </button>
                    );
                  })}
                </div>
                <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={config.syncTrafficModeFromServer !== false}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      onUpdateConfig?.({ syncTrafficModeFromServer: checked });
                      if (checked && config.executionMode === 'live') {
                        void fetchKioskTrafficMode(config).then((r) => {
                          if (r.ok) setTrafficModeConfig(r.data);
                        });
                      }
                    }}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  <span>همگام‌سازی آنی با سرور (SignalR /message + استعلام پشتیبان)</span>
                </label>
              </div>

              <button
                type="button"
                onClick={() => {
                  setOperatorMenuOpen(false);
                  onNavigate('kiosk_express');
                }}
                className={`flex w-full items-center justify-between rounded-xl border px-4 py-3.5 text-right transition-colors ${
                  variant === 'express'
                    ? 'border-amber-400/70 bg-amber-500/12 text-amber-300'
                    : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">
                    ورود سریع — بدون انتخاب محل مراجعه
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    مطابق نوع تردد فعال: معمولی / سریع ۱ / سریع ۲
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
                className={`flex w-full items-center justify-between rounded-xl border px-4 py-3.5 text-right transition-colors ${
                  variant === 'branch'
                    ? 'border-amber-400/70 bg-amber-500/12 text-amber-300'
                    : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="text-sm font-bold">
                    ورود با انتخاب محل مراجعه (شعبه / واحد)
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    احراز هویت ← انتخاب لمسی شعبه/مرکز ← صدور فیش و بازگشایی درب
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
                  setCameraModalOpen(true);
                }}
                className="flex w-full items-center justify-between rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-right text-amber-200 transition-colors hover:border-amber-400 hover:bg-amber-500/20"
              >
                <div className="flex items-center gap-2.5">
                  <Camera className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <span className="text-sm font-bold">
                    نمایش زنده و تنظیم چرخش دوربین فیس و مدارک
                  </span>
                </div>
                <span className="text-xs font-bold tabular-nums">
                  {toPersianNumbers(normFaceDeg)}° / {toPersianNumbers(normalizedCardDeg)}°
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          LIVE DUAL-CAMERA CALIBRATION & ROTATION OVERLAY (FACE + DOCUMENTS)
          ===================================================================== */}
      <CameraCalibrationModal
        open={cameraModalOpen}
        executionMode={config.executionMode}
        faceStream={activeFaceStream}
        madrakStream={activeMadrakStream}
        faceLabel={faceCamLabel}
        madrakLabel={madrakCamLabel}
        faceRotation={normFaceDeg}
        madrakRotation={normalizedCardDeg}
        camerasSwapped={Boolean(config.swapDualCameras)}
        onChangeFaceRotation={(deg) => {
          onUpdateConfig?.({ faceCameraRotation: deg });
          onLog('INFO', `زاویه دوربین چهره (فیس) تغییر یافت: ${deg}°`);
        }}
        onChangeMadrakRotation={(deg) => {
          onUpdateConfig?.({ madrakCameraRotationCart: deg });
          onLog('INFO', `زاویه دوربین مدارک تغییر یافت: ${deg}°`);
        }}
        onSwapCameras={() => {
          const next = !config.swapDualCameras;
          onUpdateConfig?.({ swapDualCameras: next });
          onLog('INFO', `ترتیب دوربین چهره و مدارک جابجا شد (${next ? 'معکوس' : 'استاندارد'}).`);
        }}
        onRefreshCameras={() => setCameraRefreshNonce((n) => n + 1)}
        onClose={() => setCameraModalOpen(false)}
      />
    </div>
  );
}
