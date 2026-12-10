import type {
  ActiveView,
  BranchVisualMeta,
  FaceRect,
  GateConfig,
  KioskBranch,
  KioskCompanion,
  MadrakType,
  PreRegisterPayload,
  VerificationResult,
} from './types';

export const DEFAULT_CONFIG: GateConfig = {
  apiMode: 'kiosk_v2',
  kioskApiBase: 'http://192.168.18.37',
  serverPath: 'http://192.168.18.37/ImageUpload/upload',
  signalServer: 'http://192.168.18.37/message',
  gateNumber: '1',
  serverRelayAddress: 'http://192.168.18.37/Device/OpenGate?gateNumber=',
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
  return ip ? `http://${ip}` : 'http://192.168.18.37';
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
    const queueRecordId =
      parsed.queueRecordId !== undefined ? String(parsed.queueRecordId) : undefined;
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
        queueRecord: parsed.queueRecord as VerificationResult['queueRecord'],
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

  if (msg.includes('تائید')) {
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
 * Pure hash route parser so dedicated kiosk terminals can boot directly into:
 * - #kiosk-express (Page 1: Automatic Face -> National Card under monitor -> Open Gate)
 * - #kiosk-branch  (Page 2: Automatic Face -> National Card under monitor -> Touch Branch Selection -> Open Gate)
 * - #operator / #setup / #diagnostics / #settings
 */
export function parseViewFromHash(hash: string): ActiveView {
  const clean = (hash || '').replace(/^#\/?/, '').trim().toLowerCase();
  if (clean === 'kiosk-branch' || clean === 'branch') return 'kiosk_branch';
  if (clean === 'kiosk-express' || clean === 'express' || clean === '') return 'kiosk_express';
  if (clean === 'operator' || clean === 'console') return 'kiosk';
  if (clean === 'setup') return 'setup';
  if (clean === 'diagnostics') return 'diagnostics';
  if (clean === 'settings') return 'settings';
  return 'kiosk_express';
}

export function viewToHash(view: ActiveView): string {
  switch (view) {
    case 'kiosk_express':
      return '#kiosk-express';
    case 'kiosk_branch':
      return '#kiosk-branch';
    case 'kiosk':
      return '#operator';
    case 'setup':
      return '#setup';
    case 'diagnostics':
      return '#diagnostics';
    case 'settings':
      return '#settings';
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
\t</appSettings>
</configuration>`;
}
