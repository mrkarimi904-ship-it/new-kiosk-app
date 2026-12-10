import {
  SAMPLE_KIOSK_BRANCHES,
  buildKioskBranchesUrl,
  buildKioskCompareUrl,
  buildKioskConfigUrl,
  buildKioskHealthUrl,
  buildKioskLivenessUrl,
  buildKioskPreRegisterUrl,
  buildKioskQueueUrl,
  buildOpenGateUrl,
  buildUploadUrl,
  parseVerificationResponse,
} from '../core/kioskLogic';
import type {
  GateConfig,
  HealthReport,
  KioskBranch,
  KioskPublicConfig,
  KioskQueueRecord,
  MadrakType,
  PreRegisterPayload,
  VerificationResult,
} from '../core/types';

export interface UploadResponsePayload {
  url: string;
  rawBody: string;
  parsed: VerificationResult;
  networkError?: string;
}

export interface OpenGateResult {
  url: string;
  method: 'GET' | 'POST';
  ok: boolean;
  status?: number;
  error?: string;
}

export interface ProbeResult {
  ok: boolean;
  status?: number;
  latencyMs?: number;
  body?: string;
  error?: string;
}

export interface SystemHealthPayload extends HealthReport {
  TotalRamMB?: number;
  UsedRamMB?: number;
  RamPercent?: number;
}

// Local in-memory queue registry for simulation mode (so PreRegister, PUT Queue, and GET Queue stay 100% consistent)
const simulatedQueueStore = new Map<string, KioskQueueRecord>();

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0]?.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(parts[1] || '');
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function proxyJsonRequest<T>(params: {
  url: string;
  method: 'GET' | 'POST' | 'PUT';
  body?: unknown;
}): Promise<{ ok: boolean; status: number; data?: T; rawBody?: string; error?: string }> {
  try {
    const res = await fetch('/api/proxy/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      status?: number;
      body?: string;
      error?: string;
    };
    if (!json.ok) {
      return {
        ok: false,
        status: json.status ?? res.status,
        rawBody: json.body,
        error: json.error || `HTTP ${json.status ?? res.status}`,
      };
    }
    let parsed: T | undefined;
    try {
      parsed = json.body ? (JSON.parse(json.body) as T) : undefined;
    } catch {
      // Leave parsed undefined if non-JSON
    }
    return {
      ok: true,
      status: json.status ?? 200,
      data: parsed,
      rawBody: json.body,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'خطای ارتباط با سرور',
    };
  }
}

/**
 * GET /api/Kiosk/Config (AllowAnonymous)
 */
export async function fetchKioskConfig(
  config: GateConfig
): Promise<{ url: string; ok: boolean; data?: KioskPublicConfig; error?: string }> {
  const url = buildKioskConfigUrl(config);
  if (config.executionMode === 'simulation') {
    return {
      url,
      ok: true,
      data: {
        branchName: config.branchName,
        minCompareScore: 0.65,
        gateCount: 4,
        serverTime: new Date().toISOString(),
      },
    };
  }

  const res = await proxyJsonRequest<KioskPublicConfig>({ url, method: 'GET' });
  return { url, ok: res.ok, data: res.data, error: res.error };
}

/**
 * GET /api/Kiosk/Branches (AllowAnonymous)
 */
export async function fetchKioskBranches(
  config: GateConfig
): Promise<{ url: string; ok: boolean; branches: KioskBranch[]; error?: string }> {
  const url = buildKioskBranchesUrl(config);
  if (config.executionMode === 'simulation') {
    return {
      url,
      ok: true,
      branches: SAMPLE_KIOSK_BRANCHES,
    };
  }

  const res = await proxyJsonRequest<KioskBranch[]>({ url, method: 'GET' });
  if (res.ok && Array.isArray(res.data)) {
    return { url, ok: true, branches: res.data };
  }
  return {
    url,
    ok: false,
    branches: [],
    error: res.error || 'خطا در دریافت لیست شعب',
  };
}

/**
 * POST /api/Kiosk/Liveness (multipart/form-data: file1)
 */
export async function runKioskLiveness(
  config: GateConfig,
  faceCropDataUrl: string
): Promise<{
  url: string;
  ok: boolean;
  isLive: boolean;
  livenessLabel: string;
  livenessScore: number;
  message: string;
}> {
  const url = buildKioskLivenessUrl(config);
  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 420));
    const isLive = config.simulationOutcome !== 'liveness_fail';
    return {
      url,
      ok: true,
      isLive,
      livenessLabel: isLive ? 'real' : 'spoof',
      livenessScore: isLive ? 0.96 : 0.21,
      message: isLive ? 'چهره زنده تشخیص داده شد' : 'عدم تشخیص چهره زنده یا واقعی',
    };
  }

  const form = new FormData();
  form.append('file1', dataUrlToBlob(faceCropDataUrl), 'face.jpg');
  try {
    const res = await fetch('/api/proxy/upload', {
      method: 'POST',
      headers: { 'x-target-url': url },
      body: form,
    });
    const text = await res.text();
    const json = JSON.parse(text) as {
      ok?: boolean;
      isLive?: boolean;
      livenessLabel?: string;
      livenessScore?: number;
      message?: string;
    };
    return {
      url,
      ok: Boolean(json.ok ?? res.ok),
      isLive: Boolean(json.isLive),
      livenessLabel: json.livenessLabel || '',
      livenessScore: Number(json.livenessScore ?? 0),
      message: json.message || text,
    };
  } catch (err) {
    return {
      url,
      ok: false,
      isLive: false,
      livenessLabel: 'error',
      livenessScore: 0,
      message: err instanceof Error ? err.message : 'خطا در سرویس زنده‌سنجی',
    };
  }
}

/**
 * POST /api/Kiosk/Compare (multipart/form-data: file1, file2 + ?autoOpenGate=...&gn=...)
 */
export async function runKioskCompare(
  config: GateConfig,
  faceCropDataUrl: string,
  docCropDataUrl: string,
  autoOpenGate = false
): Promise<{
  url: string;
  ok: boolean;
  matched: boolean;
  compareScore: number;
  minCompareScore: number;
  gateOpened: boolean;
  message: string;
}> {
  const url = buildKioskCompareUrl(config, autoOpenGate);
  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 480));
    const matched = config.simulationOutcome === 'approved';
    return {
      url,
      ok: true,
      matched,
      compareScore: matched ? 0.89 : 0.34,
      minCompareScore: 0.65,
      gateOpened: matched && autoOpenGate,
      message: matched ? 'تطبیق چهره و مدرک تائید شد' : 'عدم تطابق چهره و تصویر مدرک',
    };
  }

  const form = new FormData();
  form.append('file1', dataUrlToBlob(faceCropDataUrl), 'face.jpg');
  form.append('file2', dataUrlToBlob(docCropDataUrl), 'doc.jpg');
  try {
    const res = await fetch('/api/proxy/upload', {
      method: 'POST',
      headers: { 'x-target-url': url },
      body: form,
    });
    const text = await res.text();
    const json = JSON.parse(text) as {
      ok?: boolean;
      matched?: boolean;
      compareScore?: number;
      minCompareScore?: number;
      gateOpened?: boolean;
      message?: string;
    };
    return {
      url,
      ok: Boolean(json.ok ?? res.ok),
      matched: Boolean(json.matched),
      compareScore: Number(json.compareScore ?? 0),
      minCompareScore: Number(json.minCompareScore ?? 0.65),
      gateOpened: Boolean(json.gateOpened),
      message: json.message || text,
    };
  } catch (err) {
    return {
      url,
      ok: false,
      matched: false,
      compareScore: 0,
      minCompareScore: 0.65,
      gateOpened: false,
      message: err instanceof Error ? err.message : 'خطا در سرویس تطبیق',
    };
  }
}

/**
 * Supports BOTH:
 * - New single-step POST /api/Kiosk/Verify?gn={gateNumber}&cm={currentMadrak}
 *   (multipart/form-data: files = [face1.jpg, face2.jpg, cart1.jpg, cart2.jpg] + optional departmentId, companionsJson)
 * - Legacy POST /ImageUpload/upload?gn={gateNumber}&cm={currentMadrak}
 */
export async function sendBiometricPackage(params: {
  config: GateConfig;
  currentMadrak: MadrakType;
  faceFullDataUrl: string;
  faceCropDataUrl: string;
  docFullDataUrl: string;
  docCropDataUrl: string;
  departmentId?: string;
  companionsJson?: string;
}): Promise<UploadResponsePayload> {
  const {
    config,
    currentMadrak,
    faceFullDataUrl,
    faceCropDataUrl,
    docFullDataUrl,
    docCropDataUrl,
    departmentId,
    companionsJson,
  } = params;

  const targetUrl = buildUploadUrl(config, currentMadrak);

  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 950));

    if (config.simulationOutcome === 'network_error') {
      return {
        url: targetUrl,
        rawBody: '',
        parsed: {
          kind: 'invalid_json',
          rawMessage: '',
          displayMessage: 'خطا در ارتباط با سرور',
          ticketNumber: '',
        },
        networkError: 'خطا در ارتباط با سرور',
      };
    }

    let simulatedBody = '';
    const turnNum = Math.floor(1000 + Math.random() * 899);
    const entryId = Math.floor(100 + Math.random() * 899);
    const queueRecordId = `gq-${entryId}`;
    const gateNum = Number.parseInt(config.gateNumber, 10) || 1;

    if (config.apiMode === 'kiosk_v2') {
      if (config.simulationOutcome === 'approved') {
        const record: KioskQueueRecord = {
          id: queueRecordId,
          entryId,
          turnNumber: turnNum,
          gateNumber: gateNum,
          status: 'waiting',
          companionsCount: 0,
          companions: [],
          createdAt: new Date().toISOString(),
        };
        simulatedQueueStore.set(queueRecordId, record);
        simulatedQueueStore.set(String(turnNum), record);

        simulatedBody = JSON.stringify({
          ok: true,
          matched: true,
          turnNumber: turnNum,
          entryId,
          queueRecordId,
          livenessLabel: 'real',
          livenessScore: 0.97,
          compareScore: 0.91,
          minCompareScore: 0.65,
          gateNumber: gateNum,
          gateOpened: !config.openGateLocal,
          message: 'هویت مراجع با موفقیت تائید شد',
          queueRecord: record,
        });
      } else if (config.simulationOutcome === 'liveness_fail') {
        simulatedBody = JSON.stringify({
          ok: true,
          matched: false,
          turnNumber: 0,
          entryId: 0,
          queueRecordId: '',
          livenessLabel: 'spoof',
          livenessScore: 0.19,
          compareScore: 0,
          minCompareScore: 0.65,
          gateNumber: gateNum,
          gateOpened: false,
          message: 'عدم تشخیص چهره زنده یا واقعی در تصویر ارسالی',
        });
      } else if (config.simulationOutcome === 'mismatch_fail') {
        simulatedBody = JSON.stringify({
          ok: true,
          matched: false,
          turnNumber: 0,
          entryId: 0,
          queueRecordId: '',
          livenessLabel: 'real',
          livenessScore: 0.94,
          compareScore: 0.32,
          minCompareScore: 0.65,
          gateNumber: gateNum,
          gateOpened: false,
          message: 'عدم تطابق چهره و تصویر مدرک',
        });
      } else {
        simulatedBody = '<html>502 Bad Gateway</html>';
      }
    } else {
      // Legacy /ImageUpload/upload JSON response
      if (config.simulationOutcome === 'approved') {
        simulatedBody = JSON.stringify({
          message: 'هویت مراجع با موفقیت تائید شد',
          id: `{${turnNum}}`,
        });
      } else if (config.simulationOutcome === 'liveness_fail') {
        simulatedBody = JSON.stringify({
          message: 'عدم تشخیص چهره زنده یا واقعی در تصویر ارسالی',
          id: '',
        });
      } else if (config.simulationOutcome === 'mismatch_fail') {
        simulatedBody = JSON.stringify({
          message: 'عدم تطابق تصویر چهره با تصویر مدرک هویتی',
          id: '',
        });
      } else {
        simulatedBody = '<html>502 Bad Gateway</html>';
      }
    }

    return {
      url: targetUrl,
      rawBody: simulatedBody,
      parsed: parseVerificationResponse(simulatedBody),
    };
  }

  // Live mode: exact 4-file FormData (`files`) + optional departmentId & companionsJson
  const form = new FormData();
  form.append('files', dataUrlToBlob(faceFullDataUrl), 'face1.jpg');
  form.append('files', dataUrlToBlob(faceCropDataUrl), 'face2.jpg');
  form.append('files', dataUrlToBlob(docFullDataUrl), 'cart1.jpg');
  form.append('files', dataUrlToBlob(docCropDataUrl), 'cart2.jpg');

  if (departmentId) {
    form.append('departmentId', departmentId);
  }
  if (companionsJson) {
    form.append('companionsJson', companionsJson);
  }

  try {
    const res = await fetch('/api/proxy/upload', {
      method: 'POST',
      headers: {
        'x-target-url': targetUrl,
      },
      body: form,
    });

    const rawBody = await res.text();
    if (res.status === 502) {
      return {
        url: targetUrl,
        rawBody,
        parsed: {
          kind: 'invalid_json',
          rawMessage: rawBody,
          displayMessage: 'خطا در ارتباط با سرور',
          ticketNumber: '',
        },
        networkError: 'خطا در ارتباط با سرور',
      };
    }

    return {
      url: targetUrl,
      rawBody,
      parsed: parseVerificationResponse(rawBody),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'خطا در ارتباط با سرور';
    return {
      url: targetUrl,
      rawBody: '',
      parsed: {
        kind: 'invalid_json',
        rawMessage: '',
        displayMessage: 'خطا در ارتباط با سرور',
        ticketNumber: '',
      },
      networkError: msg,
    };
  }
}

/**
 * POST /api/Kiosk/PreRegister
 * Registers destination branch & companions after POST /api/Kiosk/Verify
 */
export async function submitPreRegister(
  config: GateConfig,
  payload: PreRegisterPayload,
  branchesCatalog: KioskBranch[]
): Promise<{
  url: string;
  ok: boolean;
  record?: KioskQueueRecord;
  rawBody?: string;
  error?: string;
}> {
  const url = buildKioskPreRegisterUrl(config);

  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 450));
    const branch = branchesCatalog.find((b) => b.id === payload.departmentId);
    const id = `gq-${payload.entryId || payload.turnNumber}`;
    const record: KioskQueueRecord = {
      id,
      entryId: payload.entryId,
      turnNumber: payload.turnNumber,
      gateNumber: payload.gateNumber,
      status: 'waiting',
      departmentId: payload.departmentId,
      departmentName: branch?.name || payload.departmentId,
      building: branch?.building || 'ساختمان مرکزی',
      floor: branch?.floor || 'طبقه اول',
      roomNumber: branch?.roomRange || '101',
      hostName: branch?.defaultHost || 'متصدی شعبه',
      nationalId: payload.nationalId,
      fullName: payload.fullName,
      phone: payload.phone,
      visitPurpose: payload.visitPurpose,
      companionsCount: payload.companions.length,
      companions: payload.companions,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    simulatedQueueStore.set(id, record);
    simulatedQueueStore.set(String(payload.turnNumber), record);
    return {
      url,
      ok: true,
      record,
      rawBody: JSON.stringify({ ok: true, record }),
    };
  }

  const res = await proxyJsonRequest<{ ok?: boolean; record?: KioskQueueRecord }>({
    url,
    method: 'POST',
    body: payload,
  });

  return {
    url,
    ok: res.ok && Boolean(res.data?.ok ?? true),
    record: res.data?.record,
    rawBody: res.rawBody,
    error: res.error,
  };
}

/**
 * PUT /api/Kiosk/Queue/{turnOrRecordId}
 * Updates destination branch & companions on an already-issued turn or queueRecordId
 */
export async function updateQueueRecord(
  config: GateConfig,
  turnOrRecordId: string | number,
  payload: PreRegisterPayload,
  branchesCatalog: KioskBranch[]
): Promise<{
  url: string;
  ok: boolean;
  record?: KioskQueueRecord;
  rawBody?: string;
  error?: string;
}> {
  const url = buildKioskQueueUrl(config, turnOrRecordId);

  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 400));
    const branch = branchesCatalog.find((b) => b.id === payload.departmentId);
    const existing = simulatedQueueStore.get(String(turnOrRecordId));
    const id = existing?.id || `gq-${payload.entryId || payload.turnNumber}`;
    const record: KioskQueueRecord = {
      id,
      entryId: payload.entryId,
      turnNumber: payload.turnNumber,
      gateNumber: payload.gateNumber,
      status: existing?.status || 'waiting',
      departmentId: payload.departmentId,
      departmentName: branch?.name || payload.departmentId,
      building: branch?.building || 'ساختمان مرکزی',
      floor: branch?.floor || 'طبقه اول',
      roomNumber: branch?.roomRange || '101',
      hostName: branch?.defaultHost || 'متصدی شعبه',
      nationalId: payload.nationalId,
      fullName: payload.fullName,
      phone: payload.phone,
      visitPurpose: payload.visitPurpose,
      companionsCount: payload.companions.length,
      companions: payload.companions,
      createdAt: existing?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    simulatedQueueStore.set(id, record);
    simulatedQueueStore.set(String(record.turnNumber), record);
    return {
      url,
      ok: true,
      record,
      rawBody: JSON.stringify({ ok: true, record }),
    };
  }

  const res = await proxyJsonRequest<{ ok?: boolean; record?: KioskQueueRecord }>({
    url,
    method: 'PUT',
    body: payload,
  });

  return {
    url,
    ok: res.ok && Boolean(res.data?.ok ?? true),
    record: res.data?.record,
    rawBody: res.rawBody,
    error: res.error,
  };
}

/**
 * GET /api/Kiosk/Queue/{turnOrRecordId}
 */
export async function fetchQueueRecord(
  config: GateConfig,
  turnOrRecordId: string | number
): Promise<{
  url: string;
  ok: boolean;
  record?: KioskQueueRecord;
  rawBody?: string;
  error?: string;
}> {
  const key = String(turnOrRecordId).trim();
  const url = buildKioskQueueUrl(config, key);

  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 320));
    const found = simulatedQueueStore.get(key);
    if (found) {
      return { url, ok: true, record: found, rawBody: JSON.stringify(found, null, 2) };
    }
    // Provide a realistic sample record if user tests a known sample turn like 1012 or gq-154
    const fallback: KioskQueueRecord = {
      id: key.startsWith('gq-') ? key : `gq-${key}`,
      entryId: 154,
      turnNumber: Number.parseInt(key.replace(/\D/g, ''), 10) || 1012,
      gateNumber: Number.parseInt(config.gateNumber, 10) || 1,
      status: 'waiting',
      departmentId: 'branch-1',
      departmentName: 'شعبه اول بازپرسی',
      building: 'ساختمان مرکزی',
      floor: 'طبقه دوم',
      roomNumber: '201-204',
      hostName: 'دکتر کریمی',
      nationalId: '0012345678',
      fullName: 'علی محمدی',
      phone: '09120000000',
      visitPurpose: 'پیگیری پرونده',
      companionsCount: 1,
      companions: [
        {
          fullName: 'رضا محمدی',
          nationalId: '0098765432',
          phone: '09121111111',
          relation: 'وکیل / برادر',
          description: 'همراه اول',
        },
      ],
      createdAt: new Date().toISOString(),
    };
    return { url, ok: true, record: fallback, rawBody: JSON.stringify(fallback, null, 2) };
  }

  const res = await proxyJsonRequest<KioskQueueRecord>({ url, method: 'GET' });
  return {
    url,
    ok: res.ok,
    record: res.data,
    rawBody: res.rawBody,
    error: res.error,
  };
}

/**
 * POST /api/Kiosk/Health
 */
export async function postKioskHealth(
  config: GateConfig,
  report: HealthReport
): Promise<{ url: string; ok: boolean; receivedAt?: string; error?: string }> {
  const url = buildKioskHealthUrl(config);
  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 300));
    return { url, ok: true, receivedAt: new Date().toISOString() };
  }

  const res = await proxyJsonRequest<{ ok?: boolean; receivedAt?: string }>({
    url,
    method: 'POST',
    body: report,
  });
  return {
    url,
    ok: res.ok,
    receivedAt: res.data?.receivedAt,
    error: res.error,
  };
}

/**
 * Sends a Kiosk Guard / Assistant alert (invoked manually via "نیاز به کمک" button
 * or automatically after 2 consecutive biometric failures / prolonged stall).
 */
export async function sendGuardHelpAlert(
  config: GateConfig,
  params: {
    reason: 'visitor_button' | 'consecutive_failures' | 'timeout';
    stage: string;
    consecutiveFailures: number;
  }
): Promise<{ url: string; ok: boolean; sentAt: string }> {
  const signalUrl = (config.signalServer || 'http://192.168.18.37/message').trim();
  const sentAt = new Date().toISOString();

  if (config.executionMode === 'simulation') {
    return { url: signalUrl, ok: true, sentAt };
  }

  // Also report via /api/Kiosk/Health with HelpNeeded status so the booth dashboard sees it immediately
  const healthUrl = buildKioskHealthUrl(config);
  const res = await proxyJsonRequest<{ ok?: boolean }>({
    url: healthUrl,
    method: 'POST',
    body: {
      DeviceId: `DADBAN-GATE-${config.gateNumber}`,
      Timestamp: sentAt,
      CpuUsage: 0,
      MemoryUsage: 0,
      DiskTotalMB: 0,
      DiskFreeMB: 0,
      DiskUsagePercent: 0,
      UptimeSeconds: 0,
      Status: `HELP_NEEDED:${params.reason}:stage=${params.stage}:failures=${params.consecutiveFailures}`,
    },
  });

  return {
    url: signalUrl,
    ok: res.ok,
    sentAt,
  };
}

/**
 * OpenGate supporting:
 * - openGateLocal = true -> GET gateRelayAddress
 * - openGateLocal = false && kiosk_v2 -> POST /api/Kiosk/OpenGate?gateNumber={gateNumber}
 * - openGateLocal = false && legacy -> GET serverRelayAddress + gateNumber
 */
export async function triggerOpenGate(config: GateConfig): Promise<OpenGateResult> {
  const targetUrl = buildOpenGateUrl(config);
  const method: 'GET' | 'POST' =
    !config.openGateLocal && config.apiMode === 'kiosk_v2' ? 'POST' : 'GET';

  if (config.executionMode === 'simulation') {
    await new Promise((r) => setTimeout(r, 400));
    return {
      url: targetUrl,
      method,
      ok: true,
      status: 200,
    };
  }

  try {
    const res = await fetch('/api/proxy/open-gate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl, method }),
    });
    const data = (await res.json()) as { ok?: boolean; status?: number; error?: string };
    return {
      url: targetUrl,
      method,
      ok: Boolean(data.ok),
      status: data.status,
      error: data.error,
    };
  } catch (err) {
    return {
      url: targetUrl,
      method,
      ok: false,
      error: err instanceof Error ? err.message : 'OpenGate Error',
    };
  }
}

export async function probeEndpoint(params: {
  type: 'http' | 'tcp';
  url?: string;
  host?: string;
  port?: number;
  method?: 'GET' | 'POST';
  simulationMode?: boolean;
}): Promise<ProbeResult> {
  if (params.simulationMode) {
    await new Promise((r) => setTimeout(r, 340));
    return {
      ok: true,
      status: 200,
      latencyMs: Math.floor(8 + Math.random() * 18),
      body: JSON.stringify({
        status: 'OK',
        service: 'Dadban.Gate.Server',
        timestamp: new Date().toISOString(),
      }),
    };
  }

  try {
    const res = await fetch('/api/proxy/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return (await res.json()) as ProbeResult;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Probe failed',
    };
  }
}

export async function fetchSystemHealth(): Promise<SystemHealthPayload> {
  try {
    const res = await fetch('/api/system/health');
    if (res.ok) {
      return (await res.json()) as SystemHealthPayload;
    }
  } catch {
    // fallback below
  }
  return {
    DeviceId: 'DADBAN-GATE-01',
    Timestamp: new Date().toISOString(),
    CpuUsage: 14.2,
    MemoryUsage: 186.4,
    TotalRamMB: 8192,
    UsedRamMB: 3420,
    RamPercent: 41.7,
    DiskTotalMB: 256000,
    DiskFreeMB: 174200,
    DiskUsagePercent: 31.9,
    UptimeSeconds: 14820,
    Status: 'OK',
  };
}

export function computeCanvasMetrics(
  canvas: HTMLCanvasElement
): { meanBrightness: number; sharpness: number } {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 4 || canvas.height < 4) {
    return { meanBrightness: 120, sharpness: 24 };
  }
  const w = Math.min(160, canvas.width);
  const h = Math.min(120, canvas.height);
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!tctx) return { meanBrightness: 120, sharpness: 24 };
  tctx.drawImage(canvas, 0, 0, w, h);
  const img = tctx.getImageData(0, 0, w, h).data;

  const gray = new Float32Array(w * h);
  let brightnessSum = 0;
  for (let i = 0; i < w * h; i++) {
    const r = img[i * 4];
    const g = img[i * 4 + 1];
    const b = img[i * 4 + 2];
    const lum = (r + g + b) / 3;
    gray[i] = lum;
    brightnessSum += lum;
  }

  let lapSum = 0;
  let lapCount = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      const lap = Math.abs(
        -4 * gray[idx] +
          gray[idx - 1] +
          gray[idx + 1] +
          gray[idx - w] +
          gray[idx + w]
      );
      lapSum += lap;
      lapCount++;
    }
  }

  return {
    meanBrightness: Math.round((brightnessSum / (w * h)) * 10) / 10,
    sharpness: Math.round((lapSum / Math.max(1, lapCount)) * 10) / 10,
  };
}

export async function imageUrlToCroppedDataUrls(
  src: string,
  cropRect: { rx: number; ry: number; rw: number; rh: number },
  rotationDeg = 0
): Promise<{ fullDataUrl: string; cropDataUrl: string; sharpness: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const fullCanvas = document.createElement('canvas');
      const rad = (rotationDeg * Math.PI) / 180;
      const swap = Math.abs(rotationDeg % 180) === 90;
      fullCanvas.width = swap ? img.naturalHeight : img.naturalWidth;
      fullCanvas.height = swap ? img.naturalWidth : img.naturalHeight;
      const fctx = fullCanvas.getContext('2d');
      if (fctx) {
        fctx.translate(fullCanvas.width / 2, fullCanvas.height / 2);
        fctx.rotate(rad);
        fctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      }

      const cropCanvas = document.createElement('canvas');
      const sx = Math.round(img.naturalWidth * cropRect.rx);
      const sy = Math.round(img.naturalHeight * cropRect.ry);
      const sw = Math.round(img.naturalWidth * cropRect.rw);
      const sh = Math.round(img.naturalHeight * cropRect.rh);
      cropCanvas.width = Math.max(120, sw);
      cropCanvas.height = Math.max(140, sh);
      const cctx = cropCanvas.getContext('2d');
      if (cctx) {
        cctx.drawImage(img, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);
      }

      const metrics = computeCanvasMetrics(cropCanvas);
      resolve({
        fullDataUrl: fullCanvas.toDataURL('image/jpeg', 0.85),
        cropDataUrl: cropCanvas.toDataURL('image/jpeg', 0.9),
        sharpness: metrics.sharpness,
      });
    };
    img.onerror = () => {
      resolve({
        fullDataUrl: src,
        cropDataUrl: src,
        sharpness: 26.4,
      });
    };
    img.src = src;
  });
}
