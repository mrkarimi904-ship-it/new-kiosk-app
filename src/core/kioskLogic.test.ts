import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  autoNormalizeCardAngle,
  buildDerivedConfigFromIp,
  buildKioskBranchesUrl,
  buildKioskCompareUrl,
  buildKioskConfigUrl,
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
  getPersianDateTime,
  getTimeNow,
  isConfigValid,
  normalizeKioskBranch,
  normalizeScorePercent,
  normalizeTrafficModeResponse,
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
  parseTrafficEntryResponse,
  parseVerificationResponse,
  parseViewFromHash,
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



