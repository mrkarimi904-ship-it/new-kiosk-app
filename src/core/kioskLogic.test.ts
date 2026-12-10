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
  buildKioskVerifyUrl,
  buildOpenGateUrl,
  buildPreRegisterPayload,
  buildTouchCompanions,
  buildUploadUrl,
  classifyDocumentSignature,
  extractServerIp,
  generateAppConfigXml,
  getBranchVisualMeta,
  getPersianDateTime,
  getTimeNow,
  isConfigValid,
  isFaceCentered,
  isFrameCorrupted,
  isTouchDebounced,
  normalizeRotation,
  parseVerificationResponse,
  parseViewFromHash,
  selectSharpestFrame,
  shouldAutoTriggerGuardAlert,
  toPersianNumbers,
  viewToHash,
} from './kioskLogic';

test('new /api/Kiosk/* endpoint builders produce exact paths and query params', () => {
  assert.equal(buildKioskConfigUrl(DEFAULT_CONFIG), 'http://192.168.18.37/api/Kiosk/Config');
  assert.equal(buildKioskBranchesUrl(DEFAULT_CONFIG), 'http://192.168.18.37/api/Kiosk/Branches');
  assert.equal(buildKioskLivenessUrl(DEFAULT_CONFIG), 'http://192.168.18.37/api/Kiosk/Liveness');
  assert.equal(
    buildKioskCompareUrl(DEFAULT_CONFIG, true),
    'http://192.168.18.37/api/Kiosk/Compare?autoOpenGate=true&gn=1'
  );
  assert.equal(
    buildKioskVerifyUrl(DEFAULT_CONFIG, 'Cart'),
    'http://192.168.18.37/api/Kiosk/Verify?gn=1&cm=Cart'
  );
  assert.equal(
    buildKioskPreRegisterUrl(DEFAULT_CONFIG),
    'http://192.168.18.37/api/Kiosk/PreRegister'
  );
  assert.equal(
    buildKioskQueueUrl(DEFAULT_CONFIG, 'gq-154'),
    'http://192.168.18.37/api/Kiosk/Queue/gq-154'
  );
  assert.equal(
    buildKioskOpenGateUrl(DEFAULT_CONFIG),
    'http://192.168.18.37/api/Kiosk/OpenGate?gateNumber=1'
  );
  assert.equal(buildKioskHealthUrl(DEFAULT_CONFIG), 'http://192.168.18.37/api/Kiosk/Health');
});

test('endpoint builders preserve both kiosk_v2 and legacy Dadban URLs', () => {
  // Default kiosk_v2 mode
  assert.equal(
    buildUploadUrl(DEFAULT_CONFIG, 'Cart'),
    'http://192.168.18.37/api/Kiosk/Verify?gn=1&cm=Cart'
  );
  assert.equal(
    buildOpenGateUrl(DEFAULT_CONFIG),
    'http://192.168.18.37/api/Kiosk/OpenGate?gateNumber=1'
  );

  // Legacy mode
  const legacyCfg = { ...DEFAULT_CONFIG, apiMode: 'legacy' as const };
  assert.equal(
    buildUploadUrl(legacyCfg, 'Doc'),
    'http://192.168.18.37/ImageUpload/upload?gn=1&cm=Doc'
  );
  assert.equal(
    buildOpenGateUrl(legacyCfg),
    'http://192.168.18.37/Device/OpenGate?gateNumber=1'
  );

  // Local relay mode (openGateLocal = true)
  assert.equal(
    buildOpenGateUrl({ ...DEFAULT_CONFIG, openGateLocal: true }),
    'http://172.16.2.15/?Command(DriveRelay1,5000)'
  );
});

test('setup wizard IP derivation updates kioskApiBase and all legacy URLs', () => {
  assert.equal(extractServerIp(DEFAULT_CONFIG.signalServer), '192.168.18.37');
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
  assert.ok(xml.includes('key="kioskApiBase" value="http://192.168.18.37"'));
  assert.ok(xml.includes('key="serverPath" value="http://192.168.18.37/ImageUpload/upload"'));
});

test('hash routing and touch-only companions work for full-screen kiosk terminals', () => {
  assert.equal(parseViewFromHash(''), 'kiosk_express');
  assert.equal(parseViewFromHash('#kiosk-express'), 'kiosk_express');
  assert.equal(parseViewFromHash('#kiosk-branch'), 'kiosk_branch');
  assert.equal(parseViewFromHash('#diagnostics'), 'diagnostics');
  assert.equal(parseViewFromHash('#settings'), 'settings');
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
