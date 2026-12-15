import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  analyzeDocumentSlotFrame,
  analyzeFaceFrameData,
  autoNormalizeCardAngle,
  buildDerivedConfigFromIp,
  buildKioskBranchesUrl,
  buildKioskCompareUrl,
  buildKioskConfigUrl,
  buildKioskFast1Url,
  buildKioskFast2Url,
  buildKioskFastEntryUrl,
  buildKioskHealthUrl,
  buildKioskLivenessUrl,
  buildKioskOpenGateUrl,
  buildKioskPreRegisterUrl,
  buildKioskQueueUrl,
  buildKioskTrafficEntryUrl,
  buildKioskTrafficModeUrl,
  buildKioskVerifyUrl,
  buildOpenGateUrl,
  buildPreRegisterPayload,
  buildSignalRHubUrl,
  buildTouchCompanions,
  buildTrafficEntryPayload,
  buildUploadUrl,
  classifyDocumentSignature,
  computeFrameHistogramSimilarity,
  decideOpenGateTransition,
  decidePrintIsolation,
  extractServerIp,
  formatRoomLabel,
  generateAppConfigXml,
  getBranchVisualMeta,
  getCameraVideoRotationClasses,
  getPersianDateTime,
  getTimeNow,
  hasExplicitTrafficModeField,
  isConfigValid,
  normalizeCameraRotationDeg,
  normalizeKioskBranch,
  normalizeScorePercent,
  normalizeTrafficModeResponse,
  normalizeTrafficModeValue,
  isFaceCentered,
  isFrameCorrupted,
  isTouchDebounced,
  matchDocumentLayoutFeatures,
  mergeWindowsRuntimeOverrides,
  normalizeRotation,
  parseAppConfigXml,
  parseEnvGateNumber,
  parseEnvRuntimeOverrides,
  parseKioskLaunchOptions,
  parseSignalRTrafficModeEvent,
  parseTrafficEntryResponse,
  parseVerificationResponse,
  parseViewFromHash,
  resolveEffectiveTrafficMode,
  rotateCameraStep90,
  selectDualKioskCameras,
  selectSharpestFrame,
  shouldAutoTriggerGuardAlert,
  toPersianNumbers,
  validateBiometricPackageInputs,
  viewToHash,
} from './kioskLogic';

test('new /api/Kiosk/* endpoint builders produce exact paths and query params', () => {
  assert.equal(buildKioskConfigUrl(DEFAULT_CONFIG), 'http://192.168.2.250:8080/api/Kiosk/Config');
  assert.equal(buildKioskBranchesUrl(DEFAULT_CONFIG), 'http://192.168.2.250:8080/api/Kiosk/Branches');
  assert.equal(buildKioskLivenessUrl(DEFAULT_CONFIG), 'http://192.168.2.250:8080/api/Kiosk/Liveness');
  assert.equal(
    buildKioskCompareUrl(DEFAULT_CONFIG, true),
    'http://192.168.2.250:8080/api/Kiosk/Compare?autoOpenGate=true&gn=1'
  );
  assert.equal(
    buildKioskVerifyUrl(DEFAULT_CONFIG, 'Cart'),
    'http://192.168.2.250:8080/api/Kiosk/Verify?gn=1&cm=Cart'
  );
  assert.equal(
    buildKioskPreRegisterUrl(DEFAULT_CONFIG),
    'http://192.168.2.250:8080/api/Kiosk/PreRegister'
  );
  assert.equal(
    buildKioskQueueUrl(DEFAULT_CONFIG, 'gq-154'),
    'http://192.168.2.250:8080/api/Kiosk/Queue/gq-154'
  );
  assert.equal(
    buildKioskOpenGateUrl(DEFAULT_CONFIG),
    'http://192.168.2.250:8080/api/Kiosk/OpenGate?gateNumber=1'
  );
  assert.equal(buildKioskHealthUrl(DEFAULT_CONFIG), 'http://192.168.2.250:8080/api/Kiosk/Health');
});

test('endpoint builders preserve both kiosk_v2 and legacy Dadban URLs', () => {
  // Default kiosk_v2 mode
  assert.equal(
    buildUploadUrl(DEFAULT_CONFIG, 'Cart'),
    'http://192.168.2.250:8080/api/Kiosk/Verify?gn=1&cm=Cart'
  );
  assert.equal(
    buildOpenGateUrl(DEFAULT_CONFIG),
    'http://192.168.2.250:8080/api/Kiosk/OpenGate?gateNumber=1'
  );

  // Legacy mode
  const legacyCfg = { ...DEFAULT_CONFIG, apiMode: 'legacy' as const };
  assert.equal(
    buildUploadUrl(legacyCfg, 'Doc'),
    'http://192.168.2.250:8080/ImageUpload/upload?gn=1&cm=Doc'
  );
  assert.equal(
    buildOpenGateUrl(legacyCfg),
    'http://192.168.2.250:8080/Device/OpenGate?gateNumber=1'
  );

  // Local relay mode (openGateLocal = true)
  assert.equal(
    buildOpenGateUrl({ ...DEFAULT_CONFIG, openGateLocal: true }),
    'http://172.16.2.15/?Command(DriveRelay1,5000)'
  );
});

test('setup wizard IP derivation updates kioskApiBase and all legacy URLs', () => {
  assert.equal(extractServerIp(DEFAULT_CONFIG.signalServer), '192.168.2.250:8080');
  const next = buildDerivedConfigFromIp(DEFAULT_CONFIG, '192.168.20.10', '4', 'POS80', 1, 0);
  assert.equal(next.kioskApiBase, 'http://192.168.20.10');
  assert.equal(next.signalServer, 'http://192.168.20.10/message');
  assert.equal(next.serverPath, 'http://192.168.20.10/ImageUpload/upload');
  assert.equal(next.serverRelayAddress, 'http://192.168.20.10/Device/OpenGate?gateNumber=');
  assert.equal(next.gateNumber, '4');
});

test('face centering, sharpness selection, and frame corruption match Root.cs thresholds', () => {
  assert.equal(
    isFaceCentered({ x: 240, y: 160, width: 160, height: 160 }, 640, 480, 50),
    true
  );
  assert.equal(
    isFaceCentered({ x: 50, y: 50, width: 100, height: 100 }, 640, 480, 50),
    false
  );

  const best = selectSharpestFrame([
    { id: 1, sharpness: 12.4 },
    { id: 2, sharpness: 19.8 },
    { id: 3, sharpness: 31.5 },
    { id: 4, sharpness: 22.1 },
    { id: 5, sharpness: 28.0 },
  ]);
  assert.equal(best?.index, 2);
  assert.equal(best?.best.id, 3);

  assert.equal(isFrameCorrupted(4.2, 10), true);
  assert.equal(isFrameCorrupted(10, 10), false);
});

test('ColorSignatureClassifier thresholds classify Background, Cart, Doc, Unknown', () => {
  assert.equal(classifyDocumentSignature(8, 0.02), 'Background');
  assert.equal(classifyDocumentSignature(55, 0.35), 'Cart');
  assert.equal(classifyDocumentSignature(60, 0.12), 'Doc');
  assert.equal(classifyDocumentSignature(25, 0.1), 'Unknown');
});

test('parseVerificationResponse parses both POST /api/Kiosk/Verify and legacy /ImageUpload/upload', () => {
  // New v2 Verify approved
  const v2Approved = parseVerificationResponse(
    JSON.stringify({
      ok: true,
      matched: true,
      turnNumber: 1012,
      entryId: 154,
      queueRecordId: 'gq-154',
      livenessLabel: 'real',
      livenessScore: 0.97,
      compareScore: 0.89,
      minCompareScore: 0.65,
      gateNumber: 1,
      gateOpened: true,
      message: 'هویت با موفقیت تائید شد',
    })
  );
  assert.equal(v2Approved.kind, 'approved');
  assert.equal(v2Approved.ticketNumber, '1012');
  assert.equal(v2Approved.entryId, 154);
  assert.equal(v2Approved.queueRecordId, 'gq-154');
  assert.equal(v2Approved.compareScore, 0.89);
  assert.equal(v2Approved.gateOpened, true);

  // New v2 Verify liveness fail
  const v2Liveness = parseVerificationResponse(
    JSON.stringify({
      ok: true,
      matched: false,
      livenessLabel: 'spoof',
      livenessScore: 0.18,
      message: 'عدم تشخیص چهره زنده یا واقعی',
    })
  );
  assert.equal(v2Liveness.kind, 'liveness_fail');

  // Legacy approved
  const legacyApproved = parseVerificationResponse(
    JSON.stringify({ message: 'هویت با موفقیت تائید شد', id: '{1042}' })
  );
  assert.equal(legacyApproved.kind, 'approved');
  assert.equal(legacyApproved.ticketNumber, '1042');

  // Legacy mismatch
  const mismatch = parseVerificationResponse(
    JSON.stringify({ message: 'تصویر با مدرک مطابقت ندارد' })
  );
  assert.equal(mismatch.kind, 'mismatch_fail');

  // Invalid JSON
  const broken = parseVerificationResponse('<html>502 Bad Gateway</html>');
  assert.equal(broken.kind, 'invalid_json');
});

test('buildPreRegisterPayload validates departmentId and cleans companions', () => {
  const invalid = buildPreRegisterPayload({
    entryId: 154,
    turnNumber: 1012,
    gateNumber: 1,
    departmentId: '   ',
    nationalId: '0012345678',
    fullName: 'علی محمدی',
    phone: '09120000000',
    visitPurpose: 'پیگیری پرونده',
    companions: [],
  });
  assert.equal(invalid.payload, null);
  assert.ok(invalid.error);

  const valid = buildPreRegisterPayload({
    entryId: 154,
    turnNumber: 1012,
    gateNumber: 1,
    departmentId: 'branch-1',
    nationalId: ' 0012345678 ',
    fullName: ' علی محمدی ',
    phone: ' 09120000000 ',
    visitPurpose: ' پیگیری پرونده ',
    companions: [
      {
        fullName: ' رضا محمدی ',
        nationalId: '0098765432',
        phone: '09121111111',
        relation: 'وکیل / برادر',
        description: 'همراه اول',
      },
      {
        fullName: '   ',
        nationalId: '   ',
        phone: '',
        relation: '',
        description: '',
      },
    ],
  });
  assert.ok(valid.payload);
  assert.equal(valid.payload.departmentId, 'branch-1');
  assert.equal(valid.payload.companions.length, 1);
  assert.equal(valid.payload.companions[0].fullName, 'رضا محمدی');
});

test('Jalali date formatting, rotation normalization, and App.config XML generation', () => {
  const nowruz = new Date(2025, 2, 21, 9, 5, 7, 123);
  assert.equal(getPersianDateTime(nowruz, true), '1404/01/01');
  assert.equal(getTimeNow(nowruz), '09:05:07');
  assert.equal(toPersianNumbers('1404/01/01'), '۱۴۰۴/۰۱/۰۱');
  assert.equal(normalizeRotation('−90'), -90);
  assert.equal(isConfigValid(DEFAULT_CONFIG), true);

  const xml = generateAppConfigXml(DEFAULT_CONFIG);
  assert.ok(xml.includes('key="kioskApiBase" value="http://192.168.2.250:8080"'));
  assert.ok(xml.includes('key="serverPath" value="http://192.168.2.250:8080/ImageUpload/upload"'));
});

test('hash routing and touch-only companions work for full-screen kiosk terminals', () => {
  assert.equal(parseViewFromHash(''), 'kiosk_express');
  assert.equal(parseViewFromHash('#kiosk-express'), 'kiosk_express');
  assert.equal(parseViewFromHash('#kiosk-branch'), 'kiosk_branch');
  assert.equal(parseViewFromHash('#diagnostics'), 'kiosk_express');
  assert.equal(parseViewFromHash('#settings'), 'kiosk_express');
  assert.equal(viewToHash('kiosk_express'), '#kiosk-express');
  assert.equal(viewToHash('kiosk_branch'), '#kiosk-branch');

  const comps = buildTouchCompanions(2);
  assert.equal(comps.length, 2);
  assert.equal(comps[0].fullName, 'همراه ۱');
  assert.equal(comps[1].fullName, 'همراه ۲');
  assert.equal(buildTouchCompanions(0).length, 0);
});

test('senior accessibility helpers: branch visual meta, 4-way card orientation, guard alert trigger, and touch debounce', () => {
  const b0 = getBranchVisualMeta(0);
  const b1 = getBranchVisualMeta(1);
  assert.equal(b0.number, 1);
  assert.equal(b0.colorName, 'آبی');
  assert.equal(b1.number, 2);
  assert.equal(b1.colorName, 'سبز');

  assert.equal(autoNormalizeCardAngle(0), 0);
  assert.equal(autoNormalizeCardAngle(180), 180);
  assert.equal(autoNormalizeCardAngle(90), 270);
  assert.equal(autoNormalizeCardAngle(270), 90);

  assert.equal(shouldAutoTriggerGuardAlert({ consecutiveFailures: 1, idleSecondsInStage: 5, maxPatienceSeconds: 20 }), false);
  assert.equal(shouldAutoTriggerGuardAlert({ consecutiveFailures: 2, idleSecondsInStage: 0 }), true);
  assert.equal(shouldAutoTriggerGuardAlert({ consecutiveFailures: 0, idleSecondsInStage: 25, maxPatienceSeconds: 25 }), true);

  assert.equal(isTouchDebounced(1000, 1200, 650), true);
  assert.equal(isTouchDebounced(1000, 1700, 650), false);
});

test('reliability bug fixes: similarity/matcher, _sending & madrak lock safety, OpenGate failure UI, and isolated PrintAppointment', () => {
  // 1) FaceSimilarityService + ImageMatcher active checks
  const simSame = computeFrameHistogramSimilarity([0.2, 0.5, 0.3], [0.2, 0.5, 0.3]);
  const simDiff = computeFrameHistogramSimilarity([1, 0, 0], [0, 0, 1]);
  assert.ok(simSame > 0.99);
  assert.equal(simDiff, 0);
  assert.equal(matchDocumentLayoutFeatures(24, 0.25).matched, true);
  assert.equal(matchDocumentLayoutFeatures(3, 0.02).matched, false);

  // 2) _sending / madrakHasFrame deadlock guard when madrakFaces.Count != 2
  const badDocCount = validateBiometricPackageInputs({
    faceFullDataUrl: 'data:image/jpeg;base64,a',
    faceCropDataUrl: 'data:image/jpeg;base64,b',
    docCrops: ['data:image/jpeg;base64,only-one'],
  });
  assert.equal(badDocCount.valid, false);
  assert.equal(badDocCount.resetMadrakLock, true);

  const validInputs = validateBiometricPackageInputs({
    faceFullDataUrl: 'data:image/jpeg;base64,a',
    faceCropDataUrl: 'data:image/jpeg;base64,b',
    docCrops: ['data:image/jpeg;base64,c', 'data:image/jpeg;base64,d'],
  });
  assert.equal(validInputs.valid, true);
  assert.equal(validInputs.resetMadrakLock, false);

  // 3) OpenGate() failure must NOT display green "Enter" screen
  const relayDown = decideOpenGateTransition({
    verifyApproved: true,
    gateOpenedByServer: false,
    relayAttemptedOk: false,
    relayError: 'عدم پاسخ رله گیت',
  });
  assert.equal(relayDown.allowEnterMessage, false);
  assert.equal(relayDown.relayState, 'failed');
  assert.equal(relayDown.alertGuard, true);

  const relayOk = decideOpenGateTransition({
    verifyApproved: true,
    gateOpenedByServer: false,
    relayAttemptedOk: true,
  });
  assert.equal(relayOk.allowEnterMessage, true);
  assert.equal(relayOk.relayState, 'opened');

  // 4) PrintAppointment exception must NOT masquerade as server error or block OpenGate
  const printFailed = decidePrintIsolation({
    printOk: false,
    printError: 'سرویس چاپگر متوقف است',
  });
  assert.equal(printFailed.shouldStillOpenGate, true);
  assert.equal(printFailed.showNetworkError, false);
  assert.ok(printFailed.printerWarning);
});

test('dad_back payload compatibility: score scaling, nested recordId, availableSlots, and room labels', () => {
  assert.equal(normalizeScorePercent(0.984), 98);
  assert.equal(normalizeScorePercent(98.4), 98);
  assert.equal(normalizeScorePercent(96.2), 96);
  assert.equal(normalizeScorePercent(1), 100);
  assert.equal(normalizeScorePercent(undefined), 0);

  assert.equal(formatRoomLabel('اتاق ۱۰۴'), 'اتاق ۱۰۴');
  assert.equal(formatRoomLabel('201-204'), 'اتاق ۲۰۱-۲۰۴');
  assert.equal(formatRoomLabel(''), '');

  const normalizedBranch = normalizeKioskBranch({
    id: 'dept-101',
    code: '101',
    name: 'شعبه اول',
    building: 'ساختمان مرکزی',
    floor: 'طبقه اول',
    roomRange: 'اتاق ۱۰۴',
    capacity: 25,
    activeCount: 8,
    waitMinutes: 12,
  });
  assert.equal(normalizedBranch.availableSlots, 17);

  const dadBackVerify = JSON.stringify({
    ok: true,
    matched: true,
    turnNumber: 1001,
    livenessScore: 98.4,
    compareScore: 96.2,
    gateOpened: true,
    message: 'تطابق چهره و مدرک تایید شد.',
    queueRecord: {
      recordId: 'gq-turn-1001-mxjgo3c4',
    },
  });
  const parsed = parseVerificationResponse(dadBackVerify);
  assert.equal(parsed.kind, 'approved');
  assert.equal(parsed.ticketNumber, '1001');
  assert.equal(parsed.queueRecordId, 'gq-turn-1001-mxjgo3c4');
  assert.equal(normalizeScorePercent(parsed.livenessScore), 98);
  assert.equal(normalizeScorePercent(parsed.compareScore), 96);

  const legacyTayeed = parseVerificationResponse(
    JSON.stringify({ message: 'چهره با مدرک تایید شد', id: '{42}' })
  );
  assert.equal(legacyTayeed.kind, 'approved');
  assert.equal(legacyTayeed.ticketNumber, '42');
});

test('TrafficMode and TrafficEntry builders, normalizers, and parsers handle normal, fast_1, and fast_2', () => {
  assert.equal(
    buildKioskTrafficModeUrl(DEFAULT_CONFIG),
    'http://192.168.2.250:8080/api/Kiosk/TrafficMode?gateNumber=1'
  );
  assert.equal(
    buildKioskTrafficEntryUrl(DEFAULT_CONFIG),
    'http://192.168.2.250:8080/api/Kiosk/TrafficEntry'
  );

  const normFast2 = normalizeTrafficModeResponse({
    gateNumber: 2,
    kioskTrafficMode: 'fast_2',
    modeCode: 2,
    requiresIdCard: false,
    requiresFaceCapture: false,
    requiresFaceCompare: false,
    printsTurnTicket: true,
    opensGateImmediately: true,
  });
  assert.equal(normFast2.gateNumber, 2);
  assert.equal(normFast2.kioskTrafficMode, 'fast_2');
  assert.equal(normFast2.requiresFaceCapture, false);
  assert.equal(normFast2.requiresIdCard, false);

  const normPascalFast1 = normalizeTrafficModeResponse({
    GateNumber: 1,
    ModeCode: 1,
  });
  assert.equal(normPascalFast1.kioskTrafficMode, 'fast_1');
  assert.equal(normPascalFast1.requiresFaceCapture, true);
  assert.equal(normPascalFast1.requiresIdCard, false);

  const fast1Payload = buildTrafficEntryPayload({
    gateNumber: '1',
    deviceId: 'kiosk-1',
    trafficMode: 'fast_1',
    faceImageBase64: 'data:image/jpeg;base64,/9j/4AAQ',
    livenessScore: 0.984,
  });
  assert.equal(fast1Payload.trafficMode, 'fast_1');
  assert.equal(fast1Payload.faceImageBase64, '/9j/4AAQ');
  assert.equal(fast1Payload.faceFrameAddr, '/Data/kiosk/1/face.jpg');
  assert.equal(fast1Payload.livenessScore, 0.98);

  const fast2Payload = buildTrafficEntryPayload({
    gateNumber: 1,
    deviceId: 'kiosk-1',
    trafficMode: 'fast_2',
  });
  assert.deepEqual(fast2Payload, {
    gateNumber: 1,
    deviceId: 'kiosk-1',
    trafficMode: 'fast_2',
  });

  const nestedFromConfig = normalizeTrafficModeResponse({
    branchName: 'دادسرای انقلاب اسلامی تهران',
    trafficMode: {
      kioskTrafficMode: 'fast_2',
      modeCode: 2,
      requiresIdCard: false,
      requiresFaceCapture: false,
      requiresFaceCompare: false,
    },
  });
  assert.equal(nestedFromConfig.kioskTrafficMode, 'fast_2');
  assert.equal(nestedFromConfig.modeCode, 2);
  assert.equal(nestedFromConfig.requiresIdCard, false);
  assert.equal(nestedFromConfig.requiresFaceCapture, false);

  const entryRes = parseTrafficEntryResponse({
    ok: true,
    entryId: 1006,
    turnNumber: 1006,
    trackingCode: 'TURN-1006',
    trafficMode: 'fast_2',
    shouldPrintTicket: true,
    shouldOpenGate: true,
    relayIp: '192.168.2.226',
    relayNum: 1,
    printedAt: '2026-12-12 09:30:00',
  });
  assert.equal(entryRes.ok, true);
  assert.equal(entryRes.turnNumber, 1006);
  assert.equal(entryRes.trackingCode, 'TURN-1006');
  assert.equal(entryRes.shouldPrintTicket, true);
  assert.equal(entryRes.shouldOpenGate, true);
  assert.equal(entryRes.relayIp, '192.168.2.226');
  assert.equal(entryRes.relayNum, 1);
});

test('Windows startup launch options and runtime config overrides merge cleanly', () => {
  const opts = parseKioskLaunchOptions(
    '?kiosk=1&gate=3&mode=fast_2&live=1&server=http://192.168.10.25/&branch=1'
  );
  assert.equal(opts.kioskMode, true);
  assert.equal(opts.fullscreenRequested, true);
  assert.equal(opts.gateNumber, '3');
  assert.equal(opts.trafficMode, 'fast_2');
  assert.equal(opts.executionMode, 'live');
  assert.equal(opts.backendUrl, 'http://192.168.10.25');
  assert.equal(opts.entryMode, 'kiosk_branch');

  const invalid = parseKioskLaunchOptions('?server=javascript:alert(1)&gate=abc&mode=bad');
  assert.equal(invalid.kioskMode, false);
  assert.equal(invalid.backendUrl, undefined);
  assert.equal(invalid.gateNumber, undefined);
  assert.equal(invalid.trafficMode, undefined);

  const merged = mergeWindowsRuntimeOverrides(
    DEFAULT_CONFIG,
    {
      backendUrl: 'http://10.0.0.5',
      printerName: 'EPSON-TM88',
      gateNumber: '2',
      executionMode: 'live',
      trafficMode: 'fast_1',
    },
    opts
  );
  // Query parameter overrides take precedence over service config file
  assert.equal(merged.kioskApiBase, 'http://192.168.10.25');
  assert.equal(merged.gateNumber, '3');
  assert.equal(merged.trafficMode, 'fast_2');
  assert.equal(merged.syncTrafficModeFromServer, false);
  assert.equal(merged.printerName, 'EPSON-TM88');
  assert.equal(merged.executionMode, 'live');
});

test('legacy App.config XML parser and .env gateNumber parser preserve all WinForms settings', () => {
  const legacyXml = `<?xml version="1.0" encoding="utf-8" ?>
<configuration>
  <appSettings>
    <add key="serverPath" value="http://10.20.30.40:8080/ImageUpload/upload" />
    <add key="signalServer" value="http://10.20.30.40:8080/message" />
    <add key="gateNumber" value="1" />
    <add key="serverRelayAddress" value="http://10.20.30.40:8080/Device/OpenGate?gateNumber=" />
    <add key="face_center_threshold" value="65" />
    <add key="face_camera_index" value="2" />
    <add key="madrak_camera_index" value="3" />
    <add key="openGateLocal" value="true" />
    <add key="gateRelayAddress" value="http://172.16.2.99/?Command(DriveRelay1,5000)&amp;x=1" />
    <add key="branchName" value="دادسرای شماره ۴ تهران" />
    <add key="faceCameraRotation" value="180" />
    <add key="madrakCameraRotationCart" value="−90" />
    <add key="madrakCameraRotationDocs" value="-180" />
    <add key="printerName" value="BIXOLON-SRP" />
  </appSettings>
</configuration>`;

  const parsedXml = parseAppConfigXml(legacyXml);
  assert.equal(parsedXml.backendUrl, 'http://10.20.30.40:8080');
  assert.equal(parsedXml.serverPath, 'http://10.20.30.40:8080/ImageUpload/upload');
  assert.equal(parsedXml.signalServer, 'http://10.20.30.40:8080/message');
  assert.equal(parsedXml.gateNumber, '1');
  assert.equal(parsedXml.faceCenterThreshold, 65);
  assert.equal(parsedXml.faceCameraIndex, 2);
  assert.equal(parsedXml.madrakCameraIndex, 3);
  assert.equal(parsedXml.openGateLocal, true);
  assert.equal(parsedXml.gateRelayAddress, 'http://172.16.2.99/?Command(DriveRelay1,5000)&x=1');
  assert.equal(parsedXml.branchName, 'دادسرای شماره ۴ تهران');
  assert.equal(parsedXml.faceCameraRotation, 180);
  assert.equal(parsedXml.madrakCameraRotationCart, -90);
  assert.equal(parsedXml.madrakCameraRotationDocs, -180);
  assert.equal(parsedXml.printerName, 'BIXOLON-SRP');

  // .env overrides App.config gateNumber
  const envGate = parseEnvGateNumber('# Kiosk Gate\nGATE_NUMBER="7" # gate 7\nOTHER=foo');
  assert.equal(envGate, '7');

  const merged = mergeWindowsRuntimeOverrides(DEFAULT_CONFIG, {
    ...parsedXml,
    gateNumber: envGate || parsedXml.gateNumber,
  });
  assert.equal(merged.kioskApiBase, 'http://10.20.30.40:8080');
  assert.equal(merged.serverPath, 'http://10.20.30.40:8080/ImageUpload/upload');
  assert.equal(merged.gateNumber, '7');
  assert.equal(merged.faceCameraIndex, 2);
  assert.equal(merged.madrakCameraIndex, 3);
  assert.equal(merged.openGateLocal, true);
  assert.equal(merged.branchName, 'دادسرای شماره ۴ تهران');
  assert.equal(merged.printerName, 'BIXOLON-SRP');
});

test('parseEnvRuntimeOverrides parses complete .env.example configuration into GateConfig', () => {
  const fullEnv = `
    PORT=3050
    GATE_NUMBER=4
    KIOSK_API_BASE="http://192.168.50.10"
    API_MODE="legacy"
    EXECUTION_MODE="live"
    SERVER_PATH="http://192.168.50.10:8080/ImageUpload/upload"
    SIGNAL_SERVER="http://192.168.50.10:8080/message"
    SERVER_RELAY_ADDRESS="http://192.168.50.10:8080/Device/OpenGate?gateNumber="
    OPEN_GATE_LOCAL=true
    GATE_RELAY_ADDRESS="http://172.16.5.20/?Command(DriveRelay1,5000)"
    BRANCH_NAME="دادسرای شماره ۳"
    PRINTER_NAME="BIXOLON-80"
    FACE_CENTER_THRESHOLD=45
    FACE_CAMERA_INDEX=2
    MADRAK_CAMERA_INDEX=3
    FACE_CAMERA_ROTATION=0
    MADRAK_CAMERA_ROTATION_CART=-90
    MADRAK_CAMERA_ROTATION_DOCS=-180
    TRAFFIC_MODE="fast_1"
    SYNC_TRAFFIC_MODE_FROM_SERVER=false
    ENTRY_MODE="branch"
  `;

  const envCfg = parseEnvRuntimeOverrides(fullEnv);
  assert.equal(envCfg.port, 3050);
  assert.equal(envCfg.gateNumber, '4');
  assert.equal(envCfg.kioskApiBase, 'http://192.168.50.10');
  assert.equal(envCfg.apiMode, 'legacy');
  assert.equal(envCfg.executionMode, 'live');
  assert.equal(envCfg.serverPath, 'http://192.168.50.10:8080/ImageUpload/upload');
  assert.equal(envCfg.openGateLocal, true);
  assert.equal(envCfg.gateRelayAddress, 'http://172.16.5.20/?Command(DriveRelay1,5000)');
  assert.equal(envCfg.branchName, 'دادسرای شماره ۳');
  assert.equal(envCfg.printerName, 'BIXOLON-80');
  assert.equal(envCfg.faceCenterThreshold, 45);
  assert.equal(envCfg.faceCameraIndex, 2);
  assert.equal(envCfg.madrakCameraIndex, 3);
  assert.equal(envCfg.faceCameraRotation, 0);
  assert.equal(envCfg.madrakCameraRotationCart, -90);
  assert.equal(envCfg.madrakCameraRotationDocs, -180);
  assert.equal(envCfg.trafficMode, 'fast_1');
  assert.equal(envCfg.syncTrafficModeFromServer, false);
  assert.equal(envCfg.entryMode, 'branch');

  const merged = mergeWindowsRuntimeOverrides(DEFAULT_CONFIG, envCfg);
  assert.equal(merged.gateNumber, '4');
  assert.equal(merged.serverPath, 'http://192.168.50.10:8080/ImageUpload/upload');
  assert.equal(merged.openGateLocal, true);
  assert.equal(merged.faceCameraIndex, 2);
  assert.equal(merged.printerName, 'BIXOLON-80');
  assert.equal(merged.trafficMode, 'fast_1');
  assert.equal(merged.executionMode, 'live');
});

test('selectDualKioskCameras automatically distinguishes tablet front camera and connected USB card webcam', () => {
  // Swapped OS enumeration: USB webcam at index 0, Integrated Front Camera at index 1
  const swapped = selectDualKioskCameras(
    [
      { deviceId: 'obs-1', label: 'OBS Virtual Camera' },
      { deviceId: 'usb-cam', label: 'USB 2.0 HD UVC WebCam (046d:0825)' },
      { deviceId: 'tab-front', label: 'Integrated Camera Front (Intel)' },
    ],
    { faceCameraIndex: 0, madrakCameraIndex: 1 }
  );
  assert.equal(swapped.cameraCount, 2);
  assert.equal(swapped.autoDetectedLabels, true);
  assert.equal(swapped.faceDevice?.deviceId, 'tab-front');
  assert.equal(swapped.madrakDevice?.deviceId, 'usb-cam');

  // Ambiguous labels fall back to configured faceCameraIndex / madrakCameraIndex
  const fallback = selectDualKioskCameras(
    [
      { deviceId: 'cam-a', label: '' },
      { deviceId: 'cam-b', label: '' },
    ],
    { faceCameraIndex: 0, madrakCameraIndex: 1 }
  );
  assert.equal(fallback.autoDetectedLabels, false);
  assert.equal(fallback.faceDevice?.deviceId, 'cam-a');
  assert.equal(fallback.madrakDevice?.deviceId, 'cam-b');
});

test('analyzeFaceFrameData and analyzeDocumentSlotFrame enforce quality gates before advancing stages', () => {
  const w = 80;
  const h = 60;
  const makeBuffer = (r: number, g: number, b: number) => {
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      buf[i * 4] = r;
      buf[i * 4 + 1] = g;
      buf[i * 4 + 2] = b;
      buf[i * 4 + 3] = 255;
    }
    return buf;
  };

  // 1. Dark / blocked camera frame -> low_light
  const darkCheck = analyzeFaceFrameData(makeBuffer(5, 5, 5), w, h, 50);
  assert.equal(darkCheck.passed, false);
  assert.equal(darkCheck.hint, 'low_light');

  // 2. Empty lit wall (no face) -> no_face
  const wallCheck = analyzeFaceFrameData(makeBuffer(160, 165, 175), w, h, 50);
  assert.equal(wallCheck.passed, false);
  assert.equal(wallCheck.hint, 'no_face');

  // 3. Textured centered face-like patch -> passed === true
  const faceBuf = makeBuffer(120, 130, 145);
  for (let y = 16; y < 44; y++) {
    for (let x = 28; x < 52; x++) {
      const idx = (y * w + x) * 4;
      // Skin chrominance + crisp eye/mouth contrast features
      const feature = (x + y) % 3 === 0 ? -42 : 12;
      faceBuf[idx] = Math.min(255, Math.max(0, 198 + feature));
      faceBuf[idx + 1] = Math.min(255, Math.max(0, 146 + feature));
      faceBuf[idx + 2] = Math.min(255, Math.max(0, 118 + feature));
    }
  }
  const centeredFace = analyzeFaceFrameData(faceBuf, w, h, 50);
  assert.equal(centeredFace.hasFace, true);
  assert.equal(centeredFace.isCentered, true);
  assert.equal(centeredFace.isSharp, true);
  assert.equal(centeredFace.passed, true);
  assert.equal(centeredFace.hint, 'ready');

  // 4. Off-center face -> move_right or move_left hint (never passes)
  const offCenterBuf = makeBuffer(120, 130, 145);
  for (let y = 16; y < 44; y++) {
    for (let x = 2; x < 24; x++) {
      const idx = (y * w + x) * 4;
      const feature = (x + y) % 3 === 0 ? -42 : 12;
      offCenterBuf[idx] = Math.min(255, Math.max(0, 198 + feature));
      offCenterBuf[idx + 1] = Math.min(255, Math.max(0, 146 + feature));
      offCenterBuf[idx + 2] = Math.min(255, Math.max(0, 118 + feature));
    }
  }
  const offCheck = analyzeFaceFrameData(offCenterBuf, w, h, 50);
  assert.equal(offCheck.passed, false);
  assert.equal(offCheck.hint, 'move_right');

  // 5. Document slot baseline vs National ID card inserted
  const emptyTray = makeBuffer(210, 212, 215);
  const unchanged = analyzeDocumentSlotFrame(emptyTray, emptyTray, w, h);
  assert.equal(unchanged.detected, false);

  const cardPlaced = new Uint8ClampedArray(emptyTray);
  for (let y = 15; y < 45; y++) {
    for (let x = 20; x < 60; x++) {
      const idx = (y * w + x) * 4;
      const pattern = (x * y) % 2 === 0 ? 45 : 130;
      cardPlaced[idx] = pattern;
      cardPlaced[idx + 1] = pattern + 15;
      cardPlaced[idx + 2] = pattern + 35;
    }
  }
  const placedCheck = analyzeDocumentSlotFrame(cardPlaced, emptyTray, w, h);
  assert.equal(placedCheck.detected, true);
});

test('normalizeCameraRotationDeg, rotateCameraStep90, getCameraVideoRotationClasses, and camera swapping work consistently', () => {
  assert.equal(normalizeCameraRotationDeg(0), 0);
  assert.equal(normalizeCameraRotationDeg(90), 90);
  assert.equal(normalizeCameraRotationDeg(-90), 270);
  assert.equal(normalizeCameraRotationDeg(-180), 180);
  assert.equal(normalizeCameraRotationDeg(450), 90);
  assert.equal(normalizeCameraRotationDeg(undefined), 0);

  assert.equal(rotateCameraStep90(0, 90), 90);
  assert.equal(rotateCameraStep90(90, 90), 180);
  assert.equal(rotateCameraStep90(180, 90), 270);
  assert.equal(rotateCameraStep90(270, 90), 0);
  assert.equal(rotateCameraStep90(0, -90), 270);

  assert.match(getCameraVideoRotationClasses(90, 'cover-fullscreen'), /rotate-90/);
  assert.match(getCameraVideoRotationClasses(-90, 'contain-frame'), /rotate-\[270deg\]/);

  const devices = [
    { deviceId: 'cam-usb', label: 'Logitech C270 USB Webcam', groupId: 'g1' },
    { deviceId: 'cam-front', label: 'Integrated Front Camera', groupId: 'g2' },
  ];
  const normalSel = selectDualKioskCameras(devices, { swapDualCameras: false });
  assert.equal(normalSel.faceDevice?.deviceId, 'cam-front');
  assert.equal(normalSel.madrakDevice?.deviceId, 'cam-usb');

  const swappedSel = selectDualKioskCameras(devices, { swapDualCameras: true });
  assert.equal(swappedSel.faceDevice?.deviceId, 'cam-usb');
  assert.equal(swappedSel.madrakDevice?.deviceId, 'cam-front');
});

test('gate-open crash hardening and fast_1 / fast_2 traffic mode & entry parsing', () => {
  // Numeric / null / undefined room numbers must never throw .trim() TypeError
  assert.equal(formatRoomLabel(204), 'اتاق ۲۰۴');
  assert.equal(formatRoomLabel(null), '');
  assert.equal(formatRoomLabel(undefined), '');
  assert.equal(toPersianNumbers(null), '');
  assert.equal(toPersianNumbers(undefined), '');

  const verifyWithNumericRoom = parseVerificationResponse(
    JSON.stringify({
      ok: true,
      matched: true,
      turnNumber: 1205,
      entryId: 205,
      gateOpened: true,
      queueRecord: {
        id: 'gq-205',
        roomNumber: 308,
        floor: 3,
        companionsCount: '2',
      },
    })
  );
  assert.equal(verifyWithNumericRoom.kind, 'approved');
  assert.equal(verifyWithNumericRoom.queueRecord?.roomNumber, '308');
  assert.equal(formatRoomLabel(verifyWithNumericRoom.queueRecord?.roomNumber), 'اتاق ۳۰۸');
  assert.equal(verifyWithNumericRoom.queueRecord?.companionsCount, 2);

  // Wrapped { data } / { result } and numeric enum TrafficMode responses
  const wrappedNumFast1 = normalizeTrafficModeResponse({
    data: { gateNumber: 3, mode: 1 },
  });
  assert.equal(wrappedNumFast1.kioskTrafficMode, 'fast_1');
  assert.equal(wrappedNumFast1.gateNumber, 3);
  assert.equal(wrappedNumFast1.requiresFaceCapture, true);
  assert.equal(wrappedNumFast1.requiresIdCard, false);

  const wrappedStrFast2 = normalizeTrafficModeResponse({
    result: { TrafficMode: 'fast-2', GateNumber: 2 },
  });
  assert.equal(wrappedStrFast2.kioskTrafficMode, 'fast_2');
  assert.equal(wrappedStrFast2.gateNumber, 2);
  assert.equal(wrappedStrFast2.requiresFaceCapture, false);

  // resolveEffectiveTrafficMode preserves configured .env fast_1/fast_2 when server poll fails
  const fallbackFast1 = resolveEffectiveTrafficMode({
    executionMode: 'live',
    configuredMode: 'fast_1',
    syncFromServer: true,
    gateNumber: '2',
    serverResult: { ok: false, data: normalizeTrafficModeResponse({ mode: 'normal' }, 2) },
  });
  assert.equal(fallbackFast1.kioskTrafficMode, 'fast_1');
  assert.equal(fallbackFast1.gateNumber, 2);

  const liveServerFast2 = resolveEffectiveTrafficMode({
    executionMode: 'live',
    configuredMode: 'normal',
    syncFromServer: true,
    gateNumber: '1',
    serverResult: { ok: true, data: normalizeTrafficModeResponse({ modeCode: 2 }, 1) },
  });
  assert.equal(liveServerFast2.kioskTrafficMode, 'fast_2');

  // Wrapped TrafficEntry with gateOpened=true does not force double OpenGate
  const entryAlreadyOpened = parseTrafficEntryResponse({
    data: {
      ok: true,
      entryId: 401,
      turnNumber: 1401,
      trafficMode: 1,
      gateOpened: true,
    },
  });
  assert.equal(entryAlreadyOpened.ok, true);
  assert.equal(entryAlreadyOpened.trafficMode, 'fast_1');
  assert.equal(entryAlreadyOpened.turnNumber, 1401);
  assert.equal(entryAlreadyOpened.gateOpened, true);
  assert.equal(entryAlreadyOpened.shouldOpenGate, false);

  // Legacy { id: "{1402}" } wrapped entry
  const legacyFast2Entry = parseTrafficEntryResponse({
    result: { id: '{1402}', trafficMode: 'fast_2' },
  });
  assert.equal(legacyFast2Entry.ok, true);
  assert.equal(legacyFast2Entry.turnNumber, 1402);
  assert.equal(legacyFast2Entry.shouldOpenGate, true);
});

test('parseVerificationResponse handles PascalCase, double-serialized JSON, BOM, wrapped envelopes, negated Persian, and plain-text tickets', () => {
  // 1) PascalCase legacy ASP.NET response with BOM
  const pascalLegacy = parseVerificationResponse(
    '\uFEFF' + JSON.stringify({ Message: 'هویت با موفقیت تأیید شد', Id: '{1088}' })
  );
  assert.equal(pascalLegacy.kind, 'approved');
  assert.equal(pascalLegacy.ticketNumber, '1088');

  // 2) Double-serialized JSON string (ASP.NET Ok(JsonConvert.SerializeObject(...)))
  const doubleEncoded = parseVerificationResponse(
    JSON.stringify(JSON.stringify({ message: 'تایید شد', id: '{1099}' }))
  );
  assert.equal(doubleEncoded.kind, 'approved');
  assert.equal(doubleEncoded.ticketNumber, '1099');

  // 3) Wrapped { data: { ... } } PascalCase v2 response
  const wrappedV2 = parseVerificationResponse(
    JSON.stringify({
      Success: true,
      Data: { Matched: true, TurnNumber: 2045, GateOpened: true, Message: 'موفق' },
    })
  );
  assert.equal(wrappedV2.kind, 'approved');
  assert.equal(wrappedV2.ticketNumber, '2045');
  assert.equal(wrappedV2.gateOpened, true);

  // 4) Negated Persian message ("تایید نشد") must NEVER falsely approve
  const negated = parseVerificationResponse(
    JSON.stringify({ Message: 'احراز هویت تایید نشد', Id: '' })
  );
  assert.equal(negated.kind, 'mismatch_fail');

  // 5) Plain-text legacy ticket number "{1120}"
  const plainTicket = parseVerificationResponse('{1120}');
  assert.equal(plainTicket.kind, 'approved');
  assert.equal(plainTicket.ticketNumber, '1120');

  // 6) HTML SPA fallback or error page stays invalid_json (triggers legacy endpoint fallback)
  const spaHtml = parseVerificationResponse('<!doctype html><html><body>Not Found</body></html>');
  assert.equal(spaHtml.kind, 'invalid_json');
});

test('server-driven live TrafficMode & fast_1/fast_2 entry parsing handles Persian labels, primitives, gate arrays, and PascalCase envelopes', () => {
  // Persian digits/labels and common server aliases
  assert.equal(normalizeTrafficModeValue('سریع ۱'), 'fast_1');
  assert.equal(normalizeTrafficModeValue('تردد سریع ۲'), 'fast_2');
  assert.equal(normalizeTrafficModeValue('فقط چهره'), 'fast_1');
  assert.equal(normalizeTrafficModeValue('دکمه شماره'), 'fast_2');
  assert.equal(normalizeTrafficModeValue('معمولی'), 'normal');
  assert.equal(normalizeTrafficModeValue('quick_1'), 'fast_1');
  assert.equal(normalizeTrafficModeValue('face_only'), 'fast_1');
  assert.equal(normalizeTrafficModeValue('button_only'), 'fast_2');
  assert.equal(normalizeTrafficModeValue(2), 'fast_2');

  // Primitive number/string TrafficMode responses
  assert.equal(normalizeTrafficModeResponse(1, 3).kioskTrafficMode, 'fast_1');
  assert.equal(normalizeTrafficModeResponse(1, 3).gateNumber, 3);
  assert.equal(normalizeTrafficModeResponse('fast_2', 2).kioskTrafficMode, 'fast_2');
  assert.equal(normalizeTrafficModeResponse({ ok: true, data: 'fast_1' }, 4).kioskTrafficMode, 'fast_1');

  // Array of gates matching fallbackGateNumber
  const gateArrayPayload = {
    gates: [
      { gateNumber: 1, kioskTrafficMode: 'normal' },
      { gateNumber: 2, trafficType: 1 },
      { gateNumber: 3, entryMode: 'fast_2' },
    ],
  };
  assert.equal(normalizeTrafficModeResponse(gateArrayPayload, 2).kioskTrafficMode, 'fast_1');
  assert.equal(normalizeTrafficModeResponse(gateArrayPayload, 3).kioskTrafficMode, 'fast_2');

  // Nested { config: { trafficType: 1 } }
  const nestedConfig = normalizeTrafficModeResponse({ config: { trafficType: 1, gateNumber: 5 } }, 5);
  assert.equal(nestedConfig.kioskTrafficMode, 'fast_1');
  assert.equal(nestedConfig.gateNumber, 5);

  // hasExplicitTrafficModeField distinguishes real traffic mode payloads from plain Kiosk/Config
  assert.equal(hasExplicitTrafficModeField({ branchName: 'شعبه ۱', minCompareScore: 0.65 }), false);
  assert.equal(hasExplicitTrafficModeField({ branchName: 'شعبه ۱', trafficType: 2 }), true);
  assert.equal(hasExplicitTrafficModeField(gateArrayPayload, 2), true);

  // PascalCase / wrapped / Persian-field TrafficEntry responses
  const pascalEntry = parseTrafficEntryResponse({
    Data: { TurnNumber: 2050, GateOpened: true, TrafficMode: 'fast_1', RelayIp: '192.168.2.226', RelayNum: 2 },
  });
  assert.equal(pascalEntry.ok, true);
  assert.equal(pascalEntry.turnNumber, 2050);
  assert.equal(pascalEntry.trafficMode, 'fast_1');
  assert.equal(pascalEntry.gateOpened, true);
  assert.equal(pascalEntry.shouldOpenGate, false);
  assert.equal(pascalEntry.relayIp, '192.168.2.226');
  assert.equal(pascalEntry.relayNum, 2);

  const nobatEntry = parseTrafficEntryResponse({
    Result: { Nobat: '۳۰۱', Success: true },
  });
  assert.equal(nobatEntry.ok, true);
  assert.equal(nobatEntry.turnNumber, 301);
  assert.equal(nobatEntry.shouldOpenGate, true);
});

test('Fast1/Fast2/FastEntry/SignalR builders and parseSignalRTrafficModeEvent enforce applyToAll and targetGateNumbers', () => {
  const cfg = {
    kioskApiBase: 'http://192.168.2.250:8080',
    signalServer: 'http://192.168.2.250:8080/message',
    gateNumber: '2',
  };
  assert.equal(buildKioskFast1Url(cfg), 'http://192.168.2.250:8080/api/Kiosk/Fast1?gn=2');
  assert.equal(buildKioskFast2Url(cfg), 'http://192.168.2.250:8080/api/Kiosk/Fast2?gn=2');
  assert.equal(buildKioskFastEntryUrl(cfg), 'http://192.168.2.250:8080/api/Kiosk/FastEntry?gn=2');
  assert.equal(buildSignalRHubUrl(cfg), 'http://192.168.2.250:8080/message');
  assert.equal(
    buildSignalRHubUrl({ kioskApiBase: 'http://192.168.2.250:8080', signalServer: '192.168.2.250:8080' }),
    'http://192.168.2.250:8080/message'
  );

  // 1) Direct KIOSK_TRAFFIC_MODE_CHANGED with applyToAll: true -> applies to any gate
  const allEvent = parseSignalRTrafficModeEvent(
    'KIOSK_TRAFFIC_MODE_CHANGED',
    [{ kioskTrafficMode: 'fast_1', modeCode: 1, applyToAll: true }],
    3
  );
  assert.equal(allEvent.matched, true);
  assert.equal(allEvent.appliesToGate, true);
  assert.equal(allEvent.config?.kioskTrafficMode, 'fast_1');
  assert.equal(allEvent.config?.gateNumber, 3);

  // 2) TrafficModeChanged with applyToAll: false and targetGateNumbers -> filters strictly
  const targetedMatch = parseSignalRTrafficModeEvent(
    'TrafficModeChanged',
    [{ kioskTrafficMode: 'fast_2', modeCode: 2, applyToAll: false, targetGateNumbers: [1, 3] }],
    3
  );
  assert.equal(targetedMatch.matched, true);
  assert.equal(targetedMatch.appliesToGate, true);
  assert.equal(targetedMatch.config?.kioskTrafficMode, 'fast_2');

  const targetedMiss = parseSignalRTrafficModeEvent(
    'TrafficModeChanged',
    [{ kioskTrafficMode: 'fast_2', modeCode: 2, applyToAll: false, targetGateNumbers: [1, 3] }],
    2
  );
  assert.equal(targetedMiss.matched, true);
  assert.equal(targetedMiss.appliesToGate, false);

  // 3) SendMessage with eventType == "KIOSK_TRAFFIC_MODE_CHANGED" (both object and JSON string)
  const sendMsgMatch = parseSignalRTrafficModeEvent(
    'SendMessage',
    [
      'system',
      JSON.stringify({
        eventType: 'KIOSK_TRAFFIC_MODE_CHANGED',
        kioskTrafficMode: 'fast_1',
        modeCode: 1,
        applyToAll: true,
      }),
    ],
    1
  );
  assert.equal(sendMsgMatch.matched, true);
  assert.equal(sendMsgMatch.appliesToGate, true);
  assert.equal(sendMsgMatch.config?.kioskTrafficMode, 'fast_1');

  // 4) Unrelated SendMessage must be ignored
  const unrelatedMsg = parseSignalRTrafficModeEvent(
    'SendMessage',
    ['operator', JSON.stringify({ eventType: 'CHAT_NOTICE', text: 'hello' })],
    1
  );
  assert.equal(unrelatedMsg.matched, false);
  assert.equal(unrelatedMsg.appliesToGate, false);
});








