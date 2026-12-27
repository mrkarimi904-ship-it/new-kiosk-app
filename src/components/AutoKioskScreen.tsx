import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Printer,
  Scale,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Users,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { CARD_SAMPLE_URL, EMBLEM_URL, VISITOR_SAMPLE_URL } from '../core/assets';
import {
  buildClientHealthStatusString,
  buildHelpRequestAnnouncementText,
  buildPreRegisterPayload,
  buildSignalRHubUrl,
  buildTouchCompanions,
  buildTrafficEntryPayload,
  buildUploadUrl,
  decidePrintIsolation,
  formatRoomLabel,
  getBranchVisualMeta,
  getCameraVideoRotationClasses,
  getPersianDateTime,
  getTimeNow,
  getTrafficModeDefaults,
  getTrafficModeLabel,
  hasStreamLiveVideoTrack,
  isFrameCorrupted,
  isTouchDebounced,
  isWithinQuietHours,
  normalizeCameraRotationDeg,
  resolveCameraFailoverMode,
  resolveEffectiveTrafficMode,
  selectSharpestFrame,
  shouldAutoTriggerGuardAlert,
  shouldDisableEndpointAfterStatus,
  shouldPerformNightlyRefresh,
  toPersianNumbers,
  validateBiometricPackageInputs,
  type CameraFailoverReason,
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
  KioskHelpRequestReason,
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
  pingBackendDevice,
  postKioskHealth,
  safePrintAppointment,
  sendBiometricPackage,
  sendGuardHelpAlert,
  submitKioskTrafficEntry,
  submitPreRegister,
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
  clearOfflineEventById,
  markOfflineEventAttemptFailed,
  queueOfflineEvent,
  readOfflineRetryQueue,
} from '../utils/offlineQueue';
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
  const initialMode: KioskTrafficMode = config.trafficMode || 'normal_no_match';
  const [trafficModeConfig, setTrafficModeConfig] = useState<KioskTrafficModeConfig>(() =>
    getTrafficModeDefaults(initialMode, config.gateNumber)
  );
  const configuredTrafficMode = trafficModeConfig.kioskTrafficMode;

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
    reason: KioskHelpRequestReason;
    requestState: 'sending' | 'sent' | 'error';
    announcementText: string;
    serverMessage?: string;
    endpointUrl?: string;
  } | null>(null);
  const [gateRelayFailed, setGateRelayFailed] = useState<boolean>(false);
  const [gateRelayError, setGateRelayError] = useState<string>('');
  const [printWarning, setPrintWarning] = useState<string>('');
  const [interactionNonce, setInteractionNonce] = useState<number>(0);
  const normFaceDeg = normalizeCameraRotationDeg(config.faceCameraRotation);
  const normalizedCardDeg = normalizeCameraRotationDeg(config.madrakCameraRotationCart);
  const faceMirrorEnabled = config.faceCameraMirror !== false;
  const madrakMirrorEnabled = Boolean(config.madrakCameraMirror);

  // Discreet mode selector modal & Live dual-camera calibration modal
  const [operatorMenuOpen, setOperatorMenuOpen] = useState<boolean>(false);
  const [cameraModalOpen, setCameraModalOpen] = useState<boolean>(false);

  // Auto-detected dual live WebRTC cameras:
  // 1) Tablet front/integrated camera for visitor face capture
  // 2) Connected external USB webcam for National ID card scanning
  const [webcamReady, setWebcamReady] = useState<boolean>(false);
  const [madrakReady, setMadrakReady] = useState<boolean>(false);
  const [camerasProbed, setCamerasProbed] = useState<boolean>(false);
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

  const rawCameraFailover = useMemo(
    () =>
      resolveCameraFailoverMode({
        configuredMode: configuredTrafficMode,
        hasFaceCamera: webcamReady,
        hasMadrakCamera: madrakReady,
        camerasProbed,
        isLiveMode: config.executionMode === 'live',
      }),
    [configuredTrafficMode, webcamReady, madrakReady, camerasProbed, config.executionMode]
  );
  // Freeze failover mode transitions while a submission is in-flight or displaying a ticket
  // so transient USB camera flickers can never abort an approved response or wipe the receipt screen.
  const lockedCameraFailoverRef = useRef(rawCameraFailover);
  const isEntryBusyForModeSwitch =
    stage === 'verifying' || stage === 'gate_open' || fastSubmitting;
  if (!isEntryBusyForModeSwitch) {
    lockedCameraFailoverRef.current = rawCameraFailover;
  }
  const cameraFailover = isEntryBusyForModeSwitch
    ? lockedCameraFailoverRef.current
    : rawCameraFailover;
  const activeTrafficMode = cameraFailover.effectiveMode;
  const singleCameraMode = cameraFailover.singleCameraMode;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const madrakVideoRef = useRef<HTMLVideoElement | null>(null);
  const madrakPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const madrakStreamRef = useRef<MediaStream | null>(null);
  const webcamReadyRef = useRef<boolean>(false);
  const madrakReadyRef = useRef<boolean>(false);
  const lastDeviceSignatureRef = useRef<string>('');
  const lastFailoverReasonRef = useRef<CameraFailoverReason>('probe_pending');
  const healthEndpointSupportedRef = useRef<boolean>(true);
  const startedAtMsRef = useRef<number>(Date.now());
  const [isQuietHours, setIsQuietHours] = useState<boolean>(() =>
    isWithinQuietHours(
      new Date(),
      config.quietHoursEnabled,
      config.quietHoursStart,
      config.quietHoursEnd
    )
  );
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
  const configRef = useRef<GateConfig>(config);
  const branchTitleRef = useRef<string>(branchTitle);
  const fastSubmittingRef = useRef<boolean>(false);
  const entryHttpInFlightRef = useRef<boolean>(false);
  const lastEntryApprovedAtRef = useRef<number>(0);
  const ENTRY_RETRIGGER_COOLDOWN_MS = 6500;

  useEffect(() => {
    configRef.current = config;
  }, [config]);

  useEffect(() => {
    branchTitleRef.current = branchTitle;
  }, [branchTitle]);

  useEffect(() => {
    stageRef.current = stage;
    if (
      pendingServerTrafficModeRef.current &&
      stage !== 'verifying' &&
      stage !== 'gate_open' &&
      !fastSubmitting &&
      !fastSubmittingRef.current &&
      !entryHttpInFlightRef.current &&
      !sendingLockRef.current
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
  }, [stage, fastSubmitting]);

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
      setTrafficModeConfig(getTrafficModeDefaults(config.trafficMode || 'normal_no_match', config.gateNumber));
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
      if (
        stageRef.current === 'verifying' ||
        stageRef.current === 'gate_open' ||
        fastSubmittingRef.current ||
        entryHttpInFlightRef.current ||
        sendingLockRef.current
      ) {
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
    let recoveryTimer: number | undefined;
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

    const getDeviceSignature = async (): Promise<string> => {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        return list
          .filter((d) => d.kind === 'videoinput')
          .map((d) => `${d.deviceId}:${d.groupId}`)
          .sort()
          .join('|');
      } catch {
        return '';
      }
    };

    const attachTrackEndedWatcher = (
      stream: MediaStream | null,
      role: 'face' | 'madrak'
    ) => {
      if (!stream) return;
      stream.getVideoTracks().forEach((track) => {
        const handleEnded = () => {
          if (cancelled) return;
          if (role === 'face') {
            if (streamRef.current !== stream) return;
            webcamReadyRef.current = false;
            setWebcamReady(false);
            setActiveFaceStream(null);
            onLog('WARN', 'ارتباط دوربین چهره قطع شد — فعال‌سازی حالت جایگزین');
          } else {
            if (madrakStreamRef.current !== stream) return;
            madrakReadyRef.current = false;
            setMadrakReady(false);
            setActiveMadrakStream(null);
            onLog('WARN', 'ارتباط دوربین کارت ملی قطع شد — فعال‌سازی حالت جایگزین');
          }
          if (recheckTimer) window.clearTimeout(recheckTimer);
          recheckTimer = window.setTimeout(() => {
            if (!cancelled) void syncCameras();
          }, 1200);
        };
        try {
          track.addEventListener('ended', handleEnded, { once: true });
        } catch {
          // ignore on legacy implementations
        }
      });
    };

    const syncCameras = async () => {
      if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
        if (!cancelled) {
          webcamReadyRef.current = false;
          madrakReadyRef.current = false;
          camerasProbedRef.current = true;
          setWebcamReady(false);
          setMadrakReady(false);
          setCamerasProbed(true);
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
        faceCameraDeviceId: config.faceCameraDeviceId,
        madrakCameraDeviceId: config.madrakCameraDeviceId,
        faceCameraLabel: config.faceCameraLabel,
        madrakCameraLabel: config.madrakCameraLabel,
      });

      if (cancelled) {
        stopStreamTracks(opened.faceStream);
        stopStreamTracks(opened.madrakStream);
        return;
      }

      const hasFace = hasStreamLiveVideoTrack(opened.faceStream);
      const hasMadrak = hasStreamLiveVideoTrack(opened.madrakStream);

      streamRef.current = hasFace ? opened.faceStream : null;
      madrakStreamRef.current = hasMadrak ? opened.madrakStream : null;
      setActiveFaceStream(hasFace ? opened.faceStream : null);
      setActiveMadrakStream(hasMadrak ? opened.madrakStream : null);

      attachTrackEndedWatcher(streamRef.current, 'face');
      attachTrackEndedWatcher(madrakStreamRef.current, 'madrak');

      lastDeviceSignatureRef.current = await getDeviceSignature();

      webcamReadyRef.current = hasFace;
      madrakReadyRef.current = hasMadrak;
      camerasProbedRef.current = true;
      setWebcamReady(hasFace);
      setMadrakReady(hasMadrak);
      setCamerasProbed(true);
      setFaceCamLabel(hasFace ? opened.faceLabel : '');
      setMadrakCamLabel(hasMadrak ? opened.madrakLabel : '');
      setCameraAccessNote(
        !hasFace && !hasMadrak
          ? opened.permissionError || 'هر دو دوربین قطع است — حالت تردد سریع نوع ۲ فعال شد'
          : !hasFace
            ? opened.permissionError || 'دوربین چهره یافت نشد — ادامه کار با دوربین کارت ملی'
            : !hasMadrak && config.executionMode === 'live'
              ? 'دوربین چهره متصل است؛ وب‌کم کارت ملی شناسایی نشد — ادامه کار با دوربین چهره'
              : ''
      );

      if (videoRef.current) {
        videoRef.current.srcObject = streamRef.current;
        if (streamRef.current) {
          void videoRef.current.play().catch(() => {});
        }
      }
      if (madrakVideoRef.current) {
        madrakVideoRef.current.srcObject = madrakStreamRef.current;
        if (madrakStreamRef.current) {
          void madrakVideoRef.current.play().catch(() => {});
        }
      }
      if (madrakPreviewVideoRef.current) {
        madrakPreviewVideoRef.current.srcObject = madrakStreamRef.current;
        if (madrakStreamRef.current) {
          void madrakPreviewVideoRef.current.play().catch(() => {});
        }
      }

      if (hasFace || hasMadrak) {
        onLog(
          'INFO',
          `شناسایی خودکار دوربین‌ها: چهره (${hasFace ? opened.faceLabel : 'قطع'}) · کارت ملی (${hasMadrak ? opened.madrakLabel : 'قطع'})`
        );
      } else if (config.executionMode === 'live') {
        onLog('WARN', 'هیچ دوربینی متصل نیست — در انتظار اتصال مجدد یا استفاده از تردد سریع نوع ۲');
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

    // Lightweight recovery poll for older Windows USB drivers that skip `devicechange`.
    // Only re-opens streams when at least one camera is missing AND hardware device list changed,
    // so a healthy working camera never flickers.
    if (config.executionMode === 'live') {
      recoveryTimer = window.setInterval(() => {
        if (cancelled) return;
        const missingCamera = !webcamReadyRef.current || !madrakReadyRef.current;
        if (!missingCamera) return;
        if (entryHttpInFlightRef.current || operatorMenuRef.current) return;
        void getDeviceSignature().then((sig) => {
          if (cancelled || !sig || sig === lastDeviceSignatureRef.current) return;
          lastDeviceSignatureRef.current = sig;
          onLog('INFO', 'تغییر سخت‌افزار دوربین شناسایی شد — تلاش برای اتصال مجدد...');
          void syncCameras();
        });
      }, 8000);
    }

    return () => {
      cancelled = true;
      if (recheckTimer) window.clearTimeout(recheckTimer);
      if (recoveryTimer) window.clearInterval(recoveryTimer);
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      stopStreamTracks(streamRef.current);
      streamRef.current = null;
      stopStreamTracks(madrakStreamRef.current);
      madrakStreamRef.current = null;
    };
  }, [
    config.faceCameraIndex,
    config.madrakCameraIndex,
    config.faceCameraDeviceId,
    config.madrakCameraDeviceId,
    config.faceCameraLabel,
    config.madrakCameraLabel,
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

  // Trigger Guard / Assistant Alert + Server Speaker Announcement (POST /api/Kiosk/HelpRequest)
  // Uses refs for stage/consecutiveFailures/voiceMuted so its identity remains stable across pipeline stages.
  const triggerGuardHelp = useCallback(
    async (
      reason: KioskHelpRequestReason,
      failuresOverride?: number
    ) => {
      const failures = failuresOverride ?? consecutiveFailuresRef.current;
      const currentStage = stageRef.current;
      const expectedAnnouncement = buildHelpRequestAnnouncementText(config.gateNumber);
      setGuardHelpModal({
        reason,
        requestState: 'sending',
        announcementText: expectedAnnouncement,
      });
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

      setGuardHelpModal((prev) =>
        prev
          ? {
              ...prev,
              requestState: res.ok ? 'sent' : 'error',
              announcementText: res.announcementText || expectedAnnouncement,
              serverMessage: res.message || res.error,
              endpointUrl: res.url,
            }
          : null
      );

      const reasonLabel =
        reason === 'visitor_button'
          ? 'فشار دکمه نیاز به کمک توسط مراجع'
          : reason === 'relay_failure'
            ? 'هشدار خودکار عدم پاسخ رله گیت پس از تائید هویت'
            : reason === 'consecutive_failures'
              ? `هشدار خودکار پس از ${failures} بار خطای پیاپی احراز هویت`
              : 'هشدار خودکار تاخیر طولانی مراجع در کیوسک';

      onTrace({
        method: 'POST',
        url: res.url,
        detail: reasonLabel,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.ok ? res.announcementText : res.error || `HTTP ${res.status ?? 0}`,
      });
      if (res.ok) {
        onLog('WARN', `${reasonLabel} — پیام بلندگوی سرور ارسال شد: «${res.announcementText}»`);
      } else {
        // Queue transient network/5xx help requests (2-min TTL) so they deliver when LAN recovers.
        // Skip queueing 404/405 so older servers without /api/Kiosk/HelpRequest never retry-loop.
        if (config.executionMode === 'live' && !shouldDisableEndpointAfterStatus(res.status)) {
          queueOfflineEvent('help_request', `help-${Date.now()}`, {
            reason,
            stage: currentStage,
            consecutiveFailures: failures,
          });
        }
        onLog('ERROR', `${reasonLabel} — خطا در فراخوانی اندپوینت کمک سرور (${res.error || 'خطای شبکه'})`);
      }
    },
    [config, onLog, onTrace]
  );

  // Periodic health heartbeat (60s, live mode only) with quiet /Device/Ping fallback for old servers,
  // plus automatic flush of queued non-gate-opening events (help_request, latest health_report).
  useEffect(() => {
    if (config.executionMode !== 'live') return;

    const sendHeartbeat = async () => {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      const perfMem = (
        performance as Performance & {
          memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
        }
      ).memory;
      const memPct =
        perfMem && perfMem.jsHeapSizeLimit > 0
          ? Math.round((perfMem.usedJSHeapSize / perfMem.jsHeapSizeLimit) * 100)
          : 0;
      const statusText = buildClientHealthStatusString({
        hasFaceCamera: webcamReadyRef.current,
        hasMadrakCamera: madrakReadyRef.current,
        failoverReason: cameraFailover.reason,
        effectiveMode: activeTrafficMode,
        printerWarning: printWarning,
        online,
      });

      const report = {
        DeviceId: `kiosk-${config.gateNumber}`,
        Timestamp: new Date().toISOString(),
        CpuUsage: 0,
        MemoryUsage: memPct,
        DiskTotalMB: 0,
        DiskFreeMB: 0,
        DiskUsagePercent: 0,
        UptimeSeconds: Math.round((Date.now() - startedAtMsRef.current) / 1000),
        Status: statusText,
      };

      if (!online) {
        queueOfflineEvent('health_report', 'latest-health', report as unknown as Record<string, unknown>);
        return;
      }

      if (healthEndpointSupportedRef.current) {
        const res = await postKioskHealth(config, report);
        if (res.ok) {
          clearOfflineEventById('latest-health');
          return;
        }
        if (shouldDisableEndpointAfterStatus(res.status)) {
          healthEndpointSupportedRef.current = false;
          onLog(
            'INFO',
            'نسخه قدیمی سرور شناسایی شد — پایش سلامت به صورت خودکار روی /Device/Ping قرار گرفت'
          );
        } else {
          queueOfflineEvent('health_report', 'latest-health', report as unknown as Record<string, unknown>);
          return;
        }
      }

      // Old-server compatible lightweight ping fallback
      await pingBackendDevice(config);
    };

    const flushOfflineQueue = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const queued = readOfflineRetryQueue();
      if (!queued.length) return;

      for (const item of queued) {
        if (item.kind === 'help_request') {
          const res = await sendGuardHelpAlert(config, {
            reason: (item.payload.reason as KioskHelpRequestReason) || 'visitor_button',
            stage: String(item.payload.stage || 'detecting_face'),
            consecutiveFailures: Number(item.payload.consecutiveFailures || 0),
          });
          if (res.ok || shouldDisableEndpointAfterStatus(res.status)) {
            clearOfflineEventById(item.id);
          } else {
            markOfflineEventAttemptFailed(item.id);
          }
        } else if (item.kind === 'health_report' && healthEndpointSupportedRef.current) {
          const res = await postKioskHealth(
            config,
            item.payload as unknown as Parameters<typeof postKioskHealth>[1]
          );
          if (res.ok || shouldDisableEndpointAfterStatus(res.status)) {
            if (shouldDisableEndpointAfterStatus(res.status)) {
              healthEndpointSupportedRef.current = false;
            }
            clearOfflineEventById(item.id);
          } else {
            markOfflineEventAttemptFailed(item.id);
          }
        }
      }
    };

    const initialTimer = window.setTimeout(() => {
      void sendHeartbeat();
      void flushOfflineQueue();
    }, 5000);
    const heartbeatInterval = window.setInterval(() => {
      void sendHeartbeat();
    }, 60_000);
    const flushInterval = window.setInterval(() => {
      void flushOfflineQueue();
    }, 20_000);
    const handleOnline = () => {
      void flushOfflineQueue();
      void sendHeartbeat();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(heartbeatInterval);
      window.clearInterval(flushInterval);
      window.removeEventListener('online', handleOnline);
    };
  }, [config, activeTrafficMode, cameraFailover.reason, printWarning, onLog]);

  // Client-side quiet hours clock & safe 03:00 AM idle memory-reclaim reload (zero backend required)
  useEffect(() => {
    const NIGHTLY_REFRESH_KEY = 'dadban_last_nightly_refresh';
    const checkSchedule = () => {
      const now = new Date();
      setIsQuietHours(
        isWithinQuietHours(
          now,
          config.quietHoursEnabled,
          config.quietHoursStart,
          config.quietHoursEnd
        )
      );

      let lastRefresh: string | null = null;
      try {
        lastRefresh = window.localStorage.getItem(NIGHTLY_REFRESH_KEY);
      } catch {
        lastRefresh = null;
      }
      const isIdle =
        (stageRef.current === 'detecting_face' ||
          stageRef.current === 'awaiting_card' ||
          stageRef.current === 'fast_button_ready') &&
        !entryHttpInFlightRef.current &&
        !operatorMenuRef.current;

      const decision = shouldPerformNightlyRefresh({
        now,
        enabled: config.autoNightlyRefresh !== false,
        lastRefreshDateKey: lastRefresh,
        isIdle,
        targetHour: 3,
      });
      if (decision.shouldRefresh) {
        try {
          window.localStorage.setItem(NIGHTLY_REFRESH_KEY, decision.dateKey);
        } catch {
          // ignore
        }
        window.location.reload();
      }
    };

    checkSchedule();
    const timer = window.setInterval(checkSchedule, 30_000);
    return () => window.clearInterval(timer);
  }, [
    config.quietHoursEnabled,
    config.quietHoursStart,
    config.quietHoursEnd,
    config.autoNightlyRefresh,
  ]);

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
            : stage === 'verifying' && activeTrafficMode === 'normal_no_match'
              ? STAGE_VOICE_PROMPTS.verifying_normal_no_match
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

    // Repeat once automatically if the visitor pauses on awaiting_card or select_branch,
    // and play a gentle local ticket pickup reminder shortly after gate opens (zero server TTS needed).
    let repeatTimer: number | undefined;
    if (stage === 'awaiting_card' || stage === 'select_branch') {
      const repeatDelayMs = stage === 'awaiting_card' ? 3600 : 6500;
      repeatTimer = window.setTimeout(() => {
        if (!mountedRef.current || operatorMenuRef.current) return;
        speakPersianCalm(prompt, { muted: voiceMuted, tone });
      }, repeatDelayMs);
    } else if (stage === 'gate_open' && !gateRelayFailed) {
      repeatTimer = window.setTimeout(() => {
        if (!mountedRef.current || operatorMenuRef.current || stageRef.current !== 'gate_open') {
          return;
        }
        speakPersianCalm(STAGE_VOICE_PROMPTS.take_ticket_reminder, {
          muted: voiceMuted,
          tone: 'success',
        });
      }, 2400);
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
    if (!entryHttpInFlightRef.current) {
      sendingLockRef.current = false;
      madrakHasFrameRef.current = false;
    }
    autoGuardTriggeredRef.current = false;
    if (!entryHttpInFlightRef.current) {
      fastSubmittingRef.current = false;
      setFastSubmitting(false);
    }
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
    setStage(
      activeTrafficMode === 'fast_2'
        ? 'fast_button_ready'
        : singleCameraMode === 'card_only'
          ? 'awaiting_card'
          : 'detecting_face'
    );
    setCycleId((c) => c + 1);
  }, [activeTrafficMode, singleCameraMode, clearActionResetTimer]);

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

  // Log automatic camera failover & recovery transitions once
  useEffect(() => {
    const prev = lastFailoverReasonRef.current;
    const next = cameraFailover.reason;
    if (prev === next) return;
    lastFailoverReasonRef.current = next;

    if (cameraFailover.logMessageFa) {
      onLog('WARN', cameraFailover.logMessageFa);
    } else if (
      next === 'all_ok' &&
      (prev === 'madrak_down_single_face' ||
        prev === 'face_down_single_card' ||
        prev === 'both_cameras_down_fast2')
    ) {
      onLog(
        'INFO',
        `دوربین‌ها مجدداً فعال شدند — بازگشت خودکار به حالت ${getTrafficModeLabel(configuredTrafficMode)}`
      );
    }
  }, [cameraFailover, configuredTrafficMode, onLog]);

  // Reset immediately when switching between Page 1 / Page 2, changing TrafficMode, or camera failover transition
  // (never interrupt an in-flight HTTP submission or an active gate_open ticket display)
  useEffect(() => {
    if (
      entryHttpInFlightRef.current ||
      fastSubmittingRef.current ||
      stageRef.current === 'verifying' ||
      stageRef.current === 'gate_open'
    ) {
      return;
    }
    setConsecutiveFailures(0);
    setGuardHelpModal(null);
    restartCycle();
  }, [variant, activeTrafficMode, singleCameraMode, restartCycle]);

  const captureSingleFaceFrame = useCallback(
    async (frameIndex: number): Promise<CapturedFaceCandidate | 'corrupted'> => {
      if (webcamReadyRef.current && videoRef.current && videoRef.current.videoWidth > 0) {
        const candidate = captureSharpFaceCandidate(
          videoRef.current,
          frameIndex,
          lastFaceRectRef.current,
          faceRotationRef.current,
          configRef.current.faceCameraMirror !== false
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
      _alreadyOpenedByVerify?: boolean,
      _relayOverride?: { relayIp?: string; relayNum?: number }
    ): Promise<{ ok: boolean; error?: string; userMessage: string }> => {
      // Gate opening is handled exclusively by the central server across all traffic modes.
      onLog(
        'INFO',
        'بازگشایی درب گیت توسط سرور مرکزی انجام می‌شود (دستور باز شدن درب از کیوسک غیرفعال است).'
      );
      return {
        ok: true,
        userMessage: 'درب گیت باز شد · لطفاً عبور کنید',
      };
    },
    [onLog]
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
          faceRotationRef.current,
          configRef.current.faceCameraMirror !== false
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

      return captureMadrakImagesFromVideo(
        videoEl,
        madrakRotationRef.current,
        Boolean(configRef.current.madrakCameraMirror)
      );
    };

    const runAutomaticPipeline = async () => {
      // Mode fast_2 (configured or automatic failover when both cameras fail)
      if (activeTrafficMode === 'fast_2') {
        setStage('fast_button_ready');
        return;
      }

      try {
        let bestFaceForSubmit: CapturedFaceCandidate | null = null;

        // If face camera is down while card camera is still healthy, skip face capture
        // and continue smoothly with the working document/card camera only.
        if (singleCameraMode !== 'card_only') {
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

          if (config.executionMode === 'live' && !webcamReadyRef.current) {
            // Let the camera failover effect immediately switch to card_only or fast_2
            return;
          }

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
                if (config.executionMode === 'live' && !webcamReadyRef.current) {
                  return;
                }
                continue;
              }

              const check = await evaluateLiveFaceVideoFrame(
                videoRef.current,
                config.faceCenterThreshold,
                faceRotationRef.current,
                configRef.current.faceCameraMirror !== false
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
                faceRotationRef.current,
                configRef.current.faceCameraMirror !== false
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
          bestFaceForSubmit = best.best;
          bestFaceRef.current = best.best;
          onLog(
            'INFO',
            `چهره باکیفیت مراجع ثبت شد (فریم #${best.best.id} · وضوح: ${toPersianNumbers(best.best.sharpness)} · همگنی: ${toPersianNumbers(avgSim)}٪).`
          );
        }

        // =====================================================================
        // FAST_1 MODE: Face capture ONLY -> skip ID card -> POST /api/Kiosk/TrafficEntry
        // =====================================================================
        if (activeTrafficMode === 'fast_1' && bestFaceForSubmit) {
          if (sendingLockRef.current || entryHttpInFlightRef.current) return;
          const sinceLastApproved = Date.now() - lastEntryApprovedAtRef.current;
          if (sinceLastApproved < ENTRY_RETRIGGER_COOLDOWN_MS) {
            await sleep(ENTRY_RETRIGGER_COOLDOWN_MS - sinceLastApproved);
            if (isStale() || sendingLockRef.current || entryHttpInFlightRef.current) return;
          }
          const activeCfg = configRef.current;
          sendingLockRef.current = true;
          entryHttpInFlightRef.current = true;
          setStage('verifying');

          const entryPayload = buildTrafficEntryPayload({
            gateNumber: activeCfg.gateNumber,
            deviceId: `kiosk-${activeCfg.gateNumber}`,
            trafficMode: 'fast_1',
            faceImageBase64: bestFaceForSubmit.cropDataUrl,
            faceFrameAddr: `/Data/kiosk/${activeCfg.gateNumber}/face.jpg`,
            livenessScore: 0.98,
          });
          let entryRes: Awaited<ReturnType<typeof submitKioskTrafficEntry>>;
          try {
            entryRes = await submitKioskTrafficEntry(activeCfg, entryPayload);
          } finally {
            entryHttpInFlightRef.current = false;
          }
          if (isStale()) return;

          onTrace({
            method: 'POST',
            url: entryRes.url,
            detail: `تردد سریع ۱ (فقط عکس چهره · گیت ${activeCfg.gateNumber})`,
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

          lastEntryApprovedAtRef.current = Date.now();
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

          // Show the approved green screen & ticket number immediately before awaiting thermal print
          setGateRelayFailed(false);
          setGateRelayError('');
          setStage('gate_open');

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
              branchName: branchTitleRef.current,
              gateNumber: activeCfg.gateNumber,
              printerName: activeCfg.printerName,
              madrakType: 'Cart',
            };
            const printRes = await safePrintAppointment(activeCfg, receiptForPrint);
            if (isStale()) return;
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
            if (isStale()) return;
            if (!gateRes.ok) {
              setGateRelayFailed(true);
              setGateRelayError(gateRes.error || gateRes.userMessage);
              void triggerGuardHelp('relay_failure', 0);
            }
          }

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
        const faceFullPayload = bestFaceForSubmit?.fullDataUrl || docImages.fullDataUrl;
        const faceCropPayload = bestFaceForSubmit?.cropDataUrl || docImages.cropDataUrl;
        const lockCheck = validateBiometricPackageInputs({
          faceFullDataUrl: faceFullPayload,
          faceCropDataUrl: faceCropPayload,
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

        if (entryHttpInFlightRef.current) return;
        const sinceLastApproved = Date.now() - lastEntryApprovedAtRef.current;
        if (sinceLastApproved < ENTRY_RETRIGGER_COOLDOWN_MS) {
          await sleep(ENTRY_RETRIGGER_COOLDOWN_MS - sinceLastApproved);
          if (isStale() || entryHttpInFlightRef.current) return;
        }

        const activeCfg = configRef.current;
        const uploadUrl = buildUploadUrl(activeCfg, 'Cart');
        entryHttpInFlightRef.current = true;
        let response: Awaited<ReturnType<typeof sendBiometricPackage>>;
        try {
          response = await sendBiometricPackage({
            config: activeCfg,
            currentMadrak: 'Cart',
            faceFullDataUrl: faceFullPayload,
            faceCropDataUrl: faceCropPayload,
            docFullDataUrl: docImages.fullDataUrl,
            docCropDataUrl: docImages.cropDataUrl,
            trafficMode: singleCameraMode === 'card_only' ? 'normal_no_match' : activeTrafficMode,
          });
        } finally {
          entryHttpInFlightRef.current = false;
        }
        if (isStale()) return;

        onTrace({
          method: 'POST',
          url: response.url || uploadUrl,
          detail:
            activeTrafficMode === 'normal_no_match'
              ? `تردد معمولی بدون تطبیق (${variant}) · 4x JPEG`
              : `کیوسک خودکار (${variant}) · 4x JPEG`,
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

        // Approved! Arm cooldown & reset failure streak / upload locks
        lastEntryApprovedAtRef.current = Date.now();
        sendingLockRef.current = false;
        madrakHasFrameRef.current = false;
        setConsecutiveFailures(0);
        const resolvedTicketNumber =
          response.parsed.ticketNumber && response.parsed.ticketNumber !== '0'
            ? response.parsed.ticketNumber
            : response.parsed.entryId && response.parsed.entryId > 0
              ? String(response.parsed.entryId)
              : '1001';
        setVerifyData({
          ...response.parsed,
          ticketNumber: resolvedTicketNumber,
          trafficMode: activeTrafficMode,
        });
        onLog(
          'INFO',
          activeTrafficMode === 'normal_no_match'
            ? `تردد معمولی بدون تطبیق ثبت شد — نوبت ${resolvedTicketNumber}`
            : `احراز هویت خودکار تائید شد — نوبت ${resolvedTicketNumber}`
        );

        if (variant === 'express') {
          // Show the approved green screen & ticket number immediately before awaiting thermal print
          setGateRelayFailed(false);
          setGateRelayError('');
          setStage('gate_open');

          const now = new Date();
          const receiptForPrint: ReceiptRecord = {
            ticketNumber: resolvedTicketNumber,
            entryId: response.parsed.entryId,
            queueRecordId: response.parsed.queueRecordId,
            trafficMode: activeTrafficMode,
            jalaliDate: getPersianDateTime(now, true),
            timeStr: getTimeNow(now),
            branchName: branchTitleRef.current,
            gateNumber: activeCfg.gateNumber,
            printerName: activeCfg.printerName,
            madrakType: 'Cart',
          };

          // Isolated PrintAppointment: printer/spooler faults NEVER block OpenGate and NEVER claim network error
          const printRes = await safePrintAppointment(activeCfg, receiptForPrint);
          if (isStale()) return;
          const printIso = decidePrintIsolation({
            printOk: printRes.printed,
            printError: printRes.error,
          });
          if (printIso.printerWarning) {
            setPrintWarning(printIso.printerWarning);
            onLog('WARN', `PrintAppointment Warning (Isolated): ${printIso.printerWarning}`);
          }

          // Verify OpenGate result strictly so relay errors NEVER show a false green "Enter" screen
          const gateRes = await actuateGate(response.parsed.gateOpened);
          if (isStale()) return;
          if (!gateRes.ok) {
            setGateRelayFailed(true);
            setGateRelayError(gateRes.error || gateRes.userMessage);
            void triggerGuardHelp('relay_failure', 0);
          }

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
        if (!entryHttpInFlightRef.current) {
          sendingLockRef.current = false;
          madrakHasFrameRef.current = false;
        }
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
    singleCameraMode,
    config.executionMode,
    config.gateNumber,
    config.faceCenterThreshold,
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

  // Mode fast_2: Single-tap "دریافت شماره" button -> POST /api/Kiosk/Fast2 -> Print -> Server opens gate
  const handleFast2TicketClick = async () => {
    if (fastSubmitting || fastSubmittingRef.current || entryHttpInFlightRef.current) return;
    if (Date.now() - lastEntryApprovedAtRef.current < ENTRY_RETRIGGER_COOLDOWN_MS) return;
    if (!markTouchAccepted()) return;

    const activeCfg = configRef.current;
    const startToken = pipelineTokenRef.current;
    clearActionResetTimer();
    fastSubmittingRef.current = true;
    entryHttpInFlightRef.current = true;
    setFastSubmitting(true);
    setPrintWarning('');
    setGateRelayFailed(false);
    setGateRelayError('');

    try {
      const payload = buildTrafficEntryPayload({
        gateNumber: activeCfg.gateNumber,
        deviceId: `kiosk-${activeCfg.gateNumber}`,
        trafficMode: 'fast_2',
      });
      let res: Awaited<ReturnType<typeof submitKioskTrafficEntry>>;
      try {
        res = await submitKioskTrafficEntry(activeCfg, payload);
      } finally {
        entryHttpInFlightRef.current = false;
      }
      if (!mountedRef.current || pipelineTokenRef.current !== startToken) return;

      onTrace({
        method: 'POST',
        url: res.url,
        detail: `تردد سریع ۲ (دکمه دریافت شماره · گیت ${activeCfg.gateNumber})`,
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

      lastEntryApprovedAtRef.current = Date.now();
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

      // Show the approved green screen & ticket number immediately before awaiting thermal print
      setGateRelayFailed(false);
      setGateRelayError('');
      setStage('gate_open');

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
          branchName: branchTitleRef.current,
          gateNumber: activeCfg.gateNumber,
          printerName: activeCfg.printerName,
          madrakType: 'Cart',
        };
        const printRes = await safePrintAppointment(activeCfg, receiptForPrint);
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

      scheduleModalSafeReset(5500, startToken);
    } finally {
      entryHttpInFlightRef.current = false;
      fastSubmittingRef.current = false;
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
        trafficMode: verifyData.trafficMode || activeTrafficMode,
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
      data-configured-traffic-mode={configuredTrafficMode}
      data-camera-failover={cameraFailover.reason}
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

      {/* Single discreet corner trigger for operator/technician settings (also Ctrl+Shift+M) */}
      <div className="fixed top-4 left-4 z-40">
        <button
          type="button"
          onClick={() => setOperatorMenuOpen(true)}
          aria-label="تنظیمات کیوسک"
          title="تنظیمات کیوسک"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700/30 bg-slate-900/35 text-slate-400 opacity-20 backdrop-blur-sm transition-opacity hover:opacity-95 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Settings2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Optional local Quiet Hours overlay (off by default; zero backend dependency) */}
      {isQuietHours && !operatorMenuOpen && (
        <div
          className="fixed inset-0 z-30 flex flex-col items-center justify-center bg-[#050914] px-6 text-center"
          data-quiet-hours="true"
        >
          <img
            src={EMBLEM_URL}
            alt="دادبان"
            className="mb-6 h-16 w-16 rounded-2xl object-contain opacity-90"
          />
          <h1 className="text-3xl font-extrabold text-slate-100 sm:text-4xl">
            خارج از ساعت کاری
          </h1>
          <p className="mt-3 max-w-md text-base text-slate-400">
            پذیرش خودکار هم‌اکنون غیرفعال است. لطفاً در ساعات اداری مراجعه فرمایید.
          </p>
        </div>
      )}

      {/* Prominent "نیاز به کمک" Button for Visitors */}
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
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-[#060B18] px-6 py-10 text-center sm:px-10">
          <div className="flex items-center gap-3.5">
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
                گیت شماره {toPersianNumbers(config.gateNumber)}
              </div>
            </div>
          </div>

          {/* Primary Center Touch Target */}
          <div className="flex w-full max-w-xl flex-col items-center gap-8">
            <div className="space-y-3">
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

          <div className="h-6" aria-hidden="true" />
        </div>
      )}

      {/* =====================================================================
          STAGE 1: AUTOMATIC FACE DETECTION + DISTANCE ARROWS
          ===================================================================== */}
      {(stage === 'detecting_face' || stage === 'capturing_face') && (
        <div className="relative flex h-full w-full items-center justify-center">
          {/* Full-bleed optical camera feed with runtime faceCameraRotation applied */}
          <div
            className={`absolute inset-0 flex items-center justify-center overflow-hidden ${
              faceMirrorEnabled ? 'kiosk-cam-mirror' : ''
            }`}
          >
            {webcamReady ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={getCameraVideoRotationClasses(normFaceDeg, 'cover-fullscreen')}
              />
            ) : (
              <img
                src={VISITOR_SAMPLE_URL}
                alt="نمای دوربین چهره کیوسک"
                referrerPolicy="no-referrer"
                className={getCameraVideoRotationClasses(normFaceDeg, 'cover-fullscreen')}
              />
            )}
          </div>

          {/* Blurred & dimmed surround outside the face oval so the visitor immediately focuses inside the frame */}
          <div
            aria-hidden="true"
            className="face-spotlight-blur pointer-events-none absolute inset-0 z-[5]"
          />

          {/* Simple Top Instruction Heading */}
          <div className="pointer-events-none absolute inset-x-0 top-6 z-10 flex flex-col items-center px-6 text-center">
            <img
              src={EMBLEM_URL}
              alt="دادبان"
              referrerPolicy="no-referrer"
              className="h-11 w-11 rounded-xl border border-amber-400/30 object-cover opacity-95 shadow-lg"
            />

            <h1 className="mt-3 text-3xl font-extrabold tracking-tight text-white drop-shadow-md sm:text-4xl">
              {stage === 'capturing_face'
                ? 'چهره شناسایی شد · لطفاً ثابت بمانید'
                : 'لطفاً صورت خود را داخل کادر قرار دهید'}
            </h1>
            <p
              className={`mt-1.5 text-base font-semibold ${
                stage === 'capturing_face' ? 'text-emerald-200' : 'text-cyan-200'
              }`}
            >
              {stage === 'capturing_face'
                ? 'در حال ثبت تصویر...'
                : webcamReady
                  ? faceHintText
                  : config.executionMode === 'live'
                    ? 'در حال آماده‌سازی دوربین...'
                    : 'لطفاً چند لحظه به دوربین نگاه کنید'}
            </p>
          </div>

          {/* Center Enlarged High-Visibility Biometric Face Alignment Frame + Dynamic Visual Guidance Arrows */}
          <div className="pointer-events-none relative z-10 flex items-center justify-center">
            <div className="relative flex items-center justify-center">
              {stage === 'detecting_face' && (
                <>
                  <ArrowUp
                    className={`absolute -top-11 h-9 w-9 transition-all ${
                      faceHint === 'move_up'
                        ? 'scale-125 animate-bounce text-cyan-200 opacity-100 drop-shadow-[0_0_12px_rgba(34,211,238,0.95)]'
                        : 'text-cyan-300 opacity-55'
                    }`}
                    aria-hidden="true"
                  />
                  <ArrowDown
                    className={`absolute -bottom-11 h-9 w-9 transition-all ${
                      faceHint === 'move_down'
                        ? 'scale-125 animate-bounce text-cyan-200 opacity-100 drop-shadow-[0_0_12px_rgba(34,211,238,0.95)]'
                        : 'text-cyan-300 opacity-55'
                    }`}
                    aria-hidden="true"
                  />
                  <ArrowLeft
                    className={`absolute -left-12 h-9 w-9 transition-all ${
                      faceHint === 'move_left'
                        ? 'scale-125 animate-pulse text-cyan-200 opacity-100 drop-shadow-[0_0_12px_rgba(34,211,238,0.95)]'
                        : 'text-cyan-300 opacity-55'
                    }`}
                    aria-hidden="true"
                  />
                  <ArrowRight
                    className={`absolute -right-12 h-9 w-9 transition-all ${
                      faceHint === 'move_right'
                        ? 'scale-125 animate-pulse text-cyan-200 opacity-100 drop-shadow-[0_0_12px_rgba(34,211,238,0.95)]'
                        : 'text-cyan-300 opacity-55'
                    }`}
                    aria-hidden="true"
                  />
                </>
              )}

              <div className="relative h-[370px] w-[300px] sm:h-[464px] sm:w-[376px]">
                <svg
                  viewBox="0 0 376 464"
                  className={`h-full w-full transition-all duration-300 ${
                    stage === 'capturing_face'
                      ? 'drop-shadow-[0_0_22px_rgba(52,211,153,0.92)]'
                      : 'drop-shadow-[0_0_18px_rgba(34,211,238,0.9)]'
                  }`}
                  aria-hidden="true"
                >
                  {/* Bold high-contrast corner brackets */}
                  <g
                    fill="none"
                    stroke={stage === 'capturing_face' ? '#34D399' : '#22D3EE'}
                    strokeWidth="7.5"
                    strokeLinecap="round"
                  >
                    <path d="M12 72 V22 Q12 12 22 12 H72" />
                    <path d="M304 12 H354 Q364 12 364 22 V72" />
                    <path d="M12 392 V442 Q12 452 22 452 H72" />
                    <path d="M304 452 H354 Q364 452 364 442 V392" />
                  </g>
                  {/* Crisp high-visibility oval contour aligned pixel-for-pixel with the blur spotlight cutout */}
                  <ellipse
                    cx="188"
                    cy="232"
                    rx="150"
                    ry="192"
                    fill="none"
                    stroke={stage === 'capturing_face' ? '#34D399' : '#22D3EE'}
                    strokeWidth="5"
                  />
                  {/* Inner bright guide ring for extra readability against any lighting/background */}
                  <ellipse
                    cx="188"
                    cy="232"
                    rx="142"
                    ry="184"
                    fill="none"
                    stroke={
                      stage === 'capturing_face'
                        ? 'rgba(209, 250, 229, 0.78)'
                        : 'rgba(207, 250, 254, 0.72)'
                    }
                    strokeWidth="2"
                    strokeDasharray="10 8"
                  />
                </svg>

                {stage === 'capturing_face' && (
                  <div className="absolute inset-x-[38px] inset-y-[40px] overflow-hidden rounded-[50%]">
                    <div className="animate-scan-sweep h-1.5 w-full bg-gradient-to-r from-transparent via-emerald-300 to-transparent shadow-[0_0_18px_rgba(52,211,153,0.95)]" />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom 5-Frame Capture Progress */}
          <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 flex flex-col items-center px-6">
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
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 2: NATIONAL ID CARD SLOT ANIMATION + LIVE CARD VIEW
          ===================================================================== */}
      {stage === 'awaiting_card' && (
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-[#060B18] px-6 py-8 text-center sm:px-10">
          <div className="flex flex-col items-center">
            <h1 className="mt-2 max-w-3xl text-2xl font-extrabold leading-snug text-white sm:text-4xl [text-wrap:balance]">
              لطفاً کارت ملی خود را در محفظه زیر مانیتور قرار دهید
            </h1>
            <p className="mt-2 text-sm font-semibold text-amber-200/90 sm:text-base">
              {cardDetectedNotice
                ? 'کارت ملی شناسایی شد · در حال ثبت تصویر...'
                : 'تصویر چهره ثبت شد · کارت ملی را داخل جایگاه قرار دهید'}
            </p>
          </div>

          {/* Balanced Side-by-Side: Hand/Slot Visual Guide + Card Slot View */}
          <div className="my-3 grid w-full max-w-5xl grid-cols-1 items-center gap-6 lg:grid-cols-2">
            <div className="flex items-center justify-center">
              <HandCardSlotAnimation />
            </div>

            <section
              aria-label="جایگاه کارت ملی"
              data-awaiting-card-cam-preview="true"
              className={`flex flex-col overflow-hidden rounded-3xl border-2 bg-slate-950/90 p-3.5 shadow-2xl transition-colors ${
                cardDetectedNotice ? 'border-emerald-400/80' : 'border-amber-400/45'
              }`}
            >
              <div className="mb-2.5 flex items-center gap-2 px-1">
                <CreditCard className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <span className="text-xs font-extrabold text-white sm:text-sm">
                  جایگاه کارت ملی
                </span>
              </div>

              <div className="relative flex h-56 w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-800 bg-black sm:h-64">
                {madrakReady ? (
                  <div
                    className={`flex h-full w-full items-center justify-center ${
                      madrakMirrorEnabled ? 'kiosk-cam-mirror' : ''
                    }`}
                  >
                    <video
                      ref={madrakPreviewVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className={getCameraVideoRotationClasses(normalizedCardDeg, 'contain-frame')}
                    />
                  </div>
                ) : config.executionMode === 'simulation' ? (
                  <div
                    className={`flex h-full w-full items-center justify-center ${
                      madrakMirrorEnabled ? 'kiosk-cam-mirror' : ''
                    }`}
                  >
                    <img
                      src={CARD_SAMPLE_URL}
                      alt="نمای جایگاه کارت ملی"
                      referrerPolicy="no-referrer"
                      className={getCameraVideoRotationClasses(normalizedCardDeg, 'contain-frame')}
                    />
                  </div>
                ) : (
                  <div className="px-6 text-center text-sm font-semibold text-slate-400">
                    در حال آماده‌سازی جایگاه کارت ملی...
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

          {/* Clean Manual Card Confirm Button when needed */}
          <div className="flex min-h-[44px] flex-col items-center justify-center">
            {(madrakReady || config.executionMode === 'live') && (
              <button
                type="button"
                onClick={() => {
                  if (!markTouchAccepted()) return;
                  setManualCardConfirmCount((c) => c + 1);
                }}
                className="rounded-xl border border-slate-700 bg-slate-900/80 px-5 py-2.5 text-sm font-bold text-slate-100 transition-colors hover:border-amber-400/60 hover:text-amber-200"
              >
                کارت ملی را در محفظه قرار دادم
              </button>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          STAGE 3: PROCESSING / VERIFYING
          ===================================================================== */}
      {stage === 'verifying' && (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#060B18] px-8 text-center">
          <div className="flex h-28 w-28 items-center justify-center rounded-full border-2 border-amber-400/40 bg-amber-500/10">
            <Loader2 className="h-14 w-14 animate-spin text-amber-400" aria-hidden="true" />
          </div>
          <h1 className="mt-7 text-3xl font-extrabold text-white sm:text-4xl">
            {activeTrafficMode === 'fast_1' || activeTrafficMode === 'normal_no_match'
              ? 'در حال ثبت اطلاعات و صدور نوبت'
              : 'در حال بررسی اطلاعات'}
          </h1>
          <p className="mt-3 text-lg font-medium text-slate-300">
            لطفاً چند لحظه صبر کنید...
          </p>
        </div>
      )}

      {/* =====================================================================
          STAGE 4 (PAGE 2 ONLY): NUMBERED, COLOR-CODED & VOICE-READABLE BRANCHES
          ===================================================================== */}
      {stage === 'select_branch' && variant === 'branch' && (
        <div className="flex h-full w-full flex-col justify-between bg-[#060B18] px-6 py-5 sm:px-10 sm:py-6">
          {/* Header */}
          <div className="flex items-center justify-between gap-4 border-b border-slate-800/80 pb-4 pl-16">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border-2 border-emerald-400/50 bg-emerald-500/20">
                <CheckCircle2 className="h-7 w-7 text-emerald-400" aria-hidden="true" />
              </div>
              <div>
                <div className="text-xs font-semibold text-emerald-300">
                  هویت شما تائید شد · {branchTitle}
                </div>
                <h1 className="mt-0.5 text-xl font-black text-white sm:text-2xl">
                  شماره یا رنگ مرکز مورد نظر خود را لمس کنید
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

          {/* 3x2 Color-Coded, Numbered Touch Branch Grid */}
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

          {/* Touch-Only Large Companion Count Selector */}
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
          STAGE 5: VERIFIED GATE RESULT
          ===================================================================== */}
      {stage === 'gate_open' && (
        <div
          className={`flex h-full w-full items-center justify-center px-6 py-8 sm:px-12 ${
            gateRelayFailed ? 'bg-[#1A1104]' : 'bg-[#04120E]'
          }`}
        >
          <div className="flex w-full max-w-5xl flex-col items-center justify-center gap-10 lg:flex-row lg:gap-16">
            <div className="flex flex-col items-center text-center">
              {gateRelayFailed ? (
                <>
                  <div className="flex h-24 w-24 items-center justify-center rounded-full border-2 border-amber-400/70 bg-amber-500/20 shadow-[0_0_70px_rgba(245,158,11,0.3)]">
                    <ShieldAlert className="h-12 w-12 text-amber-300" aria-hidden="true" />
                  </div>

                  <h1 className="mt-5 text-3xl font-black text-amber-300 sm:text-5xl">
                    نوبت شما ثبت شد
                  </h1>

                  <p className="mt-2.5 max-w-xl text-lg font-bold text-amber-100">
                    لطفاً لحظه‌ای صبر کنید؛ همکار ما برای باز کردن درب به شما کمک می‌کند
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
                      ? 'شماره نوبت شما روی صفحه ثبت شد — لطفاً عبور کنید'
                      : 'برگه نوبت چاپ‌شده را از دستگاه بردارید'}
                  </p>
                </>
              )}

              {verifyData?.ticketNumber && (
                <div className="mt-5 text-4xl font-black tracking-wide text-white tabular-nums sm:text-5xl">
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
                    <span>برگه نوبت چاپ نشد؛ شماره نوبت خود را به خاطر بسپارید</span>
                  </div>
                ) : (
                  <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-emerald-300/90">
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>برگه نوبت شما</span>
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
          RED STAGE: REJECTED / RETRY SCREEN
          ===================================================================== */}
      {stage === 'rejected' && (
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#14060A] px-8 text-center">
          <div className="flex h-28 w-28 items-center justify-center rounded-full border-2 border-red-400/60 bg-red-500/15">
            <XCircle className="h-14 w-14 text-red-400" aria-hidden="true" />
          </div>
          <h1 className="mt-7 text-3xl font-black text-red-300 sm:text-4xl">
            {rejectReason || 'احراز هویت تائید نشد'}
          </h1>
          <p className="mt-3 text-xl font-bold text-slate-200">
            لطفاً مجدداً تلاش کنید یا دکمه «نیاز به کمک» را لمس نمایید
          </p>
        </div>
      )}

      {/* =====================================================================
          GUARD / ASSISTANT HELP OVERLAY (VISITOR-FRIENDLY COPY)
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
              راهنما در حال آمدن است
            </h2>
            <p className="mt-3 text-xl font-bold text-amber-200">
              لطفاً همین جا منتظر بمانید تا همکار ما شما را راهنمایی کند
            </p>

            {/* Simple Status */}
            <div
              className={`mt-5 flex items-center justify-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-bold ${
                guardHelpModal.requestState === 'sent'
                  ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                  : guardHelpModal.requestState === 'error'
                    ? 'border-red-400/50 bg-red-500/15 text-red-200'
                    : 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
              }`}
            >
              {guardHelpModal.requestState === 'sending' ? (
                <>
                  <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
                  <span>در حال فراخوانی راهنما...</span>
                </>
              ) : guardHelpModal.requestState === 'sent' ? (
                <>
                  <Volume2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>درخواست کمک با موفقیت ثبت شد و به راهنما اطلاع داده شد</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>لطفاً به نزدیک‌ترین همکار یا نگهبان مراجعه فرمایید</span>
                </>
              )}
            </div>

            <div className="mt-7 flex flex-col gap-3 sm:flex-row">
              {guardHelpModal.requestState === 'error' && (
                <button
                  type="button"
                  onClick={() => {
                    void triggerGuardHelp(guardHelpModal.reason);
                  }}
                  className="min-h-[60px] flex-1 rounded-2xl border-2 border-amber-400/70 bg-amber-500 px-5 py-4 text-lg font-black text-slate-950 transition-colors hover:bg-amber-400"
                >
                  تلاش مجدد
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setGuardHelpModal(null);
                  setConsecutiveFailures(0);
                  restartCycle();
                }}
                className="min-h-[60px] flex-1 rounded-2xl bg-emerald-500 px-6 py-4 text-xl font-black text-slate-950 transition-colors hover:bg-emerald-400"
              >
                متوجه شدم · شروع مجدد
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          OPERATOR SETTINGS MODAL (TRAFFIC MODE, CAMERAS, VOICE, FULLSCREEN)
          ===================================================================== */}
      {operatorMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تنظیمات کیوسک"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-6 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0F172A] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5 text-base font-bold text-slate-100">
                <Settings2 className="h-5 w-5 text-amber-400" aria-hidden="true" />
                <span>تنظیمات کیوسک</span>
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
              {/* 4-State Traffic Mode Switcher */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-xs font-bold text-slate-200">نوع تردد کیوسک</div>
                {cameraFailover.failoverActive && (
                  <div className="mt-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-200">
                    {cameraFailover.logMessageFa}
                  </div>
                )}
                <div className="mt-2.5 grid grid-cols-2 gap-2">
                  {(
                    [
                      {
                        id: 'normal_no_match',
                        title: 'معمولی بدون تطبیق',
                        desc: 'چهره + کارت بدون تطبیق',
                      },
                      { id: 'normal', title: 'معمولی', desc: 'چهره + کارت + تطبیق' },
                      { id: 'fast_1', title: 'سریع ۱', desc: 'فقط عکس چهره' },
                      { id: 'fast_2', title: 'سریع ۲', desc: 'دکمه دریافت شماره' },
                    ] as const
                  ).map((modeOpt) => {
                    const selected = configuredTrafficMode === modeOpt.id;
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
                  <span>دریافت خودکار نوع تردد از سرور</span>
                </label>
              </div>

              {/* Client-side stability & optional operating hours (works offline & with old servers) */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-2.5">
                <div className="text-xs font-bold text-slate-200">پایداری و ساعت کاری (محلی)</div>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.autoNightlyRefresh !== false}
                    onChange={(e) =>
                      onUpdateConfig?.({ autoNightlyRefresh: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  <span>بازنشانی سبک شبانه در زمان بیکاری (ساعت ۰۳:۰۰)</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(config.quietHoursEnabled)}
                    onChange={(e) =>
                      onUpdateConfig?.({
                        quietHoursEnabled: e.target.checked,
                        quietHoursStart: config.quietHoursStart || '22:00',
                        quietHoursEnd: config.quietHoursEnd || '06:00',
                      })
                    }
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  <span>نمایش صفحه «خارج از ساعت کاری»</span>
                </label>
                {config.quietHoursEnabled && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <label className="flex flex-col gap-1 text-[10px] text-slate-400">
                      <span>شروع تعطیلی</span>
                      <input
                        type="time"
                        value={config.quietHoursStart || '22:00'}
                        onChange={(e) =>
                          onUpdateConfig?.({ quietHoursStart: e.target.value })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[10px] text-slate-400">
                      <span>پایان تعطیلی</span>
                      <input
                        type="time"
                        value={config.quietHoursEnd || '06:00'}
                        onChange={(e) =>
                          onUpdateConfig?.({ quietHoursEnd: e.target.value })
                        }
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setOperatorMenuOpen(false);
                    onNavigate('kiosk_express');
                  }}
                  className={`rounded-xl border px-3.5 py-3 text-right transition-colors ${
                    variant === 'express'
                      ? 'border-amber-400/70 bg-amber-500/12 text-amber-300'
                      : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-bold">ورود مستقیم</div>
                  <div className="mt-1 text-[11px] text-slate-400">بدون انتخاب شعبه</div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setOperatorMenuOpen(false);
                    onNavigate('kiosk_branch');
                  }}
                  className={`rounded-xl border px-3.5 py-3 text-right transition-colors ${
                    variant === 'branch'
                      ? 'border-amber-400/70 bg-amber-500/12 text-amber-300'
                      : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-bold">انتخاب محل مراجعه</div>
                  <div className="mt-1 text-[11px] text-slate-400">همراه با لیست شعب</div>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setOperatorMenuOpen(false);
                  onNavigate('kiosk_cameras');
                }}
                className="flex w-full items-center justify-between rounded-xl border border-amber-400/50 bg-amber-500/12 px-4 py-3.5 text-right text-amber-200 transition-colors hover:border-amber-400 hover:bg-amber-500/20"
              >
                <div className="flex items-center gap-2.5">
                  <Camera className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-bold">
                      تنظیمات دوربین‌ها و چرخش تصویر
                    </div>
                    <div className="mt-0.5 text-[11px] text-amber-200/75">
                      انتخاب دوربین چهره و مدرک، زاویه چرخش و ذخیره دائمی
                    </div>
                  </div>
                </div>
                <span className="font-mono text-xs font-bold tabular-nums" dir="ltr">
                  {normFaceDeg}° / {normalizedCardDeg}°
                </span>
              </button>

              {/* Quick technician controls: Voice Guidance & Fullscreen */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setVoiceMuted((prev) => {
                      const next = !prev;
                      if (next) stopPersianVoice();
                      return next;
                    });
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs font-bold text-slate-200 transition-colors hover:border-slate-600"
                >
                  {voiceMuted ? (
                    <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  )}
                  <span>{voiceMuted ? 'راهنمای صوتی: خاموش' : 'راهنمای صوتی: روشن'}</span>
                </button>

                {onToggleFullscreen && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleFullscreen();
                      setOperatorMenuOpen(false);
                    }}
                    className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs font-bold text-slate-200 transition-colors hover:border-slate-600"
                  >
                    {isFullscreen ? (
                      <Minimize2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    ) : (
                      <Maximize2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    )}
                    <span>{isFullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Live dual-camera calibration overlay (kept mounted only if opened) */}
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
