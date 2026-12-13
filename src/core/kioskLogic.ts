import type {
  ActiveView,
  BranchVisualMeta,
  FaceRect,
  GateConfig,
  KioskBranch,
  KioskCompanion,
  KioskTrafficEntryPayload,
  KioskTrafficEntryResponse,
  KioskTrafficMode,
  KioskTrafficModeConfig,
  MadrakType,
  PreRegisterPayload,
  VerificationResult,
} from './types';

export const DEFAULT_CONFIG: GateConfig = {
  apiMode: 'kiosk_v2',
  kioskApiBase: 'http://192.168.2.250:8080',
  serverPath: 'http://192.168.2.250:8080/ImageUpload/upload',
  signalServer: 'http://192.168.2.250:8080/message',
  gateNumber: '1',
  serverRelayAddress: 'http://192.168.2.250:8080/Device/OpenGate?gateNumber=',
  faceCenterThreshold: 50,
  faceCameraIndex: 0,
  madrakCameraIndex: 1,
  openGateLocal: false,
  gateRelayAddress: 'http://172.16.2.15/?Command(DriveRelay1,5000)',
  branchName: 'دادسرای انقلاب اسلامی تهران',
  faceCameraRotation: 90,
  madrakCameraRotationCart: -90,
  madrakCameraRotationDocs: -180,
  printerName: 'POS80',
  executionMode: 'simulation',
  simulationOutcome: 'approved',
  trafficMode: 'normal',
  syncTrafficModeFromServer: true,
};

export const SAMPLE_KIOSK_BRANCHES: KioskBranch[] = [
  {
    id: 'branch-1',
    code: '101',
    name: 'شعبه اول بازپرسی',
    building: 'ساختمان مرکزی',
    floor: 'طبقه دوم',
    roomRange: '201-204',
    defaultHost: 'دکتر کریمی',
    hostRole: 'بازپرس',
    capacity: 25,
    activeCount: 4,
    availableSlots: 21,
    waitMinutes: 10,
    category: 'judicial',
  },
  {
    id: 'branch-2',
    code: '102',
    name: 'شعبه دوم دادیاری اظهارنظر',
    building: 'ساختمان مرکزی',
    floor: 'طبقه سوم',
    roomRange: '305-308',
    defaultHost: 'قاضی رضایی',
    hostRole: 'دادیار',
    capacity: 20,
    activeCount: 7,
    availableSlots: 13,
    waitMinutes: 15,
    category: 'judicial',
  },
  {
    id: 'branch-3',
    code: '103',
    name: 'واحد اجرای احکام کیفری',
    building: 'ساختمان غربی',
    floor: 'طبقه اول',
    roomRange: '110-114',
    defaultHost: 'مهندس شریفی',
    hostRole: 'معاون اجرا',
    capacity: 30,
    activeCount: 11,
    availableSlots: 19,
    waitMinutes: 18,
    category: 'execution',
  },
  {
    id: 'branch-4',
    code: '104',
    name: 'دفتر خدمات و ثبت لوایح',
    building: 'ساختمان مرکزی',
    floor: 'طبقه همکف',
    roomRange: '101-106',
    defaultHost: 'سرکار خانم حسینی',
    hostRole: 'مسئول پذیرش',
    capacity: 40,
    activeCount: 9,
    availableSlots: 31,
    waitMinutes: 6,
    category: 'registry',
  },
  {
    id: 'branch-5',
    code: '105',
    name: 'شعبه پنجم بازپرسی ویژه',
    building: 'ساختمان شرقی',
    floor: 'طبقه چهارم',
    roomRange: '401-403',
    defaultHost: 'دکتر امینی',
    hostRole: 'بازپرس ویژه',
    capacity: 15,
    activeCount: 6,
    availableSlots: 9,
    waitMinutes: 20,
    category: 'judicial',
  },
  {
    id: 'branch-6',
    code: '106',
    name: 'واحد صلح و سازش و ارشاد',
    building: 'ساختمان غربی',
    floor: 'طبقه دوم',
    roomRange: '215-218',
    defaultHost: 'آقای موسوی',
    hostRole: 'کارشناس ارشد',
    capacity: 24,
    activeCount: 3,
    availableSlots: 21,
    waitMinutes: 8,
    category: 'counseling',
  },
];

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianNumbers(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

/**
 * Safely converts both 0..1 ratios (0.984) and 0..100 percentages (98.4) into integer percentage 0..100.
 */
export function normalizeScorePercent(score: number | undefined | null): number {
  if (typeof score !== 'number' || !Number.isFinite(score) || score <= 0) return 0;
  const pct = score > 1 ? score : score * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/**
 * Formats room labels cleanly without duplicating a leading "اتاق" prefix.
 */
export function formatRoomLabel(room: string | undefined | null): string {
  const cleaned = (room || '').trim().replace(/^اتاق\s+/i, '').trim();
  if (!cleaned) return '';
  return `اتاق ${toPersianNumbers(cleaned)}`;
}

/**
 * Normalizes /api/Kiosk/Branches payloads, filling missing `availableSlots` from `capacity - activeCount`.
 */
export function normalizeKioskBranch(raw: Record<string, unknown>): KioskBranch {
  const capacity = Number(raw.capacity ?? 20) || 0;
  const activeCount = Number(raw.activeCount ?? 0) || 0;
  const availableSlotsRaw = raw.availableSlots;
  const availableSlots =
    typeof availableSlotsRaw === 'number' && Number.isFinite(availableSlotsRaw)
      ? Math.max(0, availableSlotsRaw)
      : Math.max(0, capacity - activeCount);

  return {
    id: String(raw.id ?? ''),
    code: String(raw.code ?? ''),
    name: String(raw.name ?? ''),
    building: String(raw.building ?? ''),
    floor: String(raw.floor ?? ''),
    roomRange: String(raw.roomRange ?? ''),
    defaultHost: String(raw.defaultHost ?? ''),
    hostRole: String(raw.hostRole ?? ''),
    capacity,
    activeCount,
    availableSlots,
    waitMinutes: Number(raw.waitMinutes ?? 10) || 0,
    category: String(raw.category ?? 'judicial'),
  };
}

/**
 * Pure Gregorian-to-Jalali conversion matching System.Globalization.PersianCalendar
 */
export function gregorianToJalali(gy: number, gm: number, gd: number): {
  jy: number;
  jm: number;
  jd: number;
} {
  const g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days =
    355666 +
    365 * gy +
    Math.floor((gy2 + 3) / 4) -
    Math.floor((gy2 + 99) / 100) +
    Math.floor((gy2 + 399) / 400) +
    gd +
    g_d_m[gm - 1];
  let jy = -1595 + 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm =
    days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return { jy, jm, jd };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function getPersianDateTime(
  date: Date = new Date(),
  dateOnly = false
): string {
  const { jy, jm, jd } = gregorianToJalali(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate()
  );
  const datePart = `${jy}/${pad2(jm)}/${pad2(jd)}`;
  if (dateOnly) {
    return datePart;
  }
  return `${datePart} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(
    date.getSeconds()
  )}.${date.getMilliseconds()}`;
}

export function getTimeNow(date: Date = new Date()): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(
    date.getSeconds()
  )}`;
}

/**
 * Clean origin helper for /api/Kiosk/* endpoints
 */
export function normalizeApiBase(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  const raw = (config.kioskApiBase || '').trim();
  if (raw) {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    return withScheme.replace(/\/+$/, '');
  }
  const ip = extractServerIp(config.signalServer);
  return ip ? `http://${ip}` : 'http://192.168.2.250:8080';
}

/* ============================================================================
 * New /api/Kiosk/* Endpoint Builders (AllowAnonymous)
 * ============================================================================ */

export function buildKioskConfigUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Config`;
}

export function buildKioskBranchesUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Branches`;
}

export function buildKioskLivenessUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Liveness`;
}

export function buildKioskCompareUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>,
  autoOpenGate = true
): string {
  const gn = encodeURIComponent(config.gateNumber.trim());
  return `${normalizeApiBase(config)}/api/Kiosk/Compare?autoOpenGate=${autoOpenGate ? 'true' : 'false'}&gn=${gn}`;
}

export function buildKioskVerifyUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>,
  currentMadrak?: string
): string {
  const gn = encodeURIComponent(config.gateNumber.trim());
  const cmPart = currentMadrak ? `&cm=${encodeURIComponent(currentMadrak)}` : '';
  return `${normalizeApiBase(config)}/api/Kiosk/Verify?gn=${gn}${cmPart}`;
}

export function buildKioskPreRegisterUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/PreRegister`;
}

export function buildKioskQueueUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>,
  turnOrRecordId: string | number
): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Queue/${encodeURIComponent(String(turnOrRecordId).trim())}`;
}

export function buildKioskOpenGateUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  return `${normalizeApiBase(config)}/api/Kiosk/OpenGate?gateNumber=${encodeURIComponent(
    config.gateNumber.trim()
  )}`;
}

export function buildKioskHealthUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Health`;
}

export function buildKioskTrafficModeUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/api/Kiosk/TrafficMode?gateNumber=${gn}`;
}

export function buildKioskTrafficEntryUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string {
  return `${normalizeApiBase(config)}/api/Kiosk/TrafficEntry`;
}

export function normalizeTrafficModeValue(
  rawMode: unknown,
  modeCode?: unknown
): KioskTrafficMode {
  if (typeof rawMode === 'string') {
    const cleaned = rawMode.trim().toLowerCase();
    if (cleaned === 'fast_1' || cleaned === 'fast1' || cleaned === '1') return 'fast_1';
    if (cleaned === 'fast_2' || cleaned === 'fast2' || cleaned === '2') return 'fast_2';
    if (cleaned === 'normal' || cleaned === '0') return 'normal';
  }
  const code = Number(modeCode);
  if (code === 1) return 'fast_1';
  if (code === 2) return 'fast_2';
  return 'normal';
}

export function getTrafficModeDefaults(
  mode: KioskTrafficMode,
  gateNumber: string | number = 1
): KioskTrafficModeConfig {
  const gn = Number.parseInt(String(gateNumber), 10) || 1;
  if (mode === 'fast_1') {
    return {
      gateNumber: gn,
      kioskTrafficMode: 'fast_1',
      modeCode: 1,
      requiresIdCard: false,
      requiresFaceCapture: true,
      requiresFaceCompare: false,
      printsTurnTicket: true,
      opensGateImmediately: true,
    };
  }
  if (mode === 'fast_2') {
    return {
      gateNumber: gn,
      kioskTrafficMode: 'fast_2',
      modeCode: 2,
      requiresIdCard: false,
      requiresFaceCapture: false,
      requiresFaceCompare: false,
      printsTurnTicket: true,
      opensGateImmediately: true,
    };
  }
  return {
    gateNumber: gn,
    kioskTrafficMode: 'normal',
    modeCode: 0,
    requiresIdCard: true,
    requiresFaceCapture: true,
    requiresFaceCompare: true,
    printsTurnTicket: true,
    opensGateImmediately: true,
  };
}

export function normalizeTrafficModeResponse(
  raw: Record<string, unknown>,
  fallbackGateNumber: string | number = 1
): KioskTrafficModeConfig {
  const nested =
    raw.trafficMode && typeof raw.trafficMode === 'object' && !Array.isArray(raw.trafficMode)
      ? (raw.trafficMode as Record<string, unknown>)
      : raw.TrafficMode && typeof raw.TrafficMode === 'object' && !Array.isArray(raw.TrafficMode)
        ? (raw.TrafficMode as Record<string, unknown>)
        : undefined;
  const source = nested ?? raw;

  const rawMode =
    raw.kioskTrafficMode ??
    raw.KioskTrafficMode ??
    source.kioskTrafficMode ??
    source.KioskTrafficMode ??
    (typeof raw.trafficMode === 'string' ? raw.trafficMode : undefined) ??
    (typeof raw.TrafficMode === 'string' ? raw.TrafficMode : undefined);
  const rawCode = raw.modeCode ?? raw.ModeCode ?? source.modeCode ?? source.ModeCode;
  const mode = normalizeTrafficModeValue(rawMode, rawCode);
  const defaults = getTrafficModeDefaults(
    mode,
    Number(raw.gateNumber ?? raw.GateNumber ?? source.gateNumber ?? source.GateNumber ?? fallbackGateNumber) || 1
  );

  const reqIdCard = source.requiresIdCard ?? source.RequiresIdCard ?? raw.requiresIdCard ?? raw.RequiresIdCard;
  const reqFaceCap = source.requiresFaceCapture ?? source.RequiresFaceCapture ?? raw.requiresFaceCapture ?? raw.RequiresFaceCapture;
  const reqFaceCmp = source.requiresFaceCompare ?? source.RequiresFaceCompare ?? raw.requiresFaceCompare ?? raw.RequiresFaceCompare;
  const printsTicket = source.printsTurnTicket ?? source.PrintsTurnTicket ?? raw.printsTurnTicket ?? raw.PrintsTurnTicket;
  const opensGate = source.opensGateImmediately ?? source.OpensGateImmediately ?? raw.opensGateImmediately ?? raw.OpensGateImmediately;

  return {
    gateNumber: defaults.gateNumber,
    kioskTrafficMode: mode,
    modeCode: typeof rawCode === 'number' ? rawCode : defaults.modeCode,
    requiresIdCard: typeof reqIdCard === 'boolean' ? reqIdCard : defaults.requiresIdCard,
    requiresFaceCapture: typeof reqFaceCap === 'boolean' ? reqFaceCap : defaults.requiresFaceCapture,
    requiresFaceCompare: typeof reqFaceCmp === 'boolean' ? reqFaceCmp : defaults.requiresFaceCompare,
    printsTurnTicket: typeof printsTicket === 'boolean' ? printsTicket : defaults.printsTurnTicket,
    opensGateImmediately: typeof opensGate === 'boolean' ? opensGate : defaults.opensGateImmediately,
  };
}

export function getTrafficModeLabel(mode: KioskTrafficMode): string {
  switch (mode) {
    case 'fast_1':
      return 'تردد سریع ۱ (فقط عکس چهره)';
    case 'fast_2':
      return 'تردد سریع ۲ (دکمه دریافت شماره)';
    default:
      return 'تردد معمولی (چهره + کارت ملی)';
  }
}

export function buildTrafficEntryPayload(input: {
  gateNumber: string | number;
  deviceId: string;
  trafficMode: Exclude<KioskTrafficMode, 'normal'>;
  faceImageBase64?: string;
  faceFrameAddr?: string;
  livenessScore?: number;
}): KioskTrafficEntryPayload {
  const gn = Number.parseInt(String(input.gateNumber), 10) || 1;
  const deviceId = (input.deviceId || `kiosk-${gn}`).trim();

  if (input.trafficMode === 'fast_1') {
    const cleanBase64 = (input.faceImageBase64 || '').replace(/^data:image\/[a-z+]+;base64,/i, '');
    return {
      gateNumber: gn,
      deviceId,
      trafficMode: 'fast_1',
      faceImageBase64: cleanBase64,
      faceFrameAddr: input.faceFrameAddr || `/Data/kiosk/${gn}/face.jpg`,
      livenessScore:
        typeof input.livenessScore === 'number' && Number.isFinite(input.livenessScore)
          ? Math.round(input.livenessScore * 100) / 100
          : 0.98,
    };
  }

  return {
    gateNumber: gn,
    deviceId,
    trafficMode: 'fast_2',
  };
}

export function parseTrafficEntryResponse(
  raw: Record<string, unknown>
): KioskTrafficEntryResponse {
  const mode = normalizeTrafficModeValue(raw.trafficMode ?? raw.TrafficMode);
  const entryId = Number(raw.entryId ?? raw.EntryId ?? raw.turnNumber ?? raw.TurnNumber ?? 0) || 0;
  const turnNumber = Number(raw.turnNumber ?? raw.TurnNumber ?? entryId) || entryId;
  return {
    ok: Boolean(raw.ok ?? true),
    entryId,
    turnNumber,
    trackingCode: String(raw.trackingCode ?? raw.TrackingCode ?? (turnNumber ? `TURN-${turnNumber}` : '')),
    trafficMode: mode,
    shouldPrintTicket: Boolean(raw.shouldPrintTicket ?? raw.ShouldPrintTicket ?? true),
    shouldOpenGate: Boolean(raw.shouldOpenGate ?? raw.ShouldOpenGate ?? true),
    relayIp: raw.relayIp ?? raw.RelayIp ? String(raw.relayIp ?? raw.RelayIp) : undefined,
    relayNum:
      raw.relayNum !== undefined || raw.RelayNum !== undefined
        ? Number(raw.relayNum ?? raw.RelayNum)
        : undefined,
    printedAt: raw.printedAt ?? raw.PrintedAt ? String(raw.printedAt ?? raw.PrintedAt) : undefined,
    message: raw.message ? String(raw.message) : undefined,
  };
}

/* ============================================================================
 * Legacy + Active Mode Endpoint Builders
 * ============================================================================ */

/**
 * Mirrors Root.sendToServer URI construction:
 * - Legacy mode: `${config.serverPath}?gn=${config.gateNumber}&cm=${currentMadrak}`
 * - Kiosk v2 mode: `${kioskApiBase}/api/Kiosk/Verify?gn=${config.gateNumber}&cm=${currentMadrak}`
 */
export function buildUploadUrl(
  config: Pick<GateConfig, 'serverPath' | 'gateNumber'> & Partial<Pick<GateConfig, 'apiMode' | 'kioskApiBase' | 'signalServer'>>,
  currentMadrak: string
): string {
  if (config.apiMode === 'kiosk_v2') {
    return buildKioskVerifyUrl(
      {
        kioskApiBase: config.kioskApiBase || '',
        signalServer: config.signalServer || '',
        gateNumber: config.gateNumber,
      },
      currentMadrak
    );
  }
  const base = config.serverPath.trim();
  return `${base}?gn=${encodeURIComponent(config.gateNumber.trim())}&cm=${encodeURIComponent(
    currentMadrak
  )}`;
}

/**
 * Mirrors Root.OpenGate + /api/Kiosk/OpenGate:
 * - openGateLocal = true -> gateRelayAddress (GET)
 * - openGateLocal = false && apiMode === 'kiosk_v2' -> POST /api/Kiosk/OpenGate?gateNumber={gateNumber}
 * - openGateLocal = false && legacy -> GET serverRelayAddress + gateNumber
 */
export function buildOpenGateUrl(
  config: Pick<GateConfig, 'openGateLocal' | 'gateRelayAddress' | 'serverRelayAddress' | 'gateNumber'> &
    Partial<Pick<GateConfig, 'apiMode' | 'kioskApiBase' | 'signalServer'>>
): string {
  if (config.openGateLocal) {
    return config.gateRelayAddress.trim();
  }
  if (config.apiMode === 'kiosk_v2') {
    return buildKioskOpenGateUrl({
      kioskApiBase: config.kioskApiBase || '',
      signalServer: config.signalServer || '',
      gateNumber: config.gateNumber,
    });
  }
  return `${config.serverRelayAddress.trim()}${config.gateNumber.trim()}`;
}

export function extractServerIp(signalServer: string): string {
  return (signalServer || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/message\/?$/i, '')
    .trim();
}

export function buildDerivedConfigFromIp(
  current: GateConfig,
  ip: string,
  gateNumber: string,
  printerName: string,
  faceCameraIndex: number,
  madrakCameraIndex: number
): GateConfig {
  const cleanIp = ip.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return {
    ...current,
    kioskApiBase: `http://${cleanIp}`,
    signalServer: `http://${cleanIp}/message`,
    serverPath: `http://${cleanIp}/ImageUpload/upload`,
    serverRelayAddress: `http://${cleanIp}/Device/OpenGate?gateNumber=`,
    gateNumber: gateNumber.trim(),
    printerName: printerName.trim() || current.printerName,
    faceCameraIndex,
    madrakCameraIndex,
  };
}

export function normalizeRotation(raw: string | number): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.trunc(raw) : 0;
  }
  const cleaned = raw.trim().replace(/−/g, '-');
  if (!cleaned) return 0;
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function isFrameCorrupted(
  meanBrightness: number,
  threshold = 10
): boolean {
  return meanBrightness < threshold;
}

export function isFaceCentered(
  faceRect: FaceRect,
  frameWidth: number,
  frameHeight: number,
  tolerance: number
): boolean {
  const frameCenterX = frameWidth / 2;
  const frameCenterY = frameHeight / 2;
  const faceCenterX = faceRect.x + faceRect.width / 2;
  const faceCenterY = faceRect.y + faceRect.height / 2;
  return (
    Math.abs(faceCenterX - frameCenterX) < tolerance &&
    Math.abs(faceCenterY - frameCenterY) < tolerance
  );
}

export function selectSharpestFrame<T extends { sharpness: number }>(
  frames: T[]
): { index: number; best: T } | null {
  if (frames.length === 0) return null;
  let maxIndex = 0;
  let maxScore = frames[0].sharpness;
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].sharpness > maxScore) {
      maxScore = frames[i].sharpness;
      maxIndex = i;
    }
  }
  return { index: maxIndex, best: frames[maxIndex] };
}

export function classifyDocumentSignature(
  sig: number,
  cov: number
): MadrakType {
  if (sig < 15 && cov < 0.05) return 'Background';
  if (sig > 40 && cov > 0.2) return 'Cart';
  if (sig > 40 && cov >= 0.05 && cov <= 0.2) return 'Doc';
  return 'Unknown';
}

/**
 * Mirrors FaceSimilarityService histogram cosine similarity (0..1)
 * to ensure captured frames are genuinely live and consistent rather than frozen/blank.
 */
export function computeFrameHistogramSimilarity(
  histA: number[],
  histB: number[]
): number {
  const len = Math.min(histA.length, histB.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const a = histA[i];
    const b = histB[i];
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

/**
 * Mirrors ImageMatcher structural/edge-density verification for document templates.
 */
export function matchDocumentLayoutFeatures(
  edgeSharpness: number,
  colorCoverage: number
): { matched: boolean; score: number } {
  const sharpnessNorm = Math.min(1, Math.max(0, edgeSharpness / 35));
  const covNorm = Math.min(1, Math.max(0, colorCoverage / 0.25));
  const score = Math.round((sharpnessNorm * 0.65 + covNorm * 0.35) * 100) / 100;
  return {
    matched: score >= 0.4,
    score,
  };
}

/**
 * Prevents `_sending` / `madrakHasFrame` deadlocks by validating exact 2-face + 2-doc
 * payload completeness before setting upload locks.
 */
export function validateBiometricPackageInputs(input: {
  faceFullDataUrl: string;
  faceCropDataUrl: string;
  docCrops: string[]; // Must have exact length 2: [docFull, docCrop]
}): { valid: boolean; resetMadrakLock: boolean; error?: string } {
  if (!input.faceFullDataUrl || !input.faceCropDataUrl) {
    return {
      valid: false,
      resetMadrakLock: true,
      error: 'تصاویر چهره کامل نیست؛ پرچم ارسال و فریم مدرک بازنشانی شد.',
    };
  }
  if (input.docCrops.length !== 2 || !input.docCrops[0] || !input.docCrops[1]) {
    return {
      valid: false,
      resetMadrakLock: true,
      error: 'تعداد تصاویر مدرک باید دقیقاً ۲ عدد (کامل و برش چهره) باشد؛ قفل مدرک آزاد شد.',
    };
  }
  return { valid: true, resetMadrakLock: false };
}

/**
 * Ensures OpenGate failures never falsely present a green "Enter / Gate Opened" screen.
 */
export function decideOpenGateTransition(params: {
  verifyApproved: boolean;
  gateOpenedByServer?: boolean;
  relayAttemptedOk: boolean;
  relayError?: string;
}): {
  allowEnterMessage: boolean;
  relayState: 'opened' | 'failed';
  alertGuard: boolean;
  userMessage: string;
} {
  if (!params.verifyApproved) {
    return {
      allowEnterMessage: false,
      relayState: 'failed',
      alertGuard: false,
      userMessage: 'احراز هویت تائید نشد',
    };
  }
  const opened = Boolean(params.gateOpenedByServer) || params.relayAttemptedOk;
  if (opened) {
    return {
      allowEnterMessage: true,
      relayState: 'opened',
      alertGuard: false,
      userMessage: 'درب گیت باز شد · لطفاً عبور کنید',
    };
  }
  return {
    allowEnterMessage: false,
    relayState: 'failed',
    alertGuard: true,
    userMessage:
      params.relayError ||
      'هویت تائید شد اما رله درب گیت پاسخ نداد — بازگشایی دستی توسط راهنما لازم است',
  };
}

/**
 * Guarantees PrintAppointment errors remain isolated from server verification and never block OpenGate.
 */
export function decidePrintIsolation(params: {
  printOk: boolean;
  printError?: string;
}): {
  shouldStillOpenGate: boolean;
  showNetworkError: boolean;
  printerWarning?: string;
} {
  if (params.printOk) {
    return {
      shouldStillOpenGate: true,
      showNetworkError: false,
    };
  }
  return {
    shouldStillOpenGate: true,
    showNetworkError: false,
    printerWarning:
      params.printError ||
      'خطا در چاپگر/Spooler — شماره نوبت روی صفحه ثبت شد و گیت بازگشایی می‌شود.',
  };
}

/**
 * Unified response parser supporting BOTH:
 * 1) New POST /api/Kiosk/Verify JSON ({ ok, matched, turnNumber, entryId, queueRecordId, livenessLabel, livenessScore, compareScore, minCompareScore, gateOpened, message, queueRecord })
 * 2) Legacy POST /ImageUpload/upload JSON ({ message, id })
 */
export function parseVerificationResponse(rawText: string): VerificationResult {
  let parsed: Record<string, unknown> | null = null;
  try {
    const obj = JSON.parse(rawText);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      parsed = obj as Record<string, unknown>;
    }
  } catch {
    return {
      kind: 'invalid_json',
      rawMessage: rawText,
      displayMessage: 'پاسخ سرور نامعتبر است',
      ticketNumber: '',
    };
  }

  if (!parsed) {
    return {
      kind: 'invalid_json',
      rawMessage: rawText,
      displayMessage: 'پاسخ سرور نامعتبر است',
      ticketNumber: '',
    };
  }

  // Detect new /api/Kiosk/Verify schema (has `matched` boolean or `turnNumber` / `entryId`)
  const isV2 =
    typeof parsed.matched === 'boolean' ||
    parsed.turnNumber !== undefined ||
    parsed.entryId !== undefined;

  const msg = parsed.message !== undefined && parsed.message !== null ? String(parsed.message) : '';

  if (isV2) {
    const matched = Boolean(parsed.matched);
    const livenessLabel =
      parsed.livenessLabel !== undefined ? String(parsed.livenessLabel) : undefined;
    const livenessScore =
      typeof parsed.livenessScore === 'number' ? parsed.livenessScore : undefined;
    const compareScore =
      typeof parsed.compareScore === 'number' ? parsed.compareScore : undefined;
    const minCompareScore =
      typeof parsed.minCompareScore === 'number' ? parsed.minCompareScore : undefined;
    const entryId =
      typeof parsed.entryId === 'number' ? parsed.entryId : undefined;
    const nestedQueue =
      parsed.queueRecord && typeof parsed.queueRecord === 'object'
        ? (parsed.queueRecord as Record<string, unknown>)
        : undefined;
    const queueRecordIdRaw =
      parsed.queueRecordId ?? nestedQueue?.id ?? nestedQueue?.recordId;
    const queueRecordId =
      queueRecordIdRaw !== undefined && queueRecordIdRaw !== null
        ? String(queueRecordIdRaw)
        : undefined;
    const normalizedQueueRecord = nestedQueue
      ? ({
          ...nestedQueue,
          id: String(nestedQueue.id ?? nestedQueue.recordId ?? queueRecordId ?? ''),
        } as VerificationResult['queueRecord'])
      : undefined;
    const gateOpened =
      typeof parsed.gateOpened === 'boolean' ? parsed.gateOpened : undefined;
    const turnNumberRaw =
      parsed.turnNumber !== undefined && parsed.turnNumber !== null
        ? String(parsed.turnNumber).replace(/\{/g, '').replace(/\}/g, '').trim()
        : '';

    if (matched) {
      return {
        kind: 'approved',
        rawMessage: msg || 'تائید شد',
        displayMessage: 'لطفا وارد شوید و منتظر اعلام نوبت بمانید',
        ticketNumber: turnNumberRaw,
        entryId,
        queueRecordId,
        livenessLabel,
        livenessScore,
        compareScore,
        minCompareScore,
        gateOpened,
        queueRecord: normalizedQueueRecord,
      };
    }

    const isLivenessFail =
      msg.includes('زنده یا واقعی') ||
      (livenessLabel !== undefined &&
        livenessLabel.toLowerCase() !== 'real' &&
        livenessLabel.toLowerCase() !== 'live');

    if (isLivenessFail) {
      return {
        kind: 'liveness_fail',
        rawMessage: msg,
        displayMessage: 'عدم تشخیص چهره زنده یا واقعی',
        ticketNumber: '',
        livenessLabel,
        livenessScore,
        compareScore,
        minCompareScore,
        gateOpened: false,
      };
    }

    return {
      kind: 'mismatch_fail',
      rawMessage: msg,
      displayMessage: 'عدم تطابق چهره و تصویر مدرک',
      ticketNumber: '',
      livenessLabel,
      livenessScore,
      compareScore,
      minCompareScore,
      gateOpened: false,
    };
  }

  // Legacy /ImageUpload/upload schema
  if (parsed.message === undefined || parsed.message === null) {
    return {
      kind: 'invalid_json',
      rawMessage: rawText,
      displayMessage: 'پاسخ سرور نامعتبر است',
      ticketNumber: '',
    };
  }

  if (msg.includes('تائید') || msg.includes('تایید')) {
    const rawId = parsed.id !== undefined && parsed.id !== null ? String(parsed.id) : '';
    const nobat = rawId.replace(/\{/g, '').replace(/\}/g, '').trim();
    return {
      kind: 'approved',
      rawMessage: msg,
      displayMessage: 'لطفا وارد شوید و منتظر اعلام نوبت بمانید',
      ticketNumber: nobat,
    };
  }

  if (msg.includes('زنده یا واقعی')) {
    return {
      kind: 'liveness_fail',
      rawMessage: msg,
      displayMessage: 'عدم تشخیص چهره زنده یا واقعی',
      ticketNumber: '',
    };
  }

  return {
    kind: 'mismatch_fail',
    rawMessage: msg,
    displayMessage: 'عدم تطابق چهره و تصویر مدرک',
    ticketNumber: '',
  };
}

/**
 * Validates and normalizes POST /api/Kiosk/PreRegister JSON payload
 */
export function buildPreRegisterPayload(input: {
  entryId: number;
  turnNumber: number;
  gateNumber: number;
  departmentId: string;
  nationalId: string;
  fullName: string;
  phone: string;
  visitPurpose: string;
  companions: KioskCompanion[];
}): { payload: PreRegisterPayload | null; error?: string } {
  const departmentId = input.departmentId.trim();
  if (!departmentId) {
    return { payload: null, error: 'لطفاً شعبه یا مرکز مقصد را انتخاب کنید.' };
  }

  const cleanedCompanions: KioskCompanion[] = input.companions
    .map((c) => ({
      fullName: c.fullName.trim(),
      nationalId: c.nationalId.trim(),
      phone: c.phone.trim(),
      relation: c.relation.trim(),
      description: c.description.trim(),
    }))
    .filter((c) => c.fullName.length > 0 || c.nationalId.length > 0);

  return {
    payload: {
      entryId: Number(input.entryId) || 0,
      turnNumber: Number(input.turnNumber) || 0,
      gateNumber: Number(input.gateNumber) || 1,
      departmentId,
      nationalId: input.nationalId.trim(),
      fullName: input.fullName.trim(),
      phone: input.phone.trim(),
      visitPurpose: input.visitPurpose.trim(),
      companions: cleanedCompanions,
    },
  };
}

export function isConfigValid(config: GateConfig): boolean {
  return (
    Boolean(config.signalServer.trim()) &&
    Boolean(config.gateNumber.trim()) &&
    Boolean(config.gateRelayAddress.trim())
  );
}

/**
 * Pure hash route parser so dedicated kiosk terminals boot directly into:
 * - #kiosk-express (Automatic Entry / Fast Traffic Modes)
 * - #kiosk-branch  (Automatic Entry + Touch Branch Destination Selection)
 */
export function parseViewFromHash(hash: string): ActiveView {
  const clean = (hash || '').replace(/^#\/?/, '').trim().toLowerCase();
  if (clean === 'kiosk-branch' || clean === 'branch') return 'kiosk_branch';
  return 'kiosk_express';
}

export function viewToHash(view: ActiveView): string {
  switch (view) {
    case 'kiosk_branch':
      return '#kiosk-branch';
    case 'kiosk_express':
    default:
      return '#kiosk-express';
  }
}

/**
 * Builds anonymous companion placeholders for touch-only kiosks (no keyboard attached).
 */
export function buildTouchCompanions(count: number): KioskCompanion[] {
  const safeCount = Math.max(0, Math.min(6, Math.trunc(count)));
  return Array.from({ length: safeCount }, (_, idx) => ({
    fullName: `همراه ${toPersianNumbers(idx + 1)}`,
    nationalId: '',
    phone: '',
    relation: 'همراه',
    description: 'ثبت لمسی در کیوسک',
  }));
}

const BRANCH_PALETTE: Omit<BranchVisualMeta, 'number'>[] = [
  {
    colorName: 'آبی',
    accentHex: '#38BDF8',
    badgeBgClass: 'bg-sky-500 text-slate-950',
    borderClass: 'border-sky-500/45 hover:border-sky-400',
    textClass: 'text-sky-300',
    iconKey: 'scale',
  },
  {
    colorName: 'سبز',
    accentHex: '#34D399',
    badgeBgClass: 'bg-emerald-500 text-slate-950',
    borderClass: 'border-emerald-500/45 hover:border-emerald-400',
    textClass: 'text-emerald-300',
    iconKey: 'file',
  },
  {
    colorName: 'زرد',
    accentHex: '#FBBF24',
    badgeBgClass: 'bg-amber-400 text-slate-950',
    borderClass: 'border-amber-400/50 hover:border-amber-300',
    textClass: 'text-amber-300',
    iconKey: 'gavel',
  },
  {
    colorName: 'بنفش',
    accentHex: '#C084FC',
    badgeBgClass: 'bg-purple-400 text-slate-950',
    borderClass: 'border-purple-400/45 hover:border-purple-300',
    textClass: 'text-purple-300',
    iconKey: 'clipboard',
  },
  {
    colorName: 'نارنجی',
    accentHex: '#FB923C',
    badgeBgClass: 'bg-orange-400 text-slate-950',
    borderClass: 'border-orange-400/45 hover:border-orange-300',
    textClass: 'text-orange-300',
    iconKey: 'shield',
  },
  {
    colorName: 'فیروزه‌ای',
    accentHex: '#2DD4BF',
    badgeBgClass: 'bg-teal-400 text-slate-950',
    borderClass: 'border-teal-400/45 hover:border-teal-300',
    textClass: 'text-teal-300',
    iconKey: 'heart',
  },
];

/**
 * Deterministic number, color, and icon assignment for branches so elderly / low-literacy
 * visitors can match numbers and colors between kiosk screen, thermal receipt, and hallway signs.
 */
export function getBranchVisualMeta(index: number): BranchVisualMeta {
  const safeIndex = Math.max(0, Math.trunc(index));
  const palette = BRANCH_PALETTE[safeIndex % BRANCH_PALETTE.length];
  return {
    ...palette,
    number: safeIndex + 1,
  };
}

/**
 * Normalizes any National ID card placement orientation (0°, 90°, 180°, 270°, tilted)
 * so upright portrait extraction succeeds regardless of how the card was placed in the tray.
 */
export function autoNormalizeCardAngle(detectedDeg: number): number {
  const mod = ((Math.round(detectedDeg / 90) * 90) % 360 + 360) % 360;
  return mod === 0 ? 0 : (360 - mod) % 360;
}

/**
 * Determines whether automatic guard/assistant alert should be sent via SignalR.
 */
export function shouldAutoTriggerGuardAlert(params: {
  consecutiveFailures: number;
  idleSecondsInStage: number;
  maxPatienceSeconds?: number;
}): boolean {
  if (params.consecutiveFailures >= 2) return true;
  if (
    typeof params.maxPatienceSeconds === 'number' &&
    params.idleSecondsInStage >= params.maxPatienceSeconds
  ) {
    return true;
  }
  return false;
}

/**
 * Protects shaky hands from accidental double-taps on touchscreens.
 */
export function isTouchDebounced(
  lastTapMs: number,
  nowMs: number,
  cooldownMs = 650
): boolean {
  return nowMs - lastTapMs < cooldownMs;
}

export function generateAppConfigXml(config: GateConfig): string {
  const esc = (val: string | number | boolean) =>
    String(val)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  return `<?xml version="1.0" encoding="utf-8" ?>
<configuration>
\t<appSettings>
\t\t<add key="kioskApiBase" value="${esc(config.kioskApiBase)}"/>
\t\t<add key="serverPath" value="${esc(config.serverPath)}"/>
\t\t<add key="signalServer" value="${esc(config.signalServer)}"/>
\t\t<add key="gateNumber" value="${esc(config.gateNumber)}"/>
\t\t<add key="serverRelayAddress" value="${esc(config.serverRelayAddress)}"/>
\t\t<add key="face_center_threshold" value="${esc(config.faceCenterThreshold)}"/>
\t\t<add key="face_camera_index" value="${esc(config.faceCameraIndex)}"/>
\t\t<add key="madrak_camera_index" value="${esc(config.madrakCameraIndex)}"/>
\t\t<add key="openGateLocal" value="${esc(config.openGateLocal)}"/>
\t\t<add key="gateRelayAddress" value="${esc(config.gateRelayAddress)}"/>
\t\t<add key="branchName" value="${esc(config.branchName)}"/>
\t\t<add key="faceCameraRotation" value="${esc(config.faceCameraRotation)}"/>
\t\t<add key="madrakCameraRotationCart" value="${esc(config.madrakCameraRotationCart)}"/>
\t\t<add key="madrakCameraRotationDocs" value="${esc(config.madrakCameraRotationDocs)}"/>
\t\t<add key="trafficMode" value="${esc(config.trafficMode || 'normal')}"/>
\t\t<add key="syncTrafficModeFromServer" value="${esc(config.syncTrafficModeFromServer ?? true)}"/>
\t</appSettings>
</configuration>`;
}

export interface KioskLaunchOptions {
  kioskMode: boolean;
  fullscreenRequested: boolean;
  gateNumber?: string;
  trafficMode?: KioskTrafficMode;
  backendUrl?: string;
  executionMode?: 'live' | 'simulation';
  entryMode?: ActiveView;
}

/**
 * Parses URL query parameters supplied by the Windows Startup / Edge Kiosk launcher
 * e.g. ?kiosk=1&fullscreen=1&gate=2&mode=fast_2&live=1&server=http://192.168.2.250:8080&branch=1
 */
export function parseKioskLaunchOptions(search: string): KioskLaunchOptions {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const flag = (key: string) => {
    const v = params.get(key)?.trim().toLowerCase();
    return v === '1' || v === 'true' || v === 'yes';
  };

  const kioskMode = flag('kiosk') || flag('autostart');
  const fullscreenRequested = flag('fullscreen') || kioskMode;

  const rawGate = params.get('gate')?.trim();
  const gateNumber = rawGate && /^\d{1,3}$/.test(rawGate) ? rawGate : undefined;

  const rawMode = params.get('mode')?.trim().toLowerCase();
  const trafficMode: KioskTrafficMode | undefined =
    rawMode === 'normal' || rawMode === 'fast_1' || rawMode === 'fast_2'
      ? rawMode
      : undefined;

  const rawServer = params.get('server')?.trim();
  let backendUrl: string | undefined;
  if (rawServer) {
    try {
      const parsed = new URL(rawServer);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        backendUrl = rawServer.replace(/\/+$/, '');
      }
    } catch {
      // Ignore malformed server override
    }
  }

  let executionMode: 'live' | 'simulation' | undefined;
  if (flag('live')) {
    executionMode = 'live';
  } else if (flag('sim') || flag('simulation')) {
    executionMode = 'simulation';
  }

  let entryMode: ActiveView | undefined;
  const rawEntry = params.get('entry')?.trim().toLowerCase();
  if (flag('branch') || rawEntry === 'branch') {
    entryMode = 'kiosk_branch';
  } else if (flag('express') || rawEntry === 'express') {
    entryMode = 'kiosk_express';
  }

  return {
    kioskMode,
    fullscreenRequested,
    gateNumber,
    trafficMode,
    backendUrl,
    executionMode,
    entryMode,
  };
}

export interface RuntimeServiceOverrides {
  backendUrl?: string;
  kioskApiBase?: string;
  serverPath?: string;
  signalServer?: string;
  serverRelayAddress?: string;
  gateNumber?: string;
  gateNumberSource?: 'env' | 'kiosk-service.config.json' | 'App.config' | 'default';
  legacyConfigLoaded?: boolean;
  legacyConfigPath?: string;
  apiMode?: 'kiosk_v2' | 'legacy';
  faceCenterThreshold?: number;
  faceCameraIndex?: number;
  madrakCameraIndex?: number;
  faceCameraRotation?: number;
  madrakCameraRotationCart?: number;
  madrakCameraRotationDocs?: number;
  branchName?: string;
  printerName?: string;
  trafficMode?: KioskTrafficMode;
  syncTrafficModeFromServer?: boolean;
  entryMode?: 'express' | 'branch';
  executionMode?: 'live' | 'simulation';
  openGateLocal?: boolean;
  gateRelayAddress?: string;
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extractHttpOrigin(urlRaw?: string): string | undefined {
  if (!urlRaw) return undefined;
  try {
    const parsed = new URL(urlRaw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    // Ignore invalid URL
  }
  return undefined;
}

/**
 * Parses the old WinForms Dadban `App.config` (<configuration><appSettings><add key="..." value="..."/></appSettings></configuration>).
 * Also derives `kioskApiBase` automatically from `serverPath` / `signalServer` / `serverRelayAddress` when older App.config files omit it.
 */
export function parseAppConfigXml(xmlContent: string): RuntimeServiceOverrides {
  const settings = new Map<string, string>();
  const addTagRegex = /<add\b([^>]*?)\/?>/gi;
  let tagMatch: RegExpExecArray | null;

  while ((tagMatch = addTagRegex.exec(xmlContent)) !== null) {
    const attrs = tagMatch[1];
    const keyMatch = /\bkey\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const valMatch = /\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (!keyMatch || !valMatch) continue;
    const key = decodeXmlEntities((keyMatch[1] ?? keyMatch[2] ?? '').trim());
    const value = decodeXmlEntities((valMatch[1] ?? valMatch[2] ?? '').trim());
    if (key) {
      settings.set(key.toLowerCase(), value);
    }
  }

  const get = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = settings.get(k.toLowerCase());
      if (v !== undefined && v !== '') return v;
    }
    return undefined;
  };

  const parseBool = (val?: string): boolean | undefined => {
    if (val === undefined) return undefined;
    const norm = val.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
    return undefined;
  };

  const parseIntStrict = (val?: string): number | undefined => {
    if (val === undefined) return undefined;
    const cleaned = val.trim().replace(/−/g, '-');
    const n = Number.parseInt(cleaned, 10);
    return Number.isNaN(n) ? undefined : n;
  };

  const serverPath = get('serverPath', 'ServerPath');
  const signalServer = get('signalServer', 'SignalServer');
  const serverRelayAddress = get('serverRelayAddress', 'ServerRelayAddress');
  const explicitBase = get('kioskApiBase', 'KioskApiBase', 'apiBase');
  const derivedOrigin =
    extractHttpOrigin(explicitBase) ||
    extractHttpOrigin(serverPath) ||
    extractHttpOrigin(signalServer) ||
    extractHttpOrigin(serverRelayAddress);

  const rawTraffic = get('trafficMode', 'kioskTrafficMode')?.toLowerCase();
  const trafficMode: KioskTrafficMode | undefined =
    rawTraffic === 'normal' || rawTraffic === 'fast_1' || rawTraffic === 'fast_2'
      ? rawTraffic
      : undefined;

  const rawApiMode = get('apiMode')?.toLowerCase();
  const apiMode: 'kiosk_v2' | 'legacy' | undefined =
    rawApiMode === 'kiosk_v2' || rawApiMode === 'legacy' ? rawApiMode : undefined;

  const rawEntry = get('entryMode')?.toLowerCase();
  const entryMode: 'express' | 'branch' | undefined =
    rawEntry === 'express' || rawEntry === 'branch' ? rawEntry : undefined;

  const out: RuntimeServiceOverrides = {};
  if (derivedOrigin) {
    out.backendUrl = derivedOrigin;
    out.kioskApiBase = explicitBase ? explicitBase.replace(/\/+$/, '') : derivedOrigin;
  }
  if (serverPath) out.serverPath = serverPath;
  if (signalServer) out.signalServer = signalServer;
  if (serverRelayAddress) out.serverRelayAddress = serverRelayAddress;

  const gateNumber = get('gateNumber', 'GateNumber', 'gn');
  if (gateNumber) out.gateNumber = gateNumber;

  const faceCenterThreshold = parseIntStrict(get('face_center_threshold', 'faceCenterThreshold'));
  if (faceCenterThreshold !== undefined) out.faceCenterThreshold = faceCenterThreshold;

  const faceCameraIndex = parseIntStrict(get('face_camera_index', 'faceCameraIndex'));
  if (faceCameraIndex !== undefined) out.faceCameraIndex = faceCameraIndex;

  const madrakCameraIndex = parseIntStrict(get('madrak_camera_index', 'madrakCameraIndex'));
  if (madrakCameraIndex !== undefined) out.madrakCameraIndex = madrakCameraIndex;

  const openGateLocal = parseBool(get('openGateLocal', 'OpenGateLocal'));
  if (openGateLocal !== undefined) out.openGateLocal = openGateLocal;

  const gateRelayAddress = get('gateRelayAddress', 'GateRelayAddress');
  if (gateRelayAddress) out.gateRelayAddress = gateRelayAddress;

  const branchName = get('branchName', 'BranchName');
  if (branchName) out.branchName = branchName;

  const printerName = get('printerName', 'PrinterName');
  if (printerName) out.printerName = printerName;

  const faceCameraRotation = parseIntStrict(get('faceCameraRotation'));
  if (faceCameraRotation !== undefined) out.faceCameraRotation = faceCameraRotation;

  const madrakCameraRotationCart = parseIntStrict(get('madrakCameraRotationCart'));
  if (madrakCameraRotationCart !== undefined) {
    out.madrakCameraRotationCart = madrakCameraRotationCart;
  }

  const madrakCameraRotationDocs = parseIntStrict(get('madrakCameraRotationDocs'));
  if (madrakCameraRotationDocs !== undefined) {
    out.madrakCameraRotationDocs = madrakCameraRotationDocs;
  }

  if (trafficMode) out.trafficMode = trafficMode;
  const syncTraffic = parseBool(get('syncTrafficModeFromServer'));
  if (syncTraffic !== undefined) out.syncTrafficModeFromServer = syncTraffic;
  if (apiMode) out.apiMode = apiMode;
  if (entryMode) out.entryMode = entryMode;

  return out;
}

/**
 * Parses KEY=VALUE pairs from a `.env` file content (supports quotes, inline `#` comments, and `export`).
 */
export function parseEnvFileVars(envContent: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const rawLine of envContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim().replace(/^export\s+/i, '');
    let val = line.slice(eqIdx + 1).trim();
    if (val.startsWith('"') || val.startsWith("'")) {
      const quote = val[0];
      const closeIdx = val.indexOf(quote, 1);
      val = closeIdx > 0 ? val.slice(1, closeIdx).trim() : val.slice(1).trim();
    } else {
      const hashIdx = val.indexOf('#');
      if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
    }
    if (key && val !== '') {
      vars[key.toUpperCase()] = val;
    }
  }
  return vars;
}

/**
 * Extracts `gateNumber` from a `.env` file content, checking `GATE_NUMBER`,
 * `DADBAN_GATE_NUMBER`, and `VITE_GATE_NUMBER` in priority order.
 */
export function parseEnvGateNumber(envContent: string): string | undefined {
  const vars = parseEnvFileVars(envContent);
  for (const candidate of ['GATE_NUMBER', 'DADBAN_GATE_NUMBER', 'VITE_GATE_NUMBER']) {
    const found = vars[candidate];
    if (found) return found;
  }
  return undefined;
}

/**
 * Parses all Dadban Kiosk & Windows Service configuration fields from a `.env` file.
 */
export function parseEnvRuntimeOverrides(
  envContentOrRecord: string | Record<string, string | undefined>
): RuntimeServiceOverrides & { port?: number } {
  const vars: Record<string, string | undefined> =
    typeof envContentOrRecord === 'string'
      ? parseEnvFileVars(envContentOrRecord)
      : Object.fromEntries(
          Object.entries(envContentOrRecord).map(([k, v]) => [k.toUpperCase(), v])
        );

  const get = (...keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = vars[k.toUpperCase()]?.trim();
      if (v) return v;
    }
    return undefined;
  };

  const parseBool = (val?: string): boolean | undefined => {
    if (!val) return undefined;
    const norm = val.toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
    return undefined;
  };

  const parseIntVal = (val?: string): number | undefined => {
    if (!val) return undefined;
    const n = Number.parseInt(val.replace(/−/g, '-'), 10);
    return Number.isNaN(n) ? undefined : n;
  };

  const out: RuntimeServiceOverrides & { port?: number } = {};

  const port = parseIntVal(get('PORT'));
  if (port !== undefined && port > 0 && port <= 65535) out.port = port;

  const gateNumber = get('GATE_NUMBER', 'DADBAN_GATE_NUMBER', 'VITE_GATE_NUMBER');
  if (gateNumber) out.gateNumber = gateNumber;

  const apiBase = get('KIOSK_API_BASE', 'DADBAN_BACKEND_URL', 'BACKEND_URL');
  if (apiBase) {
    const clean = apiBase.replace(/\/+$/, '');
    out.kioskApiBase = clean;
    out.backendUrl = clean;
  }

  const serverPath = get('SERVER_PATH');
  if (serverPath) out.serverPath = serverPath;

  const signalServer = get('SIGNAL_SERVER');
  if (signalServer) out.signalServer = signalServer;

  const serverRelayAddress = get('SERVER_RELAY_ADDRESS');
  if (serverRelayAddress) out.serverRelayAddress = serverRelayAddress;

  const apiMode = get('API_MODE')?.toLowerCase();
  if (apiMode === 'kiosk_v2' || apiMode === 'legacy') out.apiMode = apiMode;

  const executionMode = get('EXECUTION_MODE', 'DADBAN_EXECUTION_MODE')?.toLowerCase();
  if (executionMode === 'live' || executionMode === 'simulation') {
    out.executionMode = executionMode;
  }

  const openGateLocal = parseBool(get('OPEN_GATE_LOCAL'));
  if (openGateLocal !== undefined) out.openGateLocal = openGateLocal;

  const gateRelayAddress = get('GATE_RELAY_ADDRESS', 'DADBAN_GATE_RELAY');
  if (gateRelayAddress) out.gateRelayAddress = gateRelayAddress;

  const branchName = get('BRANCH_NAME', 'DADBAN_BRANCH_NAME');
  if (branchName) out.branchName = branchName;

  const printerName = get('PRINTER_NAME', 'DADBAN_PRINTER_NAME');
  if (printerName) out.printerName = printerName;

  const faceCenterThreshold = parseIntVal(get('FACE_CENTER_THRESHOLD'));
  if (faceCenterThreshold !== undefined) out.faceCenterThreshold = faceCenterThreshold;

  const faceCameraIndex = parseIntVal(get('FACE_CAMERA_INDEX'));
  if (faceCameraIndex !== undefined) out.faceCameraIndex = faceCameraIndex;

  const madrakCameraIndex = parseIntVal(get('MADRAK_CAMERA_INDEX'));
  if (madrakCameraIndex !== undefined) out.madrakCameraIndex = madrakCameraIndex;

  const faceCameraRotation = parseIntVal(get('FACE_CAMERA_ROTATION'));
  if (faceCameraRotation !== undefined) out.faceCameraRotation = faceCameraRotation;

  const madrakCameraRotationCart = parseIntVal(get('MADRAK_CAMERA_ROTATION_CART'));
  if (madrakCameraRotationCart !== undefined) {
    out.madrakCameraRotationCart = madrakCameraRotationCart;
  }

  const madrakCameraRotationDocs = parseIntVal(get('MADRAK_CAMERA_ROTATION_DOCS'));
  if (madrakCameraRotationDocs !== undefined) {
    out.madrakCameraRotationDocs = madrakCameraRotationDocs;
  }

  const trafficMode = get('TRAFFIC_MODE', 'DADBAN_TRAFFIC_MODE')?.toLowerCase();
  if (trafficMode === 'normal' || trafficMode === 'fast_1' || trafficMode === 'fast_2') {
    out.trafficMode = trafficMode;
  }

  const syncTraffic = parseBool(get('SYNC_TRAFFIC_MODE_FROM_SERVER'));
  if (syncTraffic !== undefined) out.syncTrafficModeFromServer = syncTraffic;

  const entryMode = get('ENTRY_MODE', 'DADBAN_ENTRY_MODE')?.toLowerCase();
  if (entryMode === 'express' || entryMode === 'branch') {
    out.entryMode = entryMode;
  }

  return out;
}

/**
 * Merges saved GateConfig with Windows Service / legacy App.config / .env overrides and Windows Startup query params.
 */
export function mergeWindowsRuntimeOverrides(
  base: GateConfig,
  serviceCfg?: RuntimeServiceOverrides | null,
  launchOpts?: KioskLaunchOptions
): GateConfig {
  let next: GateConfig = { ...base };

  const backendCandidate =
    launchOpts?.backendUrl || serviceCfg?.kioskApiBase || serviceCfg?.backendUrl;
  if (backendCandidate) {
    const clean = backendCandidate.trim().replace(/\/+$/, '');
    const withProtocol = /^https?:\/\//i.test(clean) ? clean : `http://${clean}`;
    next = {
      ...next,
      kioskApiBase: withProtocol,
      serverPath: `${withProtocol}/ImageUpload/upload`,
      signalServer: `${withProtocol}/message`,
      serverRelayAddress: `${withProtocol}/Device/OpenGate?gateNumber=`,
    };
  }

  // When explicit legacy App.config URLs are supplied (and not overridden by ?server= query param),
  // preserve those exact legacy WinForms endpoint URLs verbatim.
  if (!launchOpts?.backendUrl) {
    if (serviceCfg?.serverPath) next.serverPath = serviceCfg.serverPath;
    if (serviceCfg?.signalServer) next.signalServer = serviceCfg.signalServer;
    if (serviceCfg?.serverRelayAddress) next.serverRelayAddress = serviceCfg.serverRelayAddress;
  }

  if (serviceCfg?.apiMode) next.apiMode = serviceCfg.apiMode;
  if (serviceCfg?.branchName) next.branchName = serviceCfg.branchName;
  if (serviceCfg?.printerName) next.printerName = serviceCfg.printerName;
  if (typeof serviceCfg?.faceCenterThreshold === 'number') {
    next.faceCenterThreshold = serviceCfg.faceCenterThreshold;
  }
  if (typeof serviceCfg?.faceCameraIndex === 'number') {
    next.faceCameraIndex = serviceCfg.faceCameraIndex;
  }
  if (typeof serviceCfg?.madrakCameraIndex === 'number') {
    next.madrakCameraIndex = serviceCfg.madrakCameraIndex;
  }
  if (typeof serviceCfg?.faceCameraRotation === 'number') {
    next.faceCameraRotation = serviceCfg.faceCameraRotation;
  }
  if (typeof serviceCfg?.madrakCameraRotationCart === 'number') {
    next.madrakCameraRotationCart = serviceCfg.madrakCameraRotationCart;
  }
  if (typeof serviceCfg?.madrakCameraRotationDocs === 'number') {
    next.madrakCameraRotationDocs = serviceCfg.madrakCameraRotationDocs;
  }
  if (typeof serviceCfg?.syncTrafficModeFromServer === 'boolean') {
    next.syncTrafficModeFromServer = serviceCfg.syncTrafficModeFromServer;
  }
  if (typeof serviceCfg?.openGateLocal === 'boolean') {
    next.openGateLocal = serviceCfg.openGateLocal;
  }
  if (serviceCfg?.gateRelayAddress) {
    next.gateRelayAddress = serviceCfg.gateRelayAddress;
  }

  const gateOverride = launchOpts?.gateNumber || serviceCfg?.gateNumber;
  if (gateOverride) next.gateNumber = gateOverride;

  const execOverride = launchOpts?.executionMode || serviceCfg?.executionMode;
  if (execOverride) next.executionMode = execOverride;

  const modeOverride = launchOpts?.trafficMode || serviceCfg?.trafficMode;
  if (modeOverride) {
    next.trafficMode = modeOverride;
    if (launchOpts?.trafficMode) {
      next.syncTrafficModeFromServer = false;
    }
  }

  return next;
}


