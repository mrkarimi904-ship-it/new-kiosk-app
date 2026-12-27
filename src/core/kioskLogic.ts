import type {
  ActiveView,
  BranchVisualMeta,
  FaceRect,
  GateConfig,
  KioskBranch,
  KioskCompanion,
  KioskHelpRequestPayload,
  KioskHelpRequestReason,
  KioskHelpRequestResponse,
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
  faceCameraDeviceId: '',
  madrakCameraDeviceId: '',
  faceCameraLabel: '',
  madrakCameraLabel: '',
  faceCameraMirror: true,
  madrakCameraMirror: false,
  openGateLocal: false,
  gateRelayAddress: 'http://172.16.2.15/?Command(DriveRelay1,5000)',
  branchName: 'دادسرای انقلاب اسلامی تهران',
  faceCameraRotation: 90,
  madrakCameraRotationCart: -90,
  madrakCameraRotationDocs: -180,
  printerName: 'POS80',
  executionMode: 'simulation',
  simulationOutcome: 'approved',
  trafficMode: 'normal_no_match',
  syncTrafficModeFromServer: true,
  swapDualCameras: false,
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

export function toPersianNumbers(input: string | number | undefined | null): string {
  if (input === undefined || input === null) return '';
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
export function formatRoomLabel(room: string | number | undefined | null): string {
  const cleaned = String(room ?? '').trim().replace(/^اتاق\s+/i, '').trim();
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

export function buildKioskConfigUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'> & { gateNumber?: string }
): string {
  const base = normalizeApiBase(config);
  const rawGate = (config.gateNumber || '').trim();
  if (!rawGate) {
    return `${base}/api/Kiosk/Config`;
  }
  const gn = encodeURIComponent(rawGate);
  const devId = encodeURIComponent(`kiosk-${rawGate}`);
  return `${base}/api/Kiosk/Config?gateNumber=${gn}&gn=${gn}&deviceId=${devId}&kioskId=${devId}`;
}

export function buildKioskBranchesUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Branches`;
}

export function buildKioskLivenessUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Liveness`;
}

export function buildLegacyLivenessUrls(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string[] {
  const base = normalizeApiBase(config);
  return [`${base}/api/Microservices/liveness`, `${base}/liveness`, `${base}/liveness/`];
}

export function buildKioskCompareUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>,
  autoOpenGate = true
): string {
  const gn = encodeURIComponent(config.gateNumber.trim());
  return `${normalizeApiBase(config)}/api/Kiosk/Compare?autoOpenGate=${autoOpenGate ? 'true' : 'false'}&gn=${gn}`;
}

export function buildLegacyCompareUrls(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string[] {
  const base = normalizeApiBase(config);
  return [`${base}/api/Microservices/compare`, `${base}/upload`, `${base}/upload/`];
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

export function buildKioskPreSelectVisitUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string {
  return `${normalizeApiBase(config)}/api/Kiosk/PreSelectVisit`;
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

export function buildDevicePingUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string {
  return `${normalizeApiBase(config)}/Device/Ping`;
}

export function buildUiDataBranchNameUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string {
  return `${normalizeApiBase(config)}/UiData/BranchName`;
}

export function buildKioskHealthUrl(config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>): string {
  return `${normalizeApiBase(config)}/api/Kiosk/Health`;
}

export function buildKioskTrafficModeUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const rawGate = config.gateNumber.trim() || '1';
  const gn = encodeURIComponent(rawGate);
  const devId = encodeURIComponent(`kiosk-${rawGate}`);
  return `${normalizeApiBase(config)}/api/Kiosk/TrafficMode?gateNumber=${gn}&gn=${gn}&deviceId=${devId}`;
}

export function buildKioskTrafficEntryUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string {
  return `${normalizeApiBase(config)}/api/Kiosk/TrafficEntry`;
}

export function buildKioskFast1Url(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/api/Kiosk/Fast1?gn=${gn}`;
}

export function buildKioskFast2Url(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/api/Kiosk/Fast2?gn=${gn}`;
}

export function buildKioskFastEntryUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/api/Kiosk/FastEntry?gn=${gn}`;
}

export function buildKioskNormalNoCompareUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/api/Kiosk/NormalNoCompare?gn=${gn}`;
}

export function buildKioskHelpRequestUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/api/Kiosk/HelpRequest?gateNumber=${gn}&gn=${gn}`;
}

export function buildKioskHelpRequestFallbackUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer' | 'gateNumber'>
): string {
  const gn = encodeURIComponent(config.gateNumber.trim() || '1');
  return `${normalizeApiBase(config)}/Kiosk/HelpRequest?gateNumber=${gn}&gn=${gn}`;
}

export function buildHelpRequestAnnouncementText(
  gateNumber: string | number,
  options: { persianDigits?: boolean } = {}
): string {
  const gateInt = Number.parseInt(String(gateNumber ?? '').trim(), 10);
  const cleanGate = Number.isFinite(gateInt) && gateInt > 0 ? String(gateInt) : '1';
  const renderedGate =
    options.persianDigits === false ? cleanGate : toPersianNumbers(cleanGate);
  return `کیوسک شماره ${renderedGate} نیاز به یاری دارد.`;
}

export function buildKioskHelpRequestPayload(params: {
  gateNumber: string | number;
  deviceId?: string;
  branchName?: string;
  reason: KioskHelpRequestReason;
  stage: string;
  consecutiveFailures: number;
  requestedAt?: string;
}): KioskHelpRequestPayload {
  const gateInt = Number.parseInt(String(params.gateNumber ?? '').trim(), 10);
  const gateNumber = Number.isFinite(gateInt) && gateInt > 0 ? gateInt : 1;
  return {
    gateNumber,
    gn: gateNumber,
    deviceId: (params.deviceId || `DADBAN-GATE-${gateNumber}`).trim(),
    branchName: (params.branchName || '').trim(),
    reason: params.reason,
    stage: (params.stage || 'detecting_face').trim(),
    consecutiveFailures: Math.max(0, Math.trunc(params.consecutiveFailures || 0)),
    speakOnServerSpeaker: true,
    announcementText: buildHelpRequestAnnouncementText(gateNumber, { persianDigits: true }),
    announcementTextDigits: buildHelpRequestAnnouncementText(gateNumber, { persianDigits: false }),
    requestedAt: params.requestedAt || new Date().toISOString(),
  };
}

export function parseKioskHelpRequestResponse(raw: unknown): KioskHelpRequestResponse {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, announced: false };
  }
  const obj = raw as Record<string, unknown>;
  const nested =
    (obj.data as Record<string, unknown> | undefined) ??
    (obj.Data as Record<string, unknown> | undefined) ??
    (obj.result as Record<string, unknown> | undefined) ??
    (obj.Result as Record<string, unknown> | undefined);
  const src = nested && typeof nested === 'object' ? { ...obj, ...nested } : obj;

  const okRaw = src.ok ?? src.Ok ?? src.success ?? src.Success;
  const ok = typeof okRaw === 'boolean' ? okRaw : true;
  const announcedRaw =
    src.announced ?? src.Announced ?? src.spoken ?? src.Spoken ?? src.played ?? src.Played;
  const announced = typeof announcedRaw === 'boolean' ? announcedRaw : ok;
  const announcementTextRaw =
    src.announcementText ??
    src.AnnouncementText ??
    src.spokenText ??
    src.SpokenText;
  const requestIdRaw = src.requestId ?? src.RequestId ?? src.id ?? src.Id;
  const messageRaw = src.message ?? src.Message;

  return {
    ok,
    announced,
    announcementText:
      typeof announcementTextRaw === 'string' && announcementTextRaw.trim()
        ? announcementTextRaw.trim()
        : undefined,
    requestId:
      requestIdRaw !== undefined && requestIdRaw !== null && String(requestIdRaw).trim()
        ? String(requestIdRaw).trim()
        : undefined,
    message:
      typeof messageRaw === 'string' && messageRaw.trim() ? messageRaw.trim() : undefined,
  };
}

export function buildSignalRHubUrl(
  config: Pick<GateConfig, 'kioskApiBase' | 'signalServer'>
): string {
  const raw = (config.signalServer || '').trim();
  if (raw) {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
    try {
      const u = new URL(withScheme);
      if (!u.pathname || u.pathname === '/') {
        u.pathname = '/message';
      }
      return u.toString().replace(/\/+$/, '');
    } catch {
      // fall through to normalizeApiBase
    }
  }
  return `${normalizeApiBase(config)}/message`;
}

export interface ParsedSignalRTrafficModeEvent {
  matched: boolean;
  appliesToGate: boolean;
  eventName: string;
  config?: KioskTrafficModeConfig;
}

function tryParseJsonIfString(val: unknown): unknown {
  if (typeof val !== 'string') return val;
  const cleaned = val.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return val;
  if (
    (cleaned.startsWith('{') && cleaned.endsWith('}')) ||
    (cleaned.startsWith('[') && cleaned.endsWith(']')) ||
    (cleaned.startsWith('"') && cleaned.endsWith('"'))
  ) {
    try {
      const parsed = JSON.parse(cleaned);
      if (typeof parsed === 'string') {
        return tryParseJsonIfString(parsed);
      }
      return parsed;
    } catch {
      return val;
    }
  }
  return val;
}

function parseGateNumberList(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => Number.parseInt(String(item ?? '').trim(), 10))
      .filter((n) => Number.isFinite(n));
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/[,;|\s]+/)
      .map((item) => Number.parseInt(item.trim(), 10))
      .filter((n) => Number.isFinite(n));
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return [Math.trunc(raw)];
  }
  return [];
}

/**
 * Parses live SignalR /message hub broadcasts:
 * - KIOSK_TRAFFIC_MODE_CHANGED
 * - TrafficModeChanged
 * - SendMessage (when eventType === "KIOSK_TRAFFIC_MODE_CHANGED")
 * Enforces applyToAll vs targetGateNumbers gate targeting.
 */
export function parseSignalRTrafficModeEvent(
  eventName: string,
  args: unknown[],
  kioskGateNumber: string | number
): ParsedSignalRTrafficModeEvent {
  const normEvent = (eventName || '').trim();
  const isDirectEvent =
    normEvent === 'KIOSK_TRAFFIC_MODE_CHANGED' ||
    normEvent === 'TrafficModeChanged' ||
    normEvent.toLowerCase() === 'kiosk_traffic_mode_changed' ||
    normEvent.toLowerCase() === 'trafficmodechanged';
  const isSendMessage = normEvent.toLowerCase() === 'sendmessage';

  if (!isDirectEvent && !isSendMessage) {
    return { matched: false, appliesToGate: false, eventName: normEvent };
  }

  const parsedArgs = args.map((arg) => tryParseJsonIfString(arg));
  let payloadObj: Record<string, unknown> | undefined;

  for (let i = parsedArgs.length - 1; i >= 0; i--) {
    const item = parsedArgs[i];
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      if (
        isDirectEvent ||
        rec.eventType !== undefined ||
        rec.EventType !== undefined ||
        hasExplicitTrafficModeField(rec, kioskGateNumber)
      ) {
        payloadObj = rec;
        break;
      }
    }
  }

  if (isSendMessage) {
    const firstArgStr = typeof parsedArgs[0] === 'string' ? parsedArgs[0].trim() : '';
    const rawEventType = String(
      payloadObj?.eventType ??
        payloadObj?.EventType ??
        payloadObj?.type ??
        payloadObj?.Type ??
        payloadObj?.event ??
        payloadObj?.Event ??
        firstArgStr
    ).trim();

    const isTrafficModeSignal =
      rawEventType === 'KIOSK_TRAFFIC_MODE_CHANGED' ||
      rawEventType === 'TrafficModeChanged' ||
      rawEventType.toLowerCase() === 'kiosk_traffic_mode_changed' ||
      rawEventType.toLowerCase() === 'trafficmodechanged';

    if (!isTrafficModeSignal) {
      return { matched: false, appliesToGate: false, eventName: normEvent };
    }
  }

  const targetPayload: unknown = payloadObj ?? parsedArgs[parsedArgs.length - 1];
  if (targetPayload === undefined || targetPayload === null || targetPayload === '') {
    return { matched: false, appliesToGate: false, eventName: normEvent };
  }

  if (
    typeof targetPayload === 'object' &&
    !hasExplicitTrafficModeField(targetPayload, kioskGateNumber)
  ) {
    return { matched: false, appliesToGate: false, eventName: normEvent };
  }

  const myGate = Number.parseInt(String(kioskGateNumber), 10) || 1;
  const rec = payloadObj;
  const innerData =
    rec && typeof rec.data === 'object' && rec.data !== null && !Array.isArray(rec.data)
      ? (rec.data as Record<string, unknown>)
      : rec && typeof rec.Data === 'object' && rec.Data !== null && !Array.isArray(rec.Data)
        ? (rec.Data as Record<string, unknown>)
        : undefined;

  const rawApplyToAll =
    rec?.applyToAll ??
    rec?.ApplyToAll ??
    innerData?.applyToAll ??
    innerData?.ApplyToAll;

  const rawTargets =
    rec?.targetGateNumbers ??
    rec?.TargetGateNumbers ??
    rec?.gateNumbers ??
    rec?.GateNumbers ??
    innerData?.targetGateNumbers ??
    innerData?.TargetGateNumbers ??
    innerData?.gateNumbers ??
    innerData?.GateNumbers;

  const targetList = parseGateNumberList(rawTargets);

  let appliesToGate = true;
  if (rawApplyToAll === false || rawApplyToAll === 'false' || rawApplyToAll === 0) {
    if (targetList.length > 0) {
      appliesToGate = targetList.includes(myGate);
    } else {
      const singleGateRaw =
        rec?.gateNumber ??
        rec?.GateNumber ??
        innerData?.gateNumber ??
        innerData?.GateNumber;
      const singleGate = Number.parseInt(String(singleGateRaw ?? ''), 10);
      appliesToGate = Number.isFinite(singleGate) ? singleGate === myGate : false;
    }
  } else if (rawApplyToAll === undefined && targetList.length > 0) {
    appliesToGate = targetList.includes(myGate);
  }

  const normalized = normalizeTrafficModeResponse(targetPayload, myGate);
  return {
    matched: true,
    appliesToGate,
    eventName: normEvent,
    config: {
      ...normalized,
      gateNumber: myGate,
    },
  };
}

export function normalizeTrafficModeValue(
  rawMode: unknown,
  modeCode?: unknown
): KioskTrafficMode {
  const fromNumeric = (n: number): KioskTrafficMode | null => {
    if (!Number.isFinite(n)) return null;
    if (n === 1) return 'fast_1';
    if (n === 2) return 'fast_2';
    if (n === 3) return 'normal_no_match';
    if (n === 0) return 'normal';
    return null;
  };

  if (typeof rawMode === 'number') {
    const parsed = fromNumeric(rawMode);
    if (parsed) return parsed;
  }

  if (typeof rawMode === 'string') {
    // Normalize Persian/Arabic digits to ASCII digits first
    const asciiDigits = rawMode
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    const trimmed = asciiDigits.trim();
    const cleaned = trimmed.toLowerCase().replace(/[\s-]+/g, '_');

    if (
      cleaned === 'normal_no_match' ||
      cleaned === 'normalnomatch' ||
      cleaned === 'normal_without_match' ||
      cleaned === 'normal_without_compare' ||
      cleaned === 'normal_no_compare' ||
      cleaned === 'normal_skip_compare' ||
      cleaned === 'no_match' ||
      cleaned === 'nomatch' ||
      cleaned === 'no_compare' ||
      cleaned === 'nocompare' ||
      cleaned === 'skip_compare' ||
      cleaned === 'skipcompare' ||
      cleaned === 'mode_3' ||
      cleaned === 'mode3' ||
      cleaned === 'type_3' ||
      cleaned === 'type3' ||
      cleaned === '3' ||
      trimmed.includes('بدون تطبیق') ||
      trimmed.includes('بدون تطابق') ||
      trimmed.includes('بدون_تطبیق') ||
      trimmed.includes('بدون_تطابق')
    ) {
      return 'normal_no_match';
    }
    if (
      cleaned === 'fast_1' ||
      cleaned === 'fast1' ||
      cleaned === 'fast_one' ||
      cleaned === 'quick_1' ||
      cleaned === 'quick1' ||
      cleaned === 'mode_1' ||
      cleaned === 'mode1' ||
      cleaned === 'type_1' ||
      cleaned === 'type1' ||
      cleaned === 'face_only' ||
      cleaned === 'faceonly' ||
      cleaned === '1' ||
      trimmed.includes('سریع 1') ||
      trimmed.includes('سریع1') ||
      trimmed.includes('سریع_1') ||
      trimmed.includes('فقط چهره') ||
      trimmed.includes('فقط عکس')
    ) {
      return 'fast_1';
    }
    if (
      cleaned === 'fast_2' ||
      cleaned === 'fast2' ||
      cleaned === 'fast_two' ||
      cleaned === 'quick_2' ||
      cleaned === 'quick2' ||
      cleaned === 'mode_2' ||
      cleaned === 'mode2' ||
      cleaned === 'type_2' ||
      cleaned === 'type2' ||
      cleaned === 'button_only' ||
      cleaned === 'buttononly' ||
      cleaned === 'ticket_only' ||
      cleaned === 'ticketonly' ||
      cleaned === 'touch_only' ||
      cleaned === '2' ||
      trimmed.includes('سریع 2') ||
      trimmed.includes('سریع2') ||
      trimmed.includes('سریع_2') ||
      trimmed.includes('دکمه شماره') ||
      trimmed.includes('دریافت شماره')
    ) {
      return 'fast_2';
    }
    if (
      cleaned === 'normal' ||
      cleaned === 'standard' ||
      cleaned === 'default' ||
      cleaned === 'regular' ||
      cleaned === 'mode_0' ||
      cleaned === 'mode0' ||
      cleaned === '0' ||
      trimmed.includes('معمولی') ||
      trimmed.includes('عادی')
    ) {
      return 'normal';
    }
  }

  if (typeof modeCode === 'string') {
    const asciiCode = modeCode
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .trim();
    const num = Number(asciiCode);
    const parsed = fromNumeric(num);
    if (parsed) return parsed;
  } else if (typeof modeCode === 'number') {
    const parsed = fromNumeric(modeCode);
    if (parsed) return parsed;
  }

  return 'normal_no_match';
}

export function getTrafficModeDefaults(
  mode: KioskTrafficMode,
  gateNumber: string | number = 1
): KioskTrafficModeConfig {
  const gn = Number.parseInt(String(gateNumber), 10) || 1;
  if (mode === 'normal_no_match') {
    return {
      gateNumber: gn,
      kioskTrafficMode: 'normal_no_match',
      modeCode: 3,
      requiresIdCard: true,
      requiresFaceCapture: true,
      requiresFaceCompare: false,
      printsTurnTicket: true,
      opensGateImmediately: true,
    };
  }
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

function unwrapRecord(candidate: unknown): Record<string, unknown> | undefined {
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate)
    ? (candidate as Record<string, unknown>)
    : undefined;
}

function pickGateRecordFromArray(
  items: unknown[],
  targetGateNumber: number
): Record<string, unknown> | undefined {
  const objects = items
    .map((item) => unwrapRecord(item))
    .filter((item): item is Record<string, unknown> => Boolean(item));
  if (objects.length === 0) return undefined;

  const matched = objects.find((item) => {
    const rawGn =
      item.gateNumber ??
      item.GateNumber ??
      item.gateId ??
      item.GateId ??
      item.gn ??
      item.Gn ??
      item.id ??
      item.Id;
    const parsedGn = Number.parseInt(String(rawGn ?? ''), 10);
    return Number.isFinite(parsedGn) && parsedGn === targetGateNumber;
  });

  if (matched) return matched;
  return objects.length === 1 ? objects[0] : undefined;
}

function extractTrafficModeObject(
  raw: unknown,
  targetGateNumber: number
): {
  envelope?: Record<string, unknown>;
  source?: Record<string, unknown>;
  primitive?: string | number;
} {
  if (typeof raw === 'string' || typeof raw === 'number') {
    return { primitive: raw };
  }

  if (Array.isArray(raw)) {
    const matched = pickGateRecordFromArray(raw, targetGateNumber);
    return matched ? extractTrafficModeObject(matched, targetGateNumber) : {};
  }

  const root = unwrapRecord(raw);
  if (!root) return {};

  // Check if root wraps an array of gate modes (e.g. { gates: [...] }, { data: [...] })
  for (const arrayKey of [
    'gates',
    'Gates',
    'gateModes',
    'GateModes',
    'trafficModes',
    'TrafficModes',
    'items',
    'Items',
    'data',
    'Data',
    'result',
    'Result',
  ]) {
    const candidate = root[arrayKey];
    if (Array.isArray(candidate)) {
      const matched = pickGateRecordFromArray(candidate, targetGateNumber);
      if (matched) {
        return { envelope: matched, source: matched };
      }
    }
  }

  // Check primitive wrapper fields (e.g. { ok: true, data: "fast_2" } or { value: 1 })
  for (const primKey of ['data', 'Data', 'result', 'Result', 'value', 'Value']) {
    const candidate = root[primKey];
    if (typeof candidate === 'string' || typeof candidate === 'number') {
      return { envelope: root, source: root, primitive: candidate };
    }
  }

  const envelope =
    unwrapRecord(root.data) ??
    unwrapRecord(root.Data) ??
    unwrapRecord(root.result) ??
    unwrapRecord(root.Result) ??
    unwrapRecord(root.config) ??
    unwrapRecord(root.Config) ??
    unwrapRecord(root.settings) ??
    unwrapRecord(root.Settings) ??
    unwrapRecord(root.value) ??
    unwrapRecord(root.Value) ??
    root;

  // Check if the unwrapped envelope itself contains a gates array
  for (const arrayKey of ['gates', 'Gates', 'gateModes', 'GateModes', 'trafficModes', 'TrafficModes', 'items', 'Items']) {
    const candidate = envelope[arrayKey];
    if (Array.isArray(candidate)) {
      const matched = pickGateRecordFromArray(candidate, targetGateNumber);
      if (matched) {
        return { envelope: matched, source: matched };
      }
    }
  }

  const nested =
    unwrapRecord(envelope.trafficMode) ??
    unwrapRecord(envelope.TrafficMode) ??
    unwrapRecord(envelope.kioskTrafficMode) ??
    unwrapRecord(envelope.KioskTrafficMode) ??
    unwrapRecord(root.trafficMode) ??
    unwrapRecord(root.TrafficMode);

  return { envelope, source: nested ?? envelope };
}

export function hasExplicitTrafficModeField(
  raw: unknown,
  fallbackGateNumber: string | number = 1
): boolean {
  const targetGn = Number.parseInt(String(fallbackGateNumber), 10) || 1;
  const { envelope, source, primitive } = extractTrafficModeObject(raw, targetGn);
  if (primitive !== undefined && primitive !== '') return true;
  const targets = [envelope, source].filter((o): o is Record<string, unknown> => Boolean(o));
  const keys = [
    'kioskTrafficMode',
    'KioskTrafficMode',
    'kiosk_traffic_mode',
    'trafficMode',
    'TrafficMode',
    'traffic_mode',
    'kioskMode',
    'KioskMode',
    'trafficType',
    'TrafficType',
    'entryType',
    'EntryType',
    'entryMode',
    'EntryMode',
    'modeCode',
    'ModeCode',
    'mode',
    'Mode',
    'type',
    'Type',
  ];
  for (const obj of targets) {
    for (const key of keys) {
      const val = obj[key];
      if (val !== undefined && val !== null && val !== '') {
        return true;
      }
    }
  }
  return false;
}

export function normalizeTrafficModeResponse(
  raw: unknown,
  fallbackGateNumber: string | number = 1
): KioskTrafficModeConfig {
  const targetGn = Number.parseInt(String(fallbackGateNumber), 10) || 1;
  const { envelope: maybeEnvelope, source: maybeSource, primitive } = extractTrafficModeObject(
    raw,
    targetGn
  );

  if (!maybeEnvelope && !maybeSource) {
    const mode = normalizeTrafficModeValue(primitive);
    return getTrafficModeDefaults(mode, targetGn);
  }

  const root = unwrapRecord(raw) ?? {};
  const envelope = maybeEnvelope ?? root;
  const source = maybeSource ?? envelope;

  const pickVal = (...vals: unknown[]): unknown => {
    for (const v of vals) {
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  };

  const pickScalar = (val: unknown): string | number | undefined =>
    typeof val === 'string' || typeof val === 'number' ? val : undefined;

  const rawMode = pickVal(
    primitive,
    pickScalar(envelope.kioskTrafficMode),
    pickScalar(envelope.KioskTrafficMode),
    pickScalar(envelope.kiosk_traffic_mode),
    pickScalar(source.kioskTrafficMode),
    pickScalar(source.KioskTrafficMode),
    pickScalar(source.kiosk_traffic_mode),
    pickScalar(envelope.trafficMode),
    pickScalar(envelope.TrafficMode),
    pickScalar(root.trafficMode),
    pickScalar(root.TrafficMode),
    pickScalar(source.traffic_mode),
    pickScalar(envelope.traffic_mode),
    pickScalar(source.kioskMode),
    pickScalar(source.KioskMode),
    pickScalar(envelope.kioskMode),
    pickScalar(envelope.KioskMode),
    pickScalar(source.trafficType),
    pickScalar(source.TrafficType),
    pickScalar(envelope.trafficType),
    pickScalar(envelope.TrafficType),
    pickScalar(source.entryType),
    pickScalar(source.EntryType),
    pickScalar(envelope.entryType),
    pickScalar(envelope.EntryType),
    pickScalar(source.entryMode),
    pickScalar(source.EntryMode),
    pickScalar(envelope.entryMode),
    pickScalar(envelope.EntryMode),
    pickScalar(source.mode),
    pickScalar(source.Mode),
    pickScalar(envelope.mode),
    pickScalar(envelope.Mode),
    pickScalar(source.type),
    pickScalar(source.Type),
    pickScalar(envelope.type),
    pickScalar(envelope.Type)
  );
  const rawCode = pickVal(
    envelope.modeCode,
    envelope.ModeCode,
    source.modeCode,
    source.ModeCode,
    root.modeCode,
    root.ModeCode
  );
  const mode = normalizeTrafficModeValue(rawMode, rawCode);
  const defaults = getTrafficModeDefaults(
    mode,
    Number(
      pickVal(
        envelope.gateNumber,
        envelope.GateNumber,
        source.gateNumber,
        source.GateNumber,
        root.gateNumber,
        root.GateNumber,
        targetGn
      )
    ) || targetGn
  );

  const reqIdCard =
    source.requiresIdCard ?? source.RequiresIdCard ?? envelope.requiresIdCard ?? envelope.RequiresIdCard;
  const reqFaceCap =
    source.requiresFaceCapture ?? source.RequiresFaceCapture ?? envelope.requiresFaceCapture ?? envelope.RequiresFaceCapture;
  const reqFaceCmp =
    source.requiresFaceCompare ?? source.RequiresFaceCompare ?? envelope.requiresFaceCompare ?? envelope.RequiresFaceCompare;
  const printsTicket =
    source.printsTurnTicket ?? source.PrintsTurnTicket ?? envelope.printsTurnTicket ?? envelope.PrintsTurnTicket;
  const opensGate =
    source.opensGateImmediately ?? source.OpensGateImmediately ?? envelope.opensGateImmediately ?? envelope.OpensGateImmediately;

  const effectiveMode: KioskTrafficMode =
    mode === 'normal' && reqIdCard === true && reqFaceCap === true && reqFaceCmp === false
      ? 'normal_no_match'
      : mode;
  const effectiveDefaults =
    effectiveMode === mode
      ? defaults
      : getTrafficModeDefaults(effectiveMode, defaults.gateNumber);

  return {
    gateNumber: effectiveDefaults.gateNumber,
    kioskTrafficMode: effectiveMode,
    modeCode: typeof rawCode === 'number' ? rawCode : effectiveDefaults.modeCode,
    requiresIdCard: typeof reqIdCard === 'boolean' ? reqIdCard : effectiveDefaults.requiresIdCard,
    requiresFaceCapture:
      typeof reqFaceCap === 'boolean' ? reqFaceCap : effectiveDefaults.requiresFaceCapture,
    requiresFaceCompare:
      typeof reqFaceCmp === 'boolean' ? reqFaceCmp : effectiveDefaults.requiresFaceCompare,
    printsTurnTicket:
      typeof printsTicket === 'boolean' ? printsTicket : effectiveDefaults.printsTurnTicket,
    opensGateImmediately:
      typeof opensGate === 'boolean' ? opensGate : effectiveDefaults.opensGateImmediately,
  };
}

/**
 * Resolves the effective traffic mode safely across startup `.env` defaults,
 * simulation/manual overrides, and server `GET /api/Kiosk/TrafficMode` polls.
 */
export function resolveEffectiveTrafficMode(params: {
  executionMode: 'live' | 'simulation';
  configuredMode?: KioskTrafficMode;
  syncFromServer?: boolean;
  gateNumber: string | number;
  serverResult?: { ok: boolean; data: KioskTrafficModeConfig } | null;
}): KioskTrafficModeConfig {
  const localDefaults = getTrafficModeDefaults(
    params.configuredMode || 'normal_no_match',
    params.gateNumber
  );
  if (params.executionMode === 'simulation' || params.syncFromServer === false) {
    return localDefaults;
  }
  if (params.serverResult?.ok && params.serverResult.data) {
    return params.serverResult.data;
  }
  return localDefaults;
}

export function getTrafficModeLabel(mode: KioskTrafficMode | string | undefined): string {
  switch (mode) {
    case 'normal_no_match':
      return 'تردد معمولی بدون تطبیق (چهره + کارت بدون تطبیق)';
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
  trafficMode: 'fast_1' | 'fast_2';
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
  const unwrap = (val: unknown): Record<string, unknown> | undefined =>
    val && typeof val === 'object' && !Array.isArray(val)
      ? (val as Record<string, unknown>)
      : undefined;

  const src =
    unwrap(raw.data) ??
    unwrap(raw.Data) ??
    unwrap(raw.result) ??
    unwrap(raw.Result) ??
    unwrap(raw.entry) ??
    unwrap(raw.Entry) ??
    raw;

  const mode = normalizeTrafficModeValue(
    src.trafficMode ??
      src.TrafficMode ??
      src.kioskTrafficMode ??
      src.KioskTrafficMode ??
      raw.trafficMode ??
      raw.TrafficMode,
    src.modeCode ?? src.ModeCode ?? raw.modeCode ?? raw.ModeCode
  );

  const parseIntSafe = (val: unknown): number => {
    if (val === undefined || val === null || val === '') return 0;
    const ascii = String(val)
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    return Number.parseInt(ascii.replace(/[^\d]/g, ''), 10) || 0;
  };

  const queueRec =
    unwrap(src.queueRecord) ??
    unwrap(src.QueueRecord) ??
    unwrap(raw.queueRecord) ??
    unwrap(raw.QueueRecord);

  const rawLegacyId = parseIntSafe(
    src.id ?? src.Id ?? src.ID ?? raw.id ?? raw.Id ?? queueRec?.id ?? queueRec?.Id
  );
  const rawTurnCandidate = parseIntSafe(
    src.turnNumber ??
      src.TurnNumber ??
      src.ticketNumber ??
      src.TicketNumber ??
      src.appointmentNumber ??
      src.AppointmentNumber ??
      src.queueNumber ??
      src.QueueNumber ??
      src.nobat ??
      src.Nobat ??
      src.number ??
      src.Number ??
      src.ticket ??
      src.Ticket ??
      queueRec?.turnNumber ??
      queueRec?.TurnNumber ??
      queueRec?.ticketNumber ??
      queueRec?.TicketNumber ??
      queueRec?.queueNumber ??
      queueRec?.QueueNumber ??
      raw.turnNumber ??
      raw.TurnNumber ??
      raw.ticketNumber ??
      raw.TicketNumber
  );
  const rawEntryCandidate = parseIntSafe(
    src.entryId ??
      src.EntryId ??
      queueRec?.entryId ??
      queueRec?.EntryId ??
      raw.entryId ??
      raw.EntryId
  );
  const trackingTurnCandidate = parseIntSafe(
    src.trackingCode ??
      src.TrackingCode ??
      queueRec?.trackingCode ??
      queueRec?.TrackingCode ??
      raw.trackingCode ??
      raw.TrackingCode
  );

  const entryId = rawEntryCandidate || rawTurnCandidate || rawLegacyId;
  const turnNumber = rawTurnCandidate || rawLegacyId || entryId || trackingTurnCandidate;

  const rawGateOpened =
    src.gateOpened ?? src.GateOpened ?? raw.gateOpened ?? raw.GateOpened;
  const gateOpened = typeof rawGateOpened === 'boolean' ? rawGateOpened : undefined;

  const rawOk =
    src.ok ??
    src.Ok ??
    src.success ??
    src.Success ??
    raw.ok ??
    raw.Ok ??
    raw.success ??
    raw.Success;
  const matchedFlag = src.matched ?? src.Matched;
  const hasIssuedTurnOrGate = turnNumber > 0 || entryId > 0 || gateOpened === true;
  // Fast1/Fast2/NormalNoCompare skip face comparison so servers may return { matched: false, turnNumber: 45 }
  // without an explicit `ok` boolean. If a turn number / entryId / gateOpened was issued, treat it as approved.
  const ok =
    rawOk !== undefined
      ? Boolean(rawOk)
      : hasIssuedTurnOrGate
        ? true
        : matchedFlag !== undefined
          ? Boolean(matchedFlag)
          : true;

  const rawKioskShouldOpen =
    src.kioskShouldOpenGate ??
    src.KioskShouldOpenGate ??
    raw.kioskShouldOpenGate ??
    raw.KioskShouldOpenGate;
  const rawGateOwner = String(
    src.gateControlOwner ??
      src.GateControlOwner ??
      raw.gateControlOwner ??
      raw.GateControlOwner ??
      ''
  )
    .trim()
    .toLowerCase();

  const rawShouldOpen =
    src.shouldOpenGate ?? src.ShouldOpenGate ?? raw.shouldOpenGate ?? raw.ShouldOpenGate;
  const shouldOpenGate =
    rawKioskShouldOpen === false || rawGateOwner === 'server'
      ? false
      : typeof rawShouldOpen === 'boolean'
        ? rawShouldOpen
        : gateOpened !== undefined
          ? !gateOpened
          : true;

  const msgCandidate =
    src.message ?? src.Message ?? raw.message ?? raw.Message ?? src.error ?? src.Error ?? raw.error ?? raw.Error;

  return {
    ok,
    entryId,
    turnNumber,
    trackingCode: String(
      src.trackingCode ??
        src.TrackingCode ??
        (turnNumber ? `TURN-${turnNumber}` : '')
    ),
    trafficMode: mode,
    shouldPrintTicket: Boolean(
      src.shouldPrintTicket ?? src.ShouldPrintTicket ?? true
    ),
    shouldOpenGate,
    gateOpened,
    relayIp:
      src.relayIp ?? src.RelayIp ? String(src.relayIp ?? src.RelayIp) : undefined,
    relayNum:
      src.relayNum !== undefined || src.RelayNum !== undefined
        ? Number(src.relayNum ?? src.RelayNum)
        : undefined,
    printedAt:
      src.printedAt ?? src.PrintedAt
        ? String(src.printedAt ?? src.PrintedAt)
        : undefined,
    message: msgCandidate ? String(msgCandidate) : undefined,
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
 * 2) Legacy POST /ImageUpload/upload JSON ({ message, id }) — including PascalCase, double-serialized JSON strings, wrapped { data / result } envelopes, BOM prefixes, and plain-text ticket responses.
 */
export function parseVerificationResponse(
  rawText: string,
  options: { allowNoCompareApproval?: boolean } = {}
): VerificationResult {
  const cleaned = String(rawText ?? '').replace(/^\uFEFF/, '').trim();
  const lower = cleaned.toLowerCase();

  if (!cleaned || lower.startsWith('<!doctype html') || lower.startsWith('<html')) {
    return {
      kind: 'invalid_json',
      rawMessage: rawText,
      displayMessage: 'پاسخ سرور نامعتبر است',
      ticketNumber: '',
    };
  }

  const unwrapObj = (candidate: unknown): Record<string, unknown> | null =>
    candidate && typeof candidate === 'object' && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : null;

  const toAsciiDigits = (val: string): string =>
    val
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

  const cleanTicketStr = (val: unknown): string =>
    val !== undefined && val !== null
      ? toAsciiDigits(String(val)).replace(/\{/g, '').replace(/\}/g, '').trim()
      : '';

  const pickValidTicket = (...vals: unknown[]): string => {
    for (const v of vals) {
      const s = cleanTicketStr(v);
      if (s !== '' && s !== '0') return s;
    }
    return '';
  };

  const hasNegation = (text: string): boolean =>
    /نشد|عدم|ناموفق|ندارد|خطا|نامعتبر|رد\s*شد|مغایرت/i.test(text);

  const hasHardError = (text: string): boolean =>
    /خطا|نامعتبر|رد\s*شد|ناموفق|منقضی|لغو|ممنوع|غیرمجاز/i.test(text);

  const hasPositiveApprovalWord = (text: string): boolean =>
    !hasNegation(text) &&
    (/تائید|تایید|تأیید|تأئید|موفق|وارد\s*شوید|مطابقت\s*دارد/i.test(text) ||
      /\b(approved|matched|verified|success)\b/i.test(text));

  let parsedRaw: unknown = null;
  let jsonOk = false;
  try {
    parsedRaw = JSON.parse(cleaned);
    jsonOk = true;
    // Handle double-serialized JSON strings returned by ASP.NET / Newtonsoft (e.g. "\"{\\\"message\\\":...}\"")
    if (typeof parsedRaw === 'string') {
      const inner = parsedRaw.replace(/^\uFEFF/, '').trim();
      if (inner.startsWith('{') && inner.endsWith('}')) {
        try {
          parsedRaw = JSON.parse(inner);
        } catch {
          // Keep as plain string below
        }
      }
    }
  } catch {
    jsonOk = false;
  }

  // Handle non-JSON / primitive plain-text responses from legacy gateways (never HTML)
  const topObj = unwrapObj(parsedRaw);
  if (!topObj) {
    const plainText =
      jsonOk && (typeof parsedRaw === 'string' || typeof parsedRaw === 'number')
        ? String(parsedRaw).trim()
        : cleaned;

    if (!plainText || plainText.startsWith('<')) {
      return {
        kind: 'invalid_json',
        rawMessage: rawText,
        displayMessage: 'پاسخ سرور نامعتبر است',
        ticketNumber: '',
      };
    }

    if (/^\{?\s*\d{1,10}\s*\}?$/.test(plainText)) {
      return {
        kind: 'approved',
        rawMessage: plainText,
        displayMessage: 'لطفا وارد شوید و منتظر اعلام نوبت بمانید',
        ticketNumber: cleanTicketStr(plainText),
      };
    }

    if (plainText.includes('زنده یا واقعی')) {
      return {
        kind: 'liveness_fail',
        rawMessage: plainText,
        displayMessage: 'عدم تشخیص چهره زنده یا واقعی',
        ticketNumber: '',
      };
    }

    if (hasPositiveApprovalWord(plainText)) {
      const numMatch = plainText.match(/\{?\s*(\d{1,10})\s*\}?/);
      return {
        kind: 'approved',
        rawMessage: plainText,
        displayMessage: 'لطفا وارد شوید و منتظر اعلام نوبت بمانید',
        ticketNumber: numMatch ? numMatch[1] : '',
      };
    }

    return {
      kind: 'invalid_json',
      rawMessage: rawText,
      displayMessage: 'پاسخ سرور نامعتبر است',
      ticketNumber: '',
    };
  }

  const envelope =
    unwrapObj(topObj.data) ??
    unwrapObj(topObj.Data) ??
    unwrapObj(topObj.result) ??
    unwrapObj(topObj.Result) ??
    topObj;

  const pickVal = (...vals: unknown[]): unknown => {
    for (const v of vals) {
      if (v !== undefined && v !== null) return v;
    }
    return undefined;
  };

  const toOptionalNum = (val: unknown): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val.trim());
      if (Number.isFinite(n)) return n;
    }
    return undefined;
  };

  const toOptionalBool = (val: unknown): boolean | undefined => {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') {
      const s = val.trim().toLowerCase();
      if (s === 'true') return true;
      if (s === 'false') return false;
    }
    return undefined;
  };

  const rawMatched = toOptionalBool(
    pickVal(
      envelope.matched,
      envelope.Matched,
      envelope.isMatched,
      envelope.IsMatched,
      envelope.isMatch,
      envelope.IsMatch,
      topObj.matched,
      topObj.Matched
    )
  );
  const rawOk = toOptionalBool(
    pickVal(
      envelope.ok,
      envelope.Ok,
      envelope.success,
      envelope.Success,
      envelope.isSuccess,
      envelope.IsSuccess,
      topObj.ok,
      topObj.Ok,
      topObj.success,
      topObj.Success
    )
  );
  const rawTurn = pickVal(
    envelope.turnNumber,
    envelope.TurnNumber,
    envelope.turn_number,
    envelope.nobat,
    envelope.Nobat,
    envelope.appointmentNumber,
    envelope.AppointmentNumber,
    envelope.ticketNumber,
    envelope.TicketNumber,
    topObj.turnNumber,
    topObj.TurnNumber
  );
  const rawEntryId = pickVal(
    envelope.entryId,
    envelope.EntryId,
    envelope.entry_id,
    topObj.entryId,
    topObj.EntryId
  );
  const rawLegacyId = pickVal(
    envelope.id,
    envelope.Id,
    envelope.ID,
    topObj.id,
    topObj.Id,
    topObj.ID
  );
  const rawMessage = pickVal(
    envelope.message,
    envelope.Message,
    envelope.msg,
    envelope.Msg,
    envelope.statusMessage,
    envelope.StatusMessage,
    topObj.message,
    topObj.Message,
    topObj.msg,
    topObj.Msg
  );
  const rawErrorText = pickVal(
    envelope.error,
    envelope.Error,
    envelope.detail,
    envelope.Detail,
    envelope.title,
    envelope.Title,
    topObj.error,
    topObj.Error,
    topObj.detail,
    topObj.Detail,
    topObj.title,
    topObj.Title
  );

  const msg = rawMessage !== undefined ? String(rawMessage) : '';
  const errText = rawErrorText !== undefined ? String(rawErrorText) : '';
  const combinedMsg = msg || errText;

  // Detect new /api/Kiosk/Verify schema (has matched/turnNumber/entryId/ok/success fields)
  const isV2 =
    rawMatched !== undefined ||
    rawTurn !== undefined ||
    rawEntryId !== undefined ||
    rawOk !== undefined;

  if (isV2) {
    const livenessLabelRaw = pickVal(
      envelope.livenessLabel,
      envelope.LivenessLabel,
      topObj.livenessLabel,
      topObj.LivenessLabel
    );
    const livenessLabel = livenessLabelRaw !== undefined ? String(livenessLabelRaw) : undefined;
    const livenessScore = toOptionalNum(
      pickVal(envelope.livenessScore, envelope.LivenessScore, topObj.livenessScore)
    );
    const compareScore = toOptionalNum(
      pickVal(
        envelope.compareScore,
        envelope.CompareScore,
        envelope.similarity,
        envelope.Similarity,
        topObj.compareScore
      )
    );
    const minCompareScore = toOptionalNum(
      pickVal(envelope.minCompareScore, envelope.MinCompareScore, topObj.minCompareScore)
    );
    const entryId = toOptionalNum(rawEntryId);
    const nestedQueue =
      unwrapObj(envelope.queueRecord) ??
      unwrapObj(envelope.QueueRecord) ??
      unwrapObj(topObj.queueRecord) ??
      unwrapObj(topObj.QueueRecord) ??
      undefined;
    const turnNumberRaw = pickValidTicket(
      rawTurn,
      nestedQueue?.turnNumber,
      nestedQueue?.TurnNumber,
      nestedQueue?.ticketNumber,
      nestedQueue?.TicketNumber,
      envelope.queueNumber,
      envelope.QueueNumber,
      topObj.queueNumber,
      topObj.QueueNumber,
      envelope.number,
      envelope.Number,
      envelope.ticket,
      envelope.Ticket,
      rawLegacyId,
      rawEntryId,
      nestedQueue?.entryId,
      nestedQueue?.EntryId,
      envelope.trackingCode,
      envelope.TrackingCode,
      topObj.trackingCode,
      topObj.TrackingCode
    );
    const queueRecordIdRaw = pickVal(
      envelope.queueRecordId,
      envelope.QueueRecordId,
      envelope.recordId,
      envelope.RecordId,
      nestedQueue?.id,
      nestedQueue?.Id,
      nestedQueue?.recordId,
      nestedQueue?.RecordId,
      topObj.queueRecordId
    );
    const queueRecordId =
      queueRecordIdRaw !== undefined ? String(queueRecordIdRaw) : undefined;
    const normalizedQueueRecord = nestedQueue
      ? ({
          ...nestedQueue,
          id: String(nestedQueue.id ?? nestedQueue.Id ?? nestedQueue.recordId ?? nestedQueue.RecordId ?? queueRecordId ?? ''),
          departmentName:
            nestedQueue.departmentName !== undefined && nestedQueue.departmentName !== null
              ? String(nestedQueue.departmentName)
              : undefined,
          building:
            nestedQueue.building !== undefined && nestedQueue.building !== null
              ? String(nestedQueue.building)
              : undefined,
          floor:
            nestedQueue.floor !== undefined && nestedQueue.floor !== null
              ? String(nestedQueue.floor)
              : undefined,
          roomNumber:
            nestedQueue.roomNumber !== undefined && nestedQueue.roomNumber !== null
              ? String(nestedQueue.roomNumber)
              : undefined,
          companionsCount: Number(nestedQueue.companionsCount ?? 0) || 0,
          companions: Array.isArray(nestedQueue.companions)
            ? nestedQueue.companions
            : [],
        } as VerificationResult['queueRecord'])
      : undefined;
    const rawRespTrafficMode = pickVal(
      envelope.kioskTrafficMode,
      envelope.KioskTrafficMode,
      envelope.trafficMode,
      envelope.TrafficMode,
      topObj.kioskTrafficMode,
      topObj.KioskTrafficMode,
      topObj.trafficMode,
      topObj.TrafficMode
    );
    const rawRespModeCode = pickVal(
      envelope.modeCode,
      envelope.ModeCode,
      topObj.modeCode,
      topObj.ModeCode
    );
    const hasRespMode = rawRespTrafficMode !== undefined || rawRespModeCode !== undefined;
    const responseTrafficMode = hasRespMode
      ? normalizeTrafficModeValue(rawRespTrafficMode, rawRespModeCode)
      : undefined;
    const isNoCompareResponse =
      Boolean(options.allowNoCompareApproval) ||
      responseTrafficMode === 'normal_no_match' ||
      responseTrafficMode === 'fast_1' ||
      responseTrafficMode === 'fast_2';

    const gateOpened = toOptionalBool(
      pickVal(
        envelope.gateOpened,
        envelope.GateOpened,
        envelope.gate_opened,
        topObj.gateOpened,
        topObj.GateOpened
      )
    );
    const gateOwnerServer =
      String(
        pickVal(
          envelope.gateControlOwner,
          envelope.GateControlOwner,
          topObj.gateControlOwner,
          topObj.GateControlOwner
        ) ?? ''
      )
        .trim()
        .toLowerCase() === 'server';
    const kioskShouldOpenFalse =
      toOptionalBool(
        pickVal(
          envelope.kioskShouldOpenGate,
          envelope.KioskShouldOpenGate,
          topObj.kioskShouldOpenGate,
          topObj.KioskShouldOpenGate
        )
      ) === false;

    const hasValidTicket = turnNumberRaw !== '' && turnNumberRaw !== '0';
    const isApproved =
      rawMatched === true ||
      (isNoCompareResponse &&
        rawOk !== false &&
        !hasHardError(combinedMsg) &&
        (rawOk === true || hasValidTicket || gateOpened === true)) ||
      (rawMatched === undefined &&
        rawOk !== false &&
        (hasPositiveApprovalWord(combinedMsg) ||
          (hasValidTicket && !hasNegation(combinedMsg))));

    if (isApproved) {
      return {
        kind: 'approved',
        rawMessage: combinedMsg || 'تائید شد',
        displayMessage: 'لطفا وارد شوید و منتظر اعلام نوبت بمانید',
        ticketNumber: turnNumberRaw || (entryId && entryId > 0 ? String(entryId) : ''),
        entryId,
        queueRecordId,
        trafficMode: responseTrafficMode,
        livenessLabel,
        livenessScore,
        compareScore,
        minCompareScore,
        gateOpened: gateOpened ?? (gateOwnerServer || kioskShouldOpenFalse ? true : undefined),
        queueRecord: normalizedQueueRecord,
      };
    }

    const isLivenessFail =
      combinedMsg.includes('زنده یا واقعی') ||
      (livenessLabel !== undefined &&
        livenessLabel.toLowerCase() !== 'real' &&
        livenessLabel.toLowerCase() !== 'live');

    if (isLivenessFail) {
      return {
        kind: 'liveness_fail',
        rawMessage: combinedMsg,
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
      rawMessage: combinedMsg,
      displayMessage: combinedMsg || 'عدم تطابق چهره و تصویر مدرک',
      ticketNumber: '',
      livenessLabel,
      livenessScore,
      compareScore,
      minCompareScore,
      gateOpened: false,
    };
  }

  // Legacy /ImageUpload/upload schema (camelCase or PascalCase)
  if (!combinedMsg && rawLegacyId === undefined) {
    return {
      kind: 'invalid_json',
      rawMessage: rawText,
      displayMessage: 'پاسخ سرور نامعتبر است',
      ticketNumber: '',
    };
  }

  const nobat = cleanTicketStr(rawLegacyId);
  if (hasPositiveApprovalWord(combinedMsg) || (!combinedMsg && nobat !== '' && nobat !== '0')) {
    return {
      kind: 'approved',
      rawMessage: combinedMsg || 'تائید شد',
      displayMessage: 'لطفا وارد شوید و منتظر اعلام نوبت بمانید',
      ticketNumber: nobat,
    };
  }

  if (combinedMsg.includes('زنده یا واقعی')) {
    return {
      kind: 'liveness_fail',
      rawMessage: combinedMsg,
      displayMessage: 'عدم تشخیص چهره زنده یا واقعی',
      ticketNumber: '',
    };
  }

  return {
    kind: 'mismatch_fail',
    rawMessage: combinedMsg,
    displayMessage: combinedMsg || 'عدم تطابق چهره و تصویر مدرک',
    ticketNumber: '',
  };
}

const GATE_ENTRY_PATH_PATTERNS = [
  /\/api\/kiosk\/verify$/i,
  /\/api\/kiosk\/normalnocompare$/i,
  /\/api\/kiosk\/fast1$/i,
  /\/api\/kiosk\/fast2$/i,
  /\/api\/kiosk\/fastentry$/i,
  /\/api\/kiosk\/trafficentry$/i,
  /\/imageupload\/upload$/i,
];

const FAST_OR_NOCOMPARE_PATH_PATTERNS = [
  /\/api\/kiosk\/normalnocompare$/i,
  /\/api\/kiosk\/fast1$/i,
  /\/api\/kiosk\/fast2$/i,
  /\/api\/kiosk\/fastentry$/i,
  /\/api\/kiosk\/trafficentry$/i,
];

function extractNormalizedPathname(targetUrl: string): string {
  const raw = String(targetUrl || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw, 'http://localhost');
    return parsed.pathname.replace(/\/+$/, '');
  } catch {
    const withoutQuery = raw.split(/[?#]/)[0] || '';
    return withoutQuery.replace(/\/+$/, '');
  }
}

/**
 * Returns true if the target upstream URL is a gate-entry / verification POST endpoint
 * whose backend handler dispatches the server-side gate-opening relay pulse.
 */
export function isGateEntryUpstreamUrl(targetUrl: string): boolean {
  const pathname = extractNormalizedPathname(targetUrl);
  if (!pathname) return false;
  return GATE_ENTRY_PATH_PATTERNS.some((re) => re.test(pathname));
}

/**
 * Extracts a normalized gate number key (e.g. "1", "2") from the request URL query string
 * (`gn` / `gateNumber` / `gate_number`) or JSON body, defaulting to "1".
 */
export function extractGateKeyFromRequest(targetUrl: string, body?: unknown): string {
  const cleanGate = (val: unknown): string => {
    if (val === undefined || val === null) return '';
    const digits = String(val).trim().replace(/[^\d]/g, '');
    if (!digits) return '';
    const num = Number.parseInt(digits, 10);
    return Number.isFinite(num) && num > 0 ? String(num) : '';
  };

  try {
    const parsed = new URL(String(targetUrl || '').trim(), 'http://localhost');
    const fromQuery =
      cleanGate(parsed.searchParams.get('gn')) ||
      cleanGate(parsed.searchParams.get('gateNumber')) ||
      cleanGate(parsed.searchParams.get('gate_number')) ||
      cleanGate(parsed.searchParams.get('GateNumber'));
    if (fromQuery) return fromQuery;
  } catch {
    // Ignore malformed URL and inspect body below
  }

  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const obj = body as Record<string, unknown>;
    const fromBody =
      cleanGate(obj.gn) ||
      cleanGate(obj.gateNumber) ||
      cleanGate(obj.GateNumber) ||
      cleanGate(obj.gate_number);
    if (fromBody) return fromBody;
  }

  return '1';
}

/**
 * Determines whether the kiosk client may try an alternate fallback gate-entry endpoint
 * after receiving a response from the primary entry endpoint.
 *
 * CRITICAL: Never fall back on HTTP 2xx (unless the body is an HTML 404/SPA page), 400, 422, or 5xx,
 * because the primary server handler may have already registered the turn and pulsed the gate relay.
 */
export function shouldFallbackAfterEntryStatus(status: number, rawBody?: string): boolean {
  const trimmed = String(rawBody || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase();
  const isHtml = trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html');
  if (isHtml) return true;
  return status === 404 || status === 405 || status === 415;
}

/**
 * Determines whether a backend response to a gate-entry POST indicates that the entry
 * was accepted / gate was opened by the server (so duplicate requests within the cooldown
 * window must be deduplicated instead of pulsing the gate relay a second time).
 */
export function isEntryResponseGateOpeningSuccess(
  status: number,
  rawBody: string,
  targetUrl?: string
): boolean {
  if (status < 200 || status >= 300) return false;

  const trimmed = String(rawBody || '')
    .replace(/^\uFEFF/, '')
    .trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) {
    return false;
  }

  const pathname = extractNormalizedPathname(targetUrl || '');
  const isFastOrNoCompareUrl = FAST_OR_NOCOMPARE_PATH_PATTERNS.some((re) => re.test(pathname));

  const parsedVerify = parseVerificationResponse(trimmed, {
    allowNoCompareApproval: isFastOrNoCompareUrl,
  });
  if (parsedVerify.kind === 'approved') {
    return true;
  }

  // Also check explicit JSON signals for fast_1 / fast_2 / server-opened responses
  try {
    const json = JSON.parse(trimmed) as unknown;
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const obj = json as Record<string, unknown>;
      const inner =
        obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
          ? (obj.data as Record<string, unknown>)
          : obj;

      const gateOpenedFlag =
        inner.gateOpened === true ||
        inner.GateOpened === true ||
        obj.gateOpened === true ||
        obj.GateOpened === true ||
        inner.alreadyOpenedByServer === true ||
        obj.alreadyOpenedByServer === true;
      if (gateOpenedFlag) return true;

      if (isFastOrNoCompareUrl) {
        const entry = parseTrafficEntryResponse(obj);
        if (entry.ok) return true;
      }
    } else if (isFastOrNoCompareUrl && (typeof json === 'number' || typeof json === 'string')) {
      const digits = String(json).replace(/[^\d]/g, '');
      if (digits && Number.parseInt(digits, 10) > 0) return true;
    }
  } catch {
    // Plain numeric turn response on fast/no-compare endpoints (e.g. "1055")
    if (isFastOrNoCompareUrl && /^\d+$/.test(trimmed) && Number.parseInt(trimmed, 10) > 0) {
      return true;
    }
  }

  return false;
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
  if (clean === 'kiosk-cameras' || clean === 'cameras' || clean === 'camera-settings') {
    return 'kiosk_cameras';
  }
  return 'kiosk_express';
}

export function viewToHash(view: ActiveView): string {
  switch (view) {
    case 'kiosk_branch':
      return '#kiosk-branch';
    case 'kiosk_cameras':
      return '#kiosk-cameras';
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
\t\t<add key="trafficMode" value="${esc(config.trafficMode === 'normal_no_match' ? 'normal_no_compare' : config.trafficMode || 'normal_no_compare')}"/>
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

  const rawMode = params.get('mode')?.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const trafficMode: KioskTrafficMode | undefined =
    rawMode === 'normal' || rawMode === 'fast_1' || rawMode === 'fast_2'
      ? rawMode
      : rawMode === 'normal_no_match' || rawMode === 'normal_no_compare'
        ? 'normal_no_match'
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
  faceCameraDeviceId?: string;
  madrakCameraDeviceId?: string;
  faceCameraLabel?: string;
  madrakCameraLabel?: string;
  faceCameraMirror?: boolean;
  madrakCameraMirror?: boolean;
  swapDualCameras?: boolean;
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

  const rawTraffic = get('trafficMode', 'kioskTrafficMode')
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const trafficMode: KioskTrafficMode | undefined =
    rawTraffic === 'normal' || rawTraffic === 'fast_1' || rawTraffic === 'fast_2'
      ? rawTraffic
      : rawTraffic === 'normal_no_match' || rawTraffic === 'normal_no_compare'
        ? 'normal_no_match'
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

  const faceCameraDeviceId = get('FACE_CAMERA_DEVICE_ID');
  if (faceCameraDeviceId) out.faceCameraDeviceId = faceCameraDeviceId;

  const madrakCameraDeviceId = get('MADRAK_CAMERA_DEVICE_ID');
  if (madrakCameraDeviceId) out.madrakCameraDeviceId = madrakCameraDeviceId;

  const faceCameraLabel = get('FACE_CAMERA_LABEL');
  if (faceCameraLabel) out.faceCameraLabel = faceCameraLabel;

  const madrakCameraLabel = get('MADRAK_CAMERA_LABEL');
  if (madrakCameraLabel) out.madrakCameraLabel = madrakCameraLabel;

  const faceCameraMirror = parseBool(get('FACE_CAMERA_MIRROR'));
  if (faceCameraMirror !== undefined) out.faceCameraMirror = faceCameraMirror;

  const madrakCameraMirror = parseBool(get('MADRAK_CAMERA_MIRROR'));
  if (madrakCameraMirror !== undefined) out.madrakCameraMirror = madrakCameraMirror;

  const swapDualCameras = parseBool(get('SWAP_DUAL_CAMERAS'));
  if (swapDualCameras !== undefined) out.swapDualCameras = swapDualCameras;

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

  const trafficMode = get('TRAFFIC_MODE', 'DADBAN_TRAFFIC_MODE')
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (trafficMode === 'normal' || trafficMode === 'fast_1' || trafficMode === 'fast_2') {
    out.trafficMode = trafficMode;
  } else if (trafficMode === 'normal_no_match' || trafficMode === 'normal_no_compare') {
    out.trafficMode = 'normal_no_match';
  }

  const syncTraffic = parseBool(get('SYNC_TRAFFIC_MODE_FROM_SERVER'));
  if (syncTraffic !== undefined) out.syncTrafficModeFromServer = syncTraffic;

  const entryMode = get('ENTRY_MODE', 'DADBAN_ENTRY_MODE')?.toLowerCase();
  if (entryMode === 'express' || entryMode === 'branch') {
    out.entryMode = entryMode;
  }

  return out;
}

export const ALLOWED_PERSISTABLE_ENV_KEYS = new Set<string>([
  'FACE_CAMERA_INDEX',
  'MADRAK_CAMERA_INDEX',
  'FACE_CAMERA_DEVICE_ID',
  'MADRAK_CAMERA_DEVICE_ID',
  'FACE_CAMERA_LABEL',
  'MADRAK_CAMERA_LABEL',
  'FACE_CAMERA_ROTATION',
  'MADRAK_CAMERA_ROTATION_CART',
  'MADRAK_CAMERA_ROTATION_DOCS',
  'FACE_CAMERA_MIRROR',
  'MADRAK_CAMERA_MIRROR',
  'SWAP_DUAL_CAMERAS',
  'FACE_CENTER_THRESHOLD',
  'TRAFFIC_MODE',
  'SYNC_TRAFFIC_MODE_FROM_SERVER',
  'GATE_NUMBER',
  'BRANCH_NAME',
  'PRINTER_NAME',
]);

function formatSafeEnvValue(raw: string | number | boolean): string {
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return String(raw);
  }
  // Strip CR/LF/NUL to strictly prevent .env line injection
  const cleaned = String(raw).replace(/[\r\n\0]+/g, ' ').trim();
  if (cleaned === '') return '""';
  if (/^[A-Za-z0-9_.:/-]+$/.test(cleaned)) {
    return cleaned;
  }
  const escaped = cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/**
 * Safely updates or appends allowlisted KEY=VALUE entries in a `.env` file string,
 * preserving existing comments, formatting, and unrelated keys (such as secrets/PORT).
 */
export function upsertEnvFileContent(
  existingContent: string,
  updates: Record<string, string | number | boolean | undefined>
): string {
  const sanitizedEntries: Array<[string, string]> = [];
  for (const [rawKey, rawVal] of Object.entries(updates)) {
    if (rawVal === undefined) continue;
    const key = rawKey.trim().toUpperCase();
    if (!ALLOWED_PERSISTABLE_ENV_KEYS.has(key)) continue;
    sanitizedEntries.push([key, formatSafeEnvValue(rawVal)]);
  }

  if (sanitizedEntries.length === 0) return existingContent;

  const pending = new Map<string, string>(sanitizedEntries);
  const eol = existingContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const nextLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      nextLines.push(line);
      continue;
    }
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) {
      nextLines.push(line);
      continue;
    }
    const key = trimmed.slice(0, eqIdx).trim().replace(/^export\s+/i, '').toUpperCase();
    if (pending.has(key)) {
      nextLines.push(`${key}=${pending.get(key)}`);
      pending.delete(key);
    } else {
      nextLines.push(line);
    }
  }

  if (pending.size > 0) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() !== '') {
      nextLines.push('');
    }
    nextLines.push('# --- تنظیمات دوربین‌ها و کیوسک (ذخیره‌شده از رابط کاربری) ---');
    for (const [k, v] of pending.entries()) {
      nextLines.push(`${k}=${v}`);
    }
  }

  return `${nextLines.join(eol)}${nextLines[nextLines.length - 1] === '' ? '' : eol}`;
}

/**
 * Builds the canonical `.env` key-value map for camera selection, rotation, mirror, and centering.
 */
export function buildCameraEnvUpdates(config: GateConfig): Record<string, string | number | boolean> {
  const normalizedTraffic =
    config.trafficMode === 'normal_no_match'
      ? 'normal_no_compare'
      : config.trafficMode || 'normal_no_compare';
  return {
    FACE_CAMERA_INDEX: Math.max(0, Math.trunc(config.faceCameraIndex || 0)),
    MADRAK_CAMERA_INDEX: Math.max(0, Math.trunc(config.madrakCameraIndex ?? 1)),
    FACE_CAMERA_DEVICE_ID: (config.faceCameraDeviceId || '').trim(),
    MADRAK_CAMERA_DEVICE_ID: (config.madrakCameraDeviceId || '').trim(),
    FACE_CAMERA_LABEL: (config.faceCameraLabel || '').trim(),
    MADRAK_CAMERA_LABEL: (config.madrakCameraLabel || '').trim(),
    FACE_CAMERA_ROTATION: normalizeCameraRotationDeg(config.faceCameraRotation),
    MADRAK_CAMERA_ROTATION_CART: normalizeCameraRotationDeg(config.madrakCameraRotationCart),
    MADRAK_CAMERA_ROTATION_DOCS: normalizeCameraRotationDeg(config.madrakCameraRotationDocs),
    FACE_CAMERA_MIRROR: config.faceCameraMirror !== false,
    MADRAK_CAMERA_MIRROR: Boolean(config.madrakCameraMirror),
    SWAP_DUAL_CAMERAS: Boolean(config.swapDualCameras),
    FACE_CENTER_THRESHOLD: Math.max(15, Math.min(180, Math.trunc(config.faceCenterThreshold || 50))),
    TRAFFIC_MODE: normalizedTraffic,
    SYNC_TRAFFIC_MODE_FROM_SERVER: config.syncTrafficModeFromServer !== false,
  };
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
  if (typeof serviceCfg?.faceCameraDeviceId === 'string') {
    next.faceCameraDeviceId = serviceCfg.faceCameraDeviceId;
  }
  if (typeof serviceCfg?.madrakCameraDeviceId === 'string') {
    next.madrakCameraDeviceId = serviceCfg.madrakCameraDeviceId;
  }
  if (typeof serviceCfg?.faceCameraLabel === 'string') {
    next.faceCameraLabel = serviceCfg.faceCameraLabel;
  }
  if (typeof serviceCfg?.madrakCameraLabel === 'string') {
    next.madrakCameraLabel = serviceCfg.madrakCameraLabel;
  }
  if (typeof serviceCfg?.faceCameraMirror === 'boolean') {
    next.faceCameraMirror = serviceCfg.faceCameraMirror;
  }
  if (typeof serviceCfg?.madrakCameraMirror === 'boolean') {
    next.madrakCameraMirror = serviceCfg.madrakCameraMirror;
  }
  if (typeof serviceCfg?.swapDualCameras === 'boolean') {
    next.swapDualCameras = serviceCfg.swapDualCameras;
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
    next.trafficMode = normalizeTrafficModeValue(modeOverride);
    if (launchOpts?.trafficMode) {
      next.syncTrafficModeFromServer = false;
    }
  }

  return next;
}

export interface VideoInputDescriptor {
  deviceId: string;
  label: string;
  groupId?: string;
}

export interface DualCameraSelection {
  faceDevice: VideoInputDescriptor | null;
  madrakDevice: VideoInputDescriptor | null;
  autoDetectedLabels: boolean;
  cameraCount: number;
}

/**
 * Automatically identifies:
 * 1) Tablet built-in front camera for visitor face capture
 * 2) External connected USB webcam for National ID / document scanning
 * Falls back cleanly to configured faceCameraIndex / madrakCameraIndex when labels are ambiguous.
 */
export function selectDualKioskCameras(
  devices: VideoInputDescriptor[],
  indices: {
    faceCameraIndex?: number;
    madrakCameraIndex?: number;
    faceCameraDeviceId?: string;
    madrakCameraDeviceId?: string;
    faceCameraLabel?: string;
    madrakCameraLabel?: string;
    swapDualCameras?: boolean;
  } = {}
): DualCameraSelection {
  const realCams = devices.filter((d) => Boolean(d.deviceId));
  const nonVirtual = realCams.filter(
    (d) => !/\b(obs|virtual|snap camera|manycam|droidcam|ndi)\b/i.test(d.label || '')
  );
  const pool = nonVirtual.length > 0 ? nonVirtual : realCams;

  if (pool.length === 0) {
    return {
      faceDevice: null,
      madrakDevice: null,
      autoDetectedLabels: false,
      cameraCount: 0,
    };
  }

  const findExplicit = (
    preferredId?: string,
    preferredLabel?: string
  ): VideoInputDescriptor | null => {
    const cleanId = (preferredId || '').trim();
    if (cleanId) {
      const byId = realCams.find((d) => d.deviceId === cleanId);
      if (byId) return byId;
    }
    const cleanLabel = (preferredLabel || '').trim().toLowerCase();
    if (cleanLabel) {
      const byExactLabel = realCams.find((d) => (d.label || '').trim().toLowerCase() === cleanLabel);
      if (byExactLabel) return byExactLabel;
    }
    return null;
  };

  const explicitFace = findExplicit(indices.faceCameraDeviceId, indices.faceCameraLabel);
  const explicitMadrak = findExplicit(indices.madrakCameraDeviceId, indices.madrakCameraLabel);

  if (explicitFace || explicitMadrak) {
    const fallbackFace =
      explicitFace ||
      pool.find((d) => d.deviceId !== explicitMadrak?.deviceId) ||
      pool[0] ||
      null;
    const fallbackMadrak =
      explicitMadrak ||
      pool.find((d) => d.deviceId !== fallbackFace?.deviceId) ||
      null;
    if (indices.swapDualCameras && fallbackFace && fallbackMadrak) {
      return {
        faceDevice: fallbackMadrak,
        madrakDevice: fallbackFace,
        autoDetectedLabels: false,
        cameraCount: pool.length,
      };
    }
    return {
      faceDevice: fallbackFace,
      madrakDevice: fallbackMadrak,
      autoDetectedLabels: false,
      cameraCount: pool.length,
    };
  }

  const faceIdxFallback = Math.max(0, Math.min(pool.length - 1, indices.faceCameraIndex ?? 0));
  if (pool.length === 1) {
    return {
      faceDevice: pool[0],
      madrakDevice: null,
      autoDetectedLabels: false,
      cameraCount: 1,
    };
  }

  const scoreForFace = (label: string): number => {
    const l = (label || '').toLowerCase();
    let score = 0;
    if (/(front|user|integrated|built[- ]?in|internal|surface|laptop|easycamera|ir camera|realtek|chicony|sunplus)/.test(l)) {
      score += 4;
    }
    if (/(usb|usb2\.0|uvc|external|logitech|a4tech|genius|c270|c920|hd pro|document|scanner|rear|back|world|environment)/.test(l)) {
      score -= 4;
    }
    return score;
  };

  const scoreForMadrak = (label: string): number => {
    const l = (label || '').toLowerCase();
    let score = 0;
    if (/(usb|usb2\.0|uvc|external|logitech|a4tech|genius|c270|c920|hd pro|document|scanner)/.test(l)) {
      score += 4;
    }
    if (/(rear|back|world|environment)/.test(l)) {
      score += 2;
    }
    if (/(front|user|integrated|built[- ]?in|internal|surface|laptop|easycamera|ir camera)/.test(l)) {
      score -= 4;
    }
    return score;
  };

  const labeledCount = pool.filter((d) => Boolean((d.label || '').trim())).length;
  const faceScores = pool.map((d) => scoreForFace(d.label));
  const madrakScores = pool.map((d) => scoreForMadrak(d.label));
  const hasClearLabelSignal =
    labeledCount >= 2 &&
    (faceScores.some((s) => s !== 0) || madrakScores.some((s) => s !== 0));

  let faceIdx = faceIdxFallback;
  let madrakIdx =
    indices.madrakCameraIndex !== undefined &&
    indices.madrakCameraIndex >= 0 &&
    indices.madrakCameraIndex < pool.length &&
    indices.madrakCameraIndex !== faceIdx
      ? indices.madrakCameraIndex
      : faceIdx === 0
        ? 1
        : 0;

  if (hasClearLabelSignal) {
    let bestPairScore = -Infinity;
    for (let f = 0; f < pool.length; f++) {
      for (let m = 0; m < pool.length; m++) {
        if (f === m) continue;
        // Slight tie-breaker toward configured indices when scores match
        const idxBias =
          (f === faceIdxFallback ? 0.5 : 0) +
          (m === indices.madrakCameraIndex ? 0.5 : 0);
        const total = faceScores[f] + madrakScores[m] + idxBias;
        if (total > bestPairScore) {
          bestPairScore = total;
          faceIdx = f;
          madrakIdx = m;
        }
      }
    }
  }

  const chosenFace = pool[faceIdx] ?? null;
  const chosenMadrak = pool[madrakIdx] ?? null;
  if (indices.swapDualCameras && chosenFace && chosenMadrak) {
    return {
      faceDevice: chosenMadrak,
      madrakDevice: chosenFace,
      autoDetectedLabels: hasClearLabelSignal,
      cameraCount: pool.length,
    };
  }

  return {
    faceDevice: chosenFace,
    madrakDevice: chosenMadrak,
    autoDetectedLabels: hasClearLabelSignal,
    cameraCount: pool.length,
  };
}

export type FaceGuidanceHint =
  | 'no_face'
  | 'move_left'
  | 'move_right'
  | 'move_up'
  | 'move_down'
  | 'come_closer'
  | 'too_close'
  | 'hold_still'
  | 'low_light'
  | 'ready';

export interface FaceQualityCheck {
  passed: boolean;
  hasFace: boolean;
  isCentered: boolean;
  isSharp: boolean;
  isWellLit: boolean;
  hint: FaceGuidanceHint;
  hintTextFa: string;
  faceRect: FaceRect | null;
  sharpness: number;
  meanBrightness: number;
}

const FACE_HINT_TEXT: Record<FaceGuidanceHint, string> = {
  no_face: 'لطفاً مقابل دوربین در مرکز کادر بایستید',
  move_left: 'کمی به سمت چپ حرکت کنید تا چهره در مرکز کادر قرار گیرد',
  move_right: 'کمی به سمت راست حرکت کنید تا چهره در مرکز کادر قرار گیرد',
  move_up: 'کمی سر خود را بالاتر بگیرید یا صاف بایستید',
  move_down: 'کمی سر خود را پایین‌تر بیاورید',
  come_closer: 'لطفاً کمی به دوربین نزدیک‌تر بیایید',
  too_close: 'کمی عقب‌تر بروید تا تمام چهره داخل کادر باشد',
  hold_still: 'تصویر کمی تار است — لطفاً لحظه‌ای ثابت بمانید',
  low_light: 'نور مناسب نیست یا لنز دوربین پوشانده شده است',
  ready: 'چهره به‌خوبی شناسایی شد — لطفاً ثابت بمانید',
};

/**
 * Pure offline RGBA pixel quality + face presence + centering analyzer.
 * Ensures the kiosk waits patiently on detecting_face until a real centered, sharp, well-lit face is present.
 */
export function analyzeFaceFrameData(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  threshold = 50,
  nativeFaceBox?: FaceRect | null
): FaceQualityCheck {
  const safeW = Math.max(16, Math.trunc(width));
  const safeH = Math.max(16, Math.trunc(height));
  const totalPixels = safeW * safeH;
  if (rgba.length < totalPixels * 4) {
    return {
      passed: false,
      hasFace: false,
      isCentered: false,
      isSharp: false,
      isWellLit: false,
      hint: 'no_face',
      hintTextFa: FACE_HINT_TEXT.no_face,
      faceRect: null,
      sharpness: 0,
      meanBrightness: 0,
    };
  }

  const luma = new Float32Array(totalPixels);
  let brightnessSum = 0;

  let skinCount = 0;
  let skinMinX = safeW;
  let skinMaxX = 0;
  let skinMinY = safeH;
  let skinMaxY = 0;
  let skinSumX = 0;
  let skinSumY = 0;

  for (let y = 0; y < safeH; y++) {
    for (let x = 0; x < safeW; x++) {
      const p = (y * safeW + x) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      luma[y * safeW + x] = yVal;
      brightnessSum += yVal;

      // YCbCr skin chrominance band (robust across indoor courthouse lighting)
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      if (yVal > 45 && cb >= 77 && cb <= 129 && cr >= 133 && cr <= 176 && r > g && r > b) {
        skinCount++;
        skinSumX += x;
        skinSumY += y;
        if (x < skinMinX) skinMinX = x;
        if (x > skinMaxX) skinMaxX = x;
        if (y < skinMinY) skinMinY = y;
        if (y > skinMaxY) skinMaxY = y;
      }
    }
  }

  const meanBrightness = Math.round((brightnessSum / totalPixels) * 10) / 10;
  const isWellLit = meanBrightness >= 24 && meanBrightness <= 246;

  // Resolve face bounding box (prefer native Shape Detection API FaceDetector if available)
  let faceRect: FaceRect | null = null;
  if (nativeFaceBox && nativeFaceBox.width > 10 && nativeFaceBox.height > 10) {
    faceRect = nativeFaceBox;
  } else {
    const skinRatio = skinCount / totalPixels;
    if (skinRatio >= 0.025 && skinRatio <= 0.72 && skinMaxX > skinMinX && skinMaxY > skinMinY) {
      // Tighten around centroid to avoid outlier background warm pixels
      const cx = skinSumX / skinCount;
      const cy = skinSumY / skinCount;
      const rawW = skinMaxX - skinMinX + 1;
      const rawH = skinMaxY - skinMinY + 1;
      const clampedW = Math.min(rawW, Math.round(safeW * 0.68));
      const clampedH = Math.min(rawH, Math.round(safeH * 0.78));
      const rx = Math.max(0, Math.min(safeW - clampedW, Math.round(cx - clampedW / 2)));
      const ry = Math.max(0, Math.min(safeH - clampedH, Math.round(cy - clampedH / 2)));

      // Check internal facial luminance variance (distinguishes real face features from flat beige wall)
      let fSum = 0;
      let fSqSum = 0;
      let fSamples = 0;
      for (let fy = ry; fy < ry + clampedH; fy++) {
        for (let fx = rx; fx < rx + clampedW; fx++) {
          const val = luma[fy * safeW + fx];
          fSum += val;
          fSqSum += val * val;
          fSamples++;
        }
      }
      const fMean = fSamples > 0 ? fSum / fSamples : 0;
      const fStdDev =
        fSamples > 0 ? Math.sqrt(Math.max(0, fSqSum / fSamples - fMean * fMean)) : 0;
      if (fStdDev >= 11) {
        faceRect = { x: rx, y: ry, width: clampedW, height: clampedH };
      }
    }
  }

  // Laplacian sharpness inside face bounding box (or center 50% if no face box yet)
  const sx = faceRect ? Math.max(1, Math.trunc(faceRect.x)) : Math.max(1, Math.trunc(safeW * 0.25));
  const sy = faceRect ? Math.max(1, Math.trunc(faceRect.y)) : Math.max(1, Math.trunc(safeH * 0.2));
  const ex = faceRect
    ? Math.min(safeW - 2, Math.trunc(faceRect.x + faceRect.width))
    : Math.min(safeW - 2, Math.trunc(safeW * 0.75));
  const ey = faceRect
    ? Math.min(safeH - 2, Math.trunc(faceRect.y + faceRect.height))
    : Math.min(safeH - 2, Math.trunc(safeH * 0.8));

  let lapSum = 0;
  let lapCount = 0;
  for (let y = sy; y <= ey; y++) {
    for (let x = sx; x <= ex; x++) {
      const idx = y * safeW + x;
      const lap = Math.abs(
        -4 * luma[idx] + luma[idx - 1] + luma[idx + 1] + luma[idx - safeW] + luma[idx + safeW]
      );
      lapSum += lap;
      lapCount++;
    }
  }
  const sharpness = Math.round((lapSum / Math.max(1, lapCount)) * 10) / 10;
  const isSharp = sharpness >= 5.0;

  if (!isWellLit) {
    return {
      passed: false,
      hasFace: false,
      isCentered: false,
      isSharp,
      isWellLit: false,
      hint: 'low_light',
      hintTextFa: FACE_HINT_TEXT.low_light,
      faceRect,
      sharpness,
      meanBrightness,
    };
  }

  if (!faceRect) {
    return {
      passed: false,
      hasFace: false,
      isCentered: false,
      isSharp,
      isWellLit,
      hint: 'no_face',
      hintTextFa: FACE_HINT_TEXT.no_face,
      faceRect: null,
      sharpness,
      meanBrightness,
    };
  }

  const areaRatio = (faceRect.width * faceRect.height) / totalPixels;
  if (areaRatio < 0.03) {
    return {
      passed: false,
      hasFace: true,
      isCentered: false,
      isSharp,
      isWellLit,
      hint: 'come_closer',
      hintTextFa: FACE_HINT_TEXT.come_closer,
      faceRect,
      sharpness,
      meanBrightness,
    };
  }
  if (areaRatio > 0.65) {
    return {
      passed: false,
      hasFace: true,
      isCentered: false,
      isSharp,
      isWellLit,
      hint: 'too_close',
      hintTextFa: FACE_HINT_TEXT.too_close,
      faceRect,
      sharpness,
      meanBrightness,
    };
  }

  // Scale Root.cs threshold (baseline 640x480) to analyzed frame resolution
  const scaledThresholdX = Math.max(10, (threshold / 640) * safeW);
  const scaledThresholdY = Math.max(10, (threshold / 480) * safeH);
  const faceCx = faceRect.x + faceRect.width / 2;
  const faceCy = faceRect.y + faceRect.height / 2;
  const dx = faceCx - safeW / 2;
  const dy = faceCy - safeH / 2;

  const isCentered =
    Math.abs(dx) <= scaledThresholdX && Math.abs(dy) <= scaledThresholdY;

  if (!isCentered) {
    const hint: FaceGuidanceHint =
      Math.abs(dx) >= Math.abs(dy)
        ? dx > 0
          ? 'move_left'
          : 'move_right'
        : dy > 0
          ? 'move_up'
          : 'move_down';
    return {
      passed: false,
      hasFace: true,
      isCentered: false,
      isSharp,
      isWellLit,
      hint,
      hintTextFa: FACE_HINT_TEXT[hint],
      faceRect,
      sharpness,
      meanBrightness,
    };
  }

  if (!isSharp) {
    return {
      passed: false,
      hasFace: true,
      isCentered: true,
      isSharp: false,
      isWellLit,
      hint: 'hold_still',
      hintTextFa: FACE_HINT_TEXT.hold_still,
      faceRect,
      sharpness,
      meanBrightness,
    };
  }

  return {
    passed: true,
    hasFace: true,
    isCentered: true,
    isSharp: true,
    isWellLit: true,
    hint: 'ready',
    hintTextFa: FACE_HINT_TEXT.ready,
    faceRect,
    sharpness,
    meanBrightness,
  };
}

export interface DocumentSlotAnalysis {
  detected: boolean;
  diffScore: number;
  coverage: number;
  sharpness: number;
}

/**
 * Compares live USB document webcam frame against the empty tray baseline
 * (parallels ColorSignatureClassifier.AbsDiff + Coverage + Sharpness).
 */
export function analyzeDocumentSlotFrame(
  currentRgba: ArrayLike<number>,
  baselineRgba: ArrayLike<number>,
  width: number,
  height: number
): DocumentSlotAnalysis {
  const safeW = Math.max(16, Math.trunc(width));
  const safeH = Math.max(16, Math.trunc(height));
  const totalPixels = safeW * safeH;
  if (currentRgba.length < totalPixels * 4 || baselineRgba.length < totalPixels * 4) {
    return { detected: false, diffScore: 0, coverage: 0, sharpness: 0 };
  }

  const gray = new Float32Array(totalPixels);
  let diffSum = 0;
  let changedPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const curLuma = 0.299 * currentRgba[p] + 0.587 * currentRgba[p + 1] + 0.114 * currentRgba[p + 2];
    const baseLuma = 0.299 * baselineRgba[p] + 0.587 * baselineRgba[p + 1] + 0.114 * baselineRgba[p + 2];
    gray[i] = curLuma;
    const diff = Math.abs(curLuma - baseLuma);
    diffSum += diff;
    if (diff > 24) changedPixels++;
  }

  let lapSum = 0;
  let lapCount = 0;
  for (let y = 1; y < safeH - 1; y++) {
    for (let x = 1; x < safeW - 1; x++) {
      const idx = y * safeW + x;
      const lap = Math.abs(
        -4 * gray[idx] + gray[idx - 1] + gray[idx + 1] + gray[idx - safeW] + gray[idx + safeW]
      );
      lapSum += lap;
      lapCount++;
    }
  }

  const diffScore = Math.round((diffSum / totalPixels) * 10) / 10;
  const coverage = Math.round((changedPixels / totalPixels) * 1000) / 1000;
  const sharpness = Math.round((lapSum / Math.max(1, lapCount)) * 10) / 10;

  return {
    detected: diffScore >= 12 && coverage >= 0.08 && coverage <= 0.96 && sharpness >= 4.5,
    diffScore,
    coverage,
    sharpness,
  };
}

export type CameraRotationDeg = 0 | 90 | 180 | 270;

/**
 * Normalizes any hardware rotation setting (e.g. -90, 90, 180, 270, 360)
 * into a canonical clockwise angle 0 | 90 | 180 | 270.
 */
export function normalizeCameraRotationDeg(deg: number | undefined): CameraRotationDeg {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return 0;
  const snapped = Math.round(deg / 90) * 90;
  const mod = ((snapped % 360) + 360) % 360;
  if (mod === 90) return 90;
  if (mod === 180) return 180;
  if (mod === 270) return 270;
  return 0;
}

/**
 * Steps a camera rotation by +90° or -90° at runtime.
 */
export function rotateCameraStep90(
  currentDeg: number | undefined,
  delta: 90 | -90 = 90
): CameraRotationDeg {
  return normalizeCameraRotationDeg(normalizeCameraRotationDeg(currentDeg) + delta);
}

/**
 * Returns transform-based CSS classes (Edge 80+ / Windows 7-11 compatible)
 * to render a live <video> or fallback <img> element rotated cleanly without inline styles.
 */
export function getCameraVideoRotationClasses(
  degInput: number | undefined,
  mode: 'cover-fullscreen' | 'contain-frame'
): string {
  const deg = normalizeCameraRotationDeg(degInput);
  if (mode === 'cover-fullscreen') {
    switch (deg) {
      case 90:
        return 'kiosk-cam-cover-90';
      case 180:
        return 'kiosk-cam-cover-180';
      case 270:
        return 'kiosk-cam-cover-270';
      default:
        return 'kiosk-cam-cover-0';
    }
  }

  switch (deg) {
    case 90:
      return 'kiosk-cam-contain-90';
    case 180:
      return 'kiosk-cam-contain-180';
    case 270:
      return 'kiosk-cam-contain-270';
    default:
      return 'kiosk-cam-contain-0';
  }
}

/**
 * Computes a stable fingerprint of camera-related configuration keys so that
 * external `.env` / `App.config` edits cleanly override stale browser localStorage cache.
 */
export function buildCameraConfigFingerprint(cfg: {
  faceCameraIndex?: number;
  madrakCameraIndex?: number;
  faceCameraDeviceId?: string;
  madrakCameraDeviceId?: string;
  faceCameraLabel?: string;
  madrakCameraLabel?: string;
  faceCameraRotation?: number;
  madrakCameraRotationCart?: number;
  madrakCameraRotationDocs?: number;
  faceCameraMirror?: boolean;
  madrakCameraMirror?: boolean;
  swapDualCameras?: boolean;
  faceCenterThreshold?: number;
} | null | undefined): string {
  if (!cfg) return '';
  return JSON.stringify({
    fi: cfg.faceCameraIndex ?? null,
    mi: cfg.madrakCameraIndex ?? null,
    fd: cfg.faceCameraDeviceId ?? '',
    md: cfg.madrakCameraDeviceId ?? '',
    fl: cfg.faceCameraLabel ?? '',
    ml: cfg.madrakCameraLabel ?? '',
    fr: cfg.faceCameraRotation !== undefined ? normalizeCameraRotationDeg(cfg.faceCameraRotation) : null,
    mc: cfg.madrakCameraRotationCart !== undefined ? normalizeCameraRotationDeg(cfg.madrakCameraRotationCart) : null,
    mdo: cfg.madrakCameraRotationDocs !== undefined ? normalizeCameraRotationDeg(cfg.madrakCameraRotationDocs) : null,
    fm: cfg.faceCameraMirror ?? null,
    mm: cfg.madrakCameraMirror ?? null,
    sw: cfg.swapDualCameras ?? null,
    ft: cfg.faceCenterThreshold ?? null,
  });
}

export interface SanitizedPrintReceipt {
  ticketNumber: string;
  branchName: string;
  gateNumber: string;
  jalaliDate: string;
  timeStr: string;
  printerName: string;
  departmentName?: string;
  departmentLocation?: string;
  hostName?: string;
  visitorName?: string;
  companionsCount: number;
  trackingCode?: string;
}

/**
 * Validates and sanitizes receipt fields before handing them to the local thermal printer service.
 */
export function sanitizeReceiptForPrint(raw: unknown): SanitizedPrintReceipt | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const cleanText = (val: unknown, maxLen: number): string =>
    typeof val === 'string' || typeof val === 'number'
      ? String(val)
          .replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ')
          .trim()
          .slice(0, maxLen)
      : '';

  const ticketNumber = cleanText(src.ticketNumber, 32);
  if (!ticketNumber || ticketNumber === '0') return null;

  const branchName = cleanText(src.branchName, 120) || 'مجتمع قضایی دادبان';
  const gateNumber = cleanText(src.gateNumber, 16) || '1';
  const jalaliDate = cleanText(src.jalaliDate, 32) || '';
  const timeStr = cleanText(src.timeStr, 32) || '';
  const printerName = cleanText(src.printerName, 120) || 'POS80';
  const departmentName = cleanText(src.departmentName, 120) || undefined;
  const departmentLocation = cleanText(src.departmentLocation, 140) || undefined;
  const hostName = cleanText(src.hostName, 80) || undefined;
  const visitorName = cleanText(src.visitorName, 80) || undefined;
  const trackingCode = cleanText(src.trackingCode, 64) || undefined;
  const rawComp = Number(src.companionsCount ?? 0);
  const companionsCount = Number.isFinite(rawComp) && rawComp > 0 ? Math.min(20, Math.trunc(rawComp)) : 0;

  return {
    ticketNumber,
    branchName,
    gateNumber,
    jalaliDate,
    timeStr,
    printerName,
    departmentName,
    departmentLocation,
    hostName,
    visitorName,
    companionsCount,
    trackingCode,
  };
}

export type CameraFailoverReason =
  | 'all_ok'
  | 'probe_pending'
  | 'simulation'
  | 'madrak_down_single_face'
  | 'face_down_single_card'
  | 'both_cameras_down_fast2';

export interface CameraFailoverDecision {
  configuredMode: KioskTrafficMode;
  effectiveMode: KioskTrafficMode;
  singleCameraMode: 'none' | 'face_only' | 'card_only';
  failoverActive: boolean;
  reason: CameraFailoverReason;
  logMessageFa: string | null;
}

/**
 * Returns true if a MediaStream-like object has at least one live video track.
 */
export function hasStreamLiveVideoTrack(
  stream: { getVideoTracks?: () => Array<{ readyState?: string }> } | null | undefined
): boolean {
  if (!stream || typeof stream.getVideoTracks !== 'function') return false;
  try {
    const tracks = stream.getVideoTracks();
    return tracks.some((t) => !t?.readyState || t.readyState === 'live');
  } catch {
    return false;
  }
}

/**
 * Decides the effective kiosk operating mode based on live camera health:
 * - Both cameras healthy: preserve configured mode.
 * - Only face camera healthy: continue with face camera only (`fast_1`).
 * - Only document/card camera healthy: continue with card camera only (`card_only` -> `normal_no_match`).
 * - Both cameras disconnected/broken: automatically switch to `fast_2` (no-photo instant ticket).
 * Non-live simulation mode or incomplete initial probe keeps configuredMode unchanged.
 */
export function resolveCameraFailoverMode(input: {
  configuredMode: KioskTrafficMode;
  hasFaceCamera: boolean;
  hasMadrakCamera: boolean;
  camerasProbed: boolean;
  isLiveMode: boolean;
}): CameraFailoverDecision {
  const { configuredMode, hasFaceCamera, hasMadrakCamera, camerasProbed, isLiveMode } = input;

  if (!isLiveMode) {
    return {
      configuredMode,
      effectiveMode: configuredMode,
      singleCameraMode: 'none',
      failoverActive: false,
      reason: 'simulation',
      logMessageFa: null,
    };
  }

  if (!camerasProbed) {
    return {
      configuredMode,
      effectiveMode: configuredMode,
      singleCameraMode: 'none',
      failoverActive: false,
      reason: 'probe_pending',
      logMessageFa: null,
    };
  }

  // Both cameras offline/broken -> switch directly to fast_2
  if (!hasFaceCamera && !hasMadrakCamera) {
    return {
      configuredMode,
      effectiveMode: 'fast_2',
      singleCameraMode: 'none',
      failoverActive: configuredMode !== 'fast_2',
      reason: 'both_cameras_down_fast2',
      logMessageFa:
        configuredMode !== 'fast_2'
          ? 'هر دو دوربین قطع یا خراب است — سوئیچ خودکار به تردد سریع نوع ۲'
          : null,
    };
  }

  // Configured fast_2 doesn't need cameras at all
  if (configuredMode === 'fast_2') {
    return {
      configuredMode,
      effectiveMode: 'fast_2',
      singleCameraMode: 'none',
      failoverActive: false,
      reason: 'all_ok',
      logMessageFa: null,
    };
  }

  // Document/card camera offline, face camera healthy -> continue with face camera only (fast_1)
  if (hasFaceCamera && !hasMadrakCamera) {
    const needsSwitch = configuredMode === 'normal' || configuredMode === 'normal_no_match';
    return {
      configuredMode,
      effectiveMode: needsSwitch ? 'fast_1' : configuredMode,
      singleCameraMode: needsSwitch ? 'face_only' : 'none',
      failoverActive: needsSwitch,
      reason: 'madrak_down_single_face',
      logMessageFa: needsSwitch
        ? 'دوربین کارت ملی قطع است — ادامه کار با یک دوربین (چهره / سریع ۱)'
        : null,
    };
  }

  // Face camera offline, document/card camera healthy -> continue with card camera only
  if (!hasFaceCamera && hasMadrakCamera) {
    return {
      configuredMode,
      effectiveMode: 'normal_no_match',
      singleCameraMode: 'card_only',
      failoverActive: true,
      reason: 'face_down_single_card',
      logMessageFa: 'دوربین چهره قطع است — ادامه کار با یک دوربین (کارت ملی بدون تطبیق)',
    };
  }

  return {
    configuredMode,
    effectiveMode: configuredMode,
    singleCameraMode: 'none',
    failoverActive: false,
    reason: 'all_ok',
    logMessageFa: null,
  };
}

/**
 * Returns true if the local server returned a status indicating an endpoint does
 * not exist on an older backend version (404/405), so clients can fall back quietly.
 */
export function shouldDisableEndpointAfterStatus(status?: number): boolean {
  return status === 404 || status === 405;
}

/**
 * Formats a compact hardware health string compatible with legacy/new HealthReport.Status.
 */
export function buildClientHealthStatusString(input: {
  hasFaceCamera: boolean;
  hasMadrakCamera: boolean;
  failoverReason: CameraFailoverReason;
  effectiveMode: KioskTrafficMode;
  printerWarning?: string;
  online: boolean;
}): string {
  const parts = [
    input.online ? 'ONLINE' : 'OFFLINE',
    `mode=${input.effectiveMode}`,
    `face=${input.hasFaceCamera ? 'ok' : 'down'}`,
    `card=${input.hasMadrakCamera ? 'ok' : 'down'}`,
    `failover=${input.failoverReason}`,
  ];
  if (input.printerWarning && input.printerWarning.trim()) {
    parts.push('printer=warn');
  }
  return parts.join(';');
}

function parseHHMMToMinutes(value: string | undefined): number | null {
  if (!value || typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

/**
 * Checks whether local time falls inside configured operating "quiet hours"
 * (supports overnight ranges such as 22:00 -> 06:00). Client-side only; zero backend dependency.
 */
export function isWithinQuietHours(
  now: Date,
  enabled?: boolean,
  startHHMM = '22:00',
  endHHMM = '06:00'
): boolean {
  if (!enabled) return false;
  const start = parseHHMMToMinutes(startHHMM);
  const end = parseHHMMToMinutes(endHHMM);
  if (start === null || end === null || start === end) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight span (e.g., 22:00 -> 06:00)
  return current >= start || current < end;
}

/**
 * Decides whether a safe nightly idle browser reload should happen once per calendar day
 * (default 03:00-03:04 local time) to reclaim memory on 24/7 kiosks.
 */
export function shouldPerformNightlyRefresh(input: {
  now: Date;
  enabled: boolean;
  lastRefreshDateKey: string | null;
  isIdle: boolean;
  targetHour?: number;
}): { shouldRefresh: boolean; dateKey: string } {
  const { now, enabled, lastRefreshDateKey, isIdle, targetHour = 3 } = input;
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const dateKey = `${y}-${m}-${d}`;
  if (!enabled || !isIdle) {
    return { shouldRefresh: false, dateKey };
  }
  if (lastRefreshDateKey === dateKey) {
    return { shouldRefresh: false, dateKey };
  }
  const inWindow = now.getHours() === targetHour && now.getMinutes() < 5;
  return { shouldRefresh: inWindow, dateKey };
}

export type OfflineRetryEventKind = 'help_request' | 'health_report';

export interface OfflineRetryEvent {
  id: string;
  kind: OfflineRetryEventKind;
  createdAtMs: number;
  expiresAtMs: number;
  attempts: number;
  payload: Record<string, unknown>;
}

const OFFLINE_QUEUE_MAX_ITEMS = 20;

/**
 * Safely enqueues ONLY non-gate-opening events (`help_request`, `health_report`).
 * Gate-opening entries are intentionally excluded so gates never open late after a visitor leaves.
 */
export function enqueueOfflineRetryEvent(
  existing: OfflineRetryEvent[],
  event: Omit<OfflineRetryEvent, 'attempts' | 'expiresAtMs'>,
  ttlMs?: number
): OfflineRetryEvent[] {
  const cleaned = pruneExpiredOfflineEvents(existing, event.createdAtMs);
  const resolvedTtl =
    ttlMs ?? (event.kind === 'help_request' ? 2 * 60 * 1000 : 15 * 60 * 1000);
  const nextItem: OfflineRetryEvent = {
    ...event,
    attempts: 0,
    expiresAtMs: event.createdAtMs + resolvedTtl,
  };

  // Deduplicate: keep only the latest health_report, and avoid duplicate help_request IDs
  const filtered = cleaned.filter((item) => {
    if (event.kind === 'health_report' && item.kind === 'health_report') return false;
    return item.id !== event.id;
  });

  const combined = [...filtered, nextItem];
  if (combined.length <= OFFLINE_QUEUE_MAX_ITEMS) return combined;
  return combined.slice(combined.length - OFFLINE_QUEUE_MAX_ITEMS);
}

/**
 * Drops expired or over-retried queued events.
 */
export function pruneExpiredOfflineEvents(
  items: OfflineRetryEvent[],
  nowMs: number,
  maxAttempts = 4
): OfflineRetryEvent[] {
  return items.filter(
    (item) =>
      item &&
      typeof item.id === 'string' &&
      item.expiresAtMs > nowMs &&
      item.attempts < maxAttempts
  );
}

/**
 * Returns true if the target URL path belongs to a Dadban Kiosk / Legacy / Microservices / SignalR
 * endpoint that requires the `X-Kiosk-Key` device authentication header.
 */
export function requiresKioskApiKeyHeader(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const rawPath = parsed.pathname.toLowerCase();
    const cleanPath = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;

    // Match root AND IIS/reverse-proxy subpath-prefixed Dadban endpoints that accept X-Kiosk-Key or JWT:
    // - /api/Kiosk/* & /Kiosk/* (Config, TrafficMode, Branches, Liveness, Compare, Verify, FastEntry,
    //   Fast1, Fast2, NormalNoCompare, PreRegister, PreSelectVisit, Queue/*, Health, HelpRequest, OpenGate)
    // - /ImageUpload/upload, /upload, /upload/, /api/Microservices/compare
    // - /liveness, /liveness/, /api/Microservices/liveness
    // - /Device/OpenGate
    // - /message, /message/negotiate
    // Anonymous endpoints (/Device/Ping, /UiData/BranchName) intentionally return false.
    if (
      /(?:^|\/)(?:api\/)?kiosk(?:\/|$)/.test(cleanPath) ||
      /(?:^|\/)(?:api\/)?imageupload\/upload(?:\/|$)/.test(cleanPath) ||
      /(?:^|\/)(?:api\/)?upload(?:\/|$)/.test(cleanPath) ||
      /(?:^|\/)(?:api\/)?liveness(?:\/|$)/.test(cleanPath) ||
      /(?:^|\/)api\/microservices\/(?:compare|liveness)(?:\/|$)/.test(cleanPath) ||
      /(?:^|\/)(?:api\/)?device\/opengate(?:\/|$)/.test(cleanPath) ||
      /(?:^|\/)message(?:\/|$)/.test(cleanPath)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Restricts sending the private `DADBAN_KIOSK_API_KEY` / JWT only to the trusted Dadban backend host(s)
 * configured on the server OR private RFC1918/loopback/intranet LAN hosts so an untrusted public
 * URL can never exfiltrate the kiosk credential, while still working when an operator updates the
 * LAN server IP or intranet hostname from the kiosk UI/App.config without editing .env.
 */
export function isHostAllowedForKioskKey(
  targetUrl: string,
  trustedBackendUrls: ReadonlyArray<string | undefined | null>
): boolean {
  try {
    const target = new URL(targetUrl);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
    const targetHost = target.hostname.toLowerCase();

    // Always allow private LAN / loopback / single-label intranet hostnames
    if (
      /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.|localhost$|::1$|\[::1\]$)/i.test(
        targetHost
      ) ||
      /^[a-z0-9-]+$/i.test(targetHost) ||
      /\.(local|lan|internal|intranet|corp|home\.arpa)$/i.test(targetHost)
    ) {
      return true;
    }

    const allowedHosts = new Set<string>();
    for (const candidate of trustedBackendUrls) {
      if (!candidate || typeof candidate !== 'string') continue;
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
        allowedHosts.add(parsed.hostname.toLowerCase());
      } catch {
        // Ignore malformed configured URL
      }
    }

    return allowedHosts.has(targetHost);
  } catch {
    return false;
  }
}

/**
 * Builds the `X-Kiosk-Key` (+ `X-Api-Key` compatibility) and optional `Authorization: Bearer <JWT>`
 * header map strictly when a credential is configured, the endpoint requires kiosk auth, and the host
 * is a trusted Dadban backend or private LAN/intranet host.
 */
export function buildKioskAuthHeaders(
  targetUrl: string,
  apiKey: string | undefined,
  trustedBackendUrls: ReadonlyArray<string | undefined | null>,
  jwtToken?: string
): Record<string, string> {
  const key = (apiKey || '').trim();
  const cleanJwt = (jwtToken || '').trim().replace(/^Bearer\s+/i, '').trim();
  if (!key && !cleanJwt) return {};
  if (!requiresKioskApiKeyHeader(targetUrl)) return {};
  if (!isHostAllowedForKioskKey(targetUrl, trustedBackendUrls)) return {};
  const headers: Record<string, string> = {};
  if (key) {
    headers['X-Kiosk-Key'] = key;
    headers['X-Api-Key'] = key;
  }
  if (cleanJwt) {
    headers['Authorization'] = `Bearer ${cleanJwt}`;
  }
  return headers;
}

/**
 * Prepares authenticated SignalR `/message` connection options sending the key both in the
 * `X-Kiosk-Key` (+ `X-Api-Key`) headers and as `?kiosk_key=<key>` (and optional JWT in
 * `Authorization: Bearer <jwt>` + `?access_token=<jwt>`).
 * Callers must keep the original unauthenticated `hubUrl` for logs and client events.
 */
export function buildAuthenticatedSignalRHubUrl(
  hubUrl: string,
  apiKey: string | undefined,
  trustedBackendUrls: ReadonlyArray<string | undefined | null>,
  jwtToken?: string
): { connectUrl: string; headers: Record<string, string>; authenticated: boolean } {
  const key = (apiKey || '').trim();
  const cleanJwt = (jwtToken || '').trim().replace(/^Bearer\s+/i, '').trim();
  if ((!key && !cleanJwt) || !isHostAllowedForKioskKey(hubUrl, trustedBackendUrls)) {
    return { connectUrl: hubUrl, headers: {}, authenticated: false };
  }
  try {
    const parsed = new URL(hubUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { connectUrl: hubUrl, headers: {}, authenticated: false };
    }
    const headers: Record<string, string> = {};
    if (key) {
      parsed.searchParams.set('kiosk_key', key);
      headers['X-Kiosk-Key'] = key;
      headers['X-Api-Key'] = key;
    }
    if (cleanJwt) {
      parsed.searchParams.set('access_token', cleanJwt);
      headers['Authorization'] = `Bearer ${cleanJwt}`;
    }
    return {
      connectUrl: parsed.toString(),
      headers,
      authenticated: true,
    };
  } catch {
    return { connectUrl: hubUrl, headers: {}, authenticated: false };
  }
}

/**
 * Redacts `kiosk_key`, `access_token`, and `Bearer` credentials from error/log strings so secrets never leak.
 */
export function redactKioskKeyFromText(text: string): string {
  return text
    .replace(/([?&](?:kiosk_key|access_token)=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[^\s"',}]+/gi, '$1[REDACTED]');
}

export type KioskKeyDiagnosticState = 'sent' | 'empty' | 'host_blocked' | 'not_applicable';

const INVISIBLE_ENV_CHARS_RE = /[\uFEFF\u200B-\u200F\u202A-\u202E\u2060\r\n]/g;

/**
 * Cleans a candidate kiosk secret (API key or JWT) without truncating valid `#`, `=`, `$`, `\`, or `MY_*` keys.
 * Strips invisible BOM/zero-width characters copied from Windows/chat editors and rejects only explicit placeholders.
 */
export function sanitizeKioskSecretValue(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let val = raw.replace(INVISIBLE_ENV_CHARS_RE, '').trim();
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).replace(INVISIBLE_ENV_CHARS_RE, '').trim();
  }
  if (!val) return '';
  if (
    /^<.*>$/.test(val) ||
    /^(?:MY_GEMINI_API_KEY|MY_APP_URL|CHANGE_ME|REPLACE_ME|YOUR_(?:API|KIOSK|SECRET)_KEY(?:_HERE)?)$/i.test(
      val
    )
  ) {
    return '';
  }
  return val;
}

/**
 * Literally parses secret keys from raw `.env` text matching standard ASP.NET Core / C# `.env` loaders.
 * Unlike `dotenv.parse()`, this NEVER truncates unquoted `#` inside a secret (e.g. `Abc#123!`),
 * NEVER expands `\n`/`\r`/`\t` inside double quotes, and preserves trailing `=` / `==` base64 padding.
 */
export function parseRawEnvSecretValue(
  rawEnvText: string,
  orderedKeyNames: ReadonlyArray<string>
): { keyName: string; value: string } | null {
  if (!rawEnvText || orderedKeyNames.length === 0) return null;
  const wantedMap = new Map<string, string>();
  for (const name of orderedKeyNames) {
    wantedMap.set(name.toUpperCase(), name);
  }

  const foundValues = new Map<string, string>();
  const lines = rawEnvText.split(/\r?\n/);

  for (const rawLine of lines) {
    const cleanedLine = rawLine.replace(/^\uFEFF/, '').trim();
    if (!cleanedLine || cleanedLine.startsWith('#')) continue;
    const eqIdx = cleanedLine.indexOf('=');
    if (eqIdx <= 0) continue;

    const rawKey = cleanedLine
      .slice(0, eqIdx)
      .replace(INVISIBLE_ENV_CHARS_RE, '')
      .trim()
      .replace(/^export\s+/i, '')
      .trim()
      .toUpperCase();
    if (!wantedMap.has(rawKey)) continue;

    let rawVal = cleanedLine.slice(eqIdx + 1).replace(INVISIBLE_ENV_CHARS_RE, '').trim();
    const isQuoted =
      rawVal.length >= 2 &&
      ((rawVal.startsWith('"') && rawVal.endsWith('"')) ||
        (rawVal.startsWith("'") && rawVal.endsWith("'")));
    if (isQuoted) {
      rawVal = rawVal.slice(1, -1);
    } else {
      // Only strip an inline comment when `#` is preceded by whitespace (e.g. `secret123 # comment`).
      // Keep `#` directly inside the secret (e.g. `Dadban#2026!Key`) intact!
      rawVal = rawVal.replace(/\s+#.*$/, '');
    }

    const sanitized = sanitizeKioskSecretValue(rawVal);
    if (sanitized) {
      foundValues.set(rawKey, sanitized);
    }
  }

  for (const name of orderedKeyNames) {
    const val = foundValues.get(name.toUpperCase());
    if (val) {
      return { keyName: name, value: val };
    }
  }
  return null;
}

function extractUpstreamErrorMessage(trimmedRedacted: string): string {
  if (!trimmedRedacted || trimmedRedacted.startsWith('<')) return '';
  try {
    const parsed = JSON.parse(trimmedRedacted) as Record<string, unknown>;
    const msg =
      parsed.message ??
      parsed.Message ??
      parsed.error ??
      parsed.Error ??
      parsed.detail ??
      parsed.Detail ??
      parsed.title ??
      parsed.Title;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim();
    }
  } catch {
    if (trimmedRedacted.length <= 180) {
      return trimmedRedacted;
    }
  }
  return '';
}

/**
 * Formats upstream HTTP status & response body into an actionable Persian message
 * without leaking secrets, so operators immediately see 401 API-key mismatches or backend errors.
 */
export function formatKioskHttpErrorFa(
  status: number,
  rawBody?: string,
  kioskKeyState?: KioskKeyDiagnosticState,
  kioskKeyMeta?: string
): string {
  const trimmed = redactKioskKeyFromText((rawBody || '').replace(/^\uFEFF/, '').trim());
  const upstreamMsg = extractUpstreamErrorMessage(trimmed);
  const mentionsApiKey = /api[\s_-]*key|x-kiosk-key|kiosk[\s_-]*key|کلید|سکرت/i.test(trimmed);
  const safeMeta = kioskKeyMeta ? redactKioskKeyFromText(kioskKeyMeta).trim() : '';

  if (status === 401 || (mentionsApiKey && kioskKeyState === 'empty')) {
    if (kioskKeyState === 'empty') {
      return 'کلید DADBAN_KIOSK_API_KEY در فایل .env کیوسک خالی است — مقدار دقیق کلید سرور را در .env کیوسک وارد کنید (۴۰۱)';
    }
    if (kioskKeyState === 'host_blocked') {
      return 'ارسال X-Kiosk-Key به این آدرس مجاز نبود — آدرس سرور را در KIOSK_API_BASE فایل .env تنظیم کنید (۴۰۱)';
    }
    const isGenericUnauthorized = /^unauthorized$/i.test(upstreamMsg);
    const baseMsg =
      upstreamMsg && !isGenericUnauthorized
        ? `${upstreamMsg} — کلید DADBAN_KIOSK_API_KEY را در .env کیوسک و سرور بررسی کنید (۴۰۱)`
        : 'خطای احراز هویت دستگاه (۴۰۱) — کلید DADBAN_KIOSK_API_KEY در فایل .env کیوسک با سرور هم‌مقدار نیست یا تنظیم نشده است';
    return safeMeta ? `${baseMsg} [${safeMeta}]` : baseMsg;
  }
  if (status === 403) {
    return upstreamMsg
      ? `${upstreamMsg} (۴۰۳)`
      : 'عدم مجوز دسترسی دستگاه (۴۰۳) — دسترسی این کیوسک در سرور مسدود یا غیرمجاز است';
  }
  if (status === 502 || status === 504 || status === 0) {
    return 'خطا در ارتباط با سرور مرکزی';
  }

  if (upstreamMsg) {
    return status >= 400 ? `${upstreamMsg} (HTTP ${status})` : upstreamMsg;
  }

  if (status === 404) {
    return 'مسیر درخواستی در سرور مرکزی یافت نشد (۴۰۴)';
  }
  if (status >= 500) {
    return `خطای داخلی سرور مرکزی (HTTP ${status})`;
  }
  if (status >= 400) {
    return `درخواست توسط سرور پذیرفته نشد (HTTP ${status})`;
  }
  return 'خطا در ثبت تردد در سرور';
}



