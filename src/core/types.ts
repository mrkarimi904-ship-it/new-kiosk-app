export type KioskScreenVariant = 'express' | 'branch';

export type KioskTrafficMode = 'normal' | 'normal_no_match' | 'fast_1' | 'fast_2';

export type ActiveView = 'kiosk_express' | 'kiosk_branch' | 'kiosk_cameras';

export type AutoKioskStage =
  | 'fast_button_ready'
  | 'detecting_face'
  | 'capturing_face'
  | 'awaiting_card'
  | 'verifying'
  | 'select_branch'
  | 'gate_open'
  | 'rejected';

export type ExecutionMode = 'simulation' | 'live';

export type KioskApiMode = 'kiosk_v2' | 'legacy';

export type SimulationOutcome =
  | 'approved'
  | 'liveness_fail'
  | 'mismatch_fail'
  | 'invalid_json'
  | 'network_error'
  | 'relay_fail'
  | 'printer_fail';

export type MadrakType = 'Background' | 'Cart' | 'Doc' | 'Unknown';

export type SignalConnectionState = 'connected' | 'reconnecting' | 'disconnected';

export type SpoolerStatus = 'running' | 'restarted' | 'stopped' | 'error';

export interface SpoolerCheckResult {
  status: SpoolerStatus;
  serviceName: string;
  detail: string;
  checkedAt: string;
  alertSent?: boolean;
}

export type GateRelayState = 'idle' | 'opening' | 'opened' | 'failed';

export type KioskStage =
  | 'ready'
  | 'scanning_face'
  | 'awaiting_document'
  | 'processing'
  | 'approved'
  | 'rejected_liveness'
  | 'rejected_mismatch'
  | 'error_invalid_json'
  | 'error_network'
  | 'camera_corrupted';

export enum SignalMessageType {
  NewConnection = 0,
  ReloadData = 1,
  DuplicateConnection = 2,
  BlockConnection = 3,
  NewGateConnection = 4,
  DisconnectPeer = 5,
  NewDevice = 6,
}

export enum GateDeviceTypes {
  StandReader = 0,
  BarcodeReader = 1,
}

export enum GateDirections {
  Entry = 0,
  Exit = 1,
}

export interface GateDevice {
  Id?: number;
  GateType: GateDeviceTypes;
  DeviceIp?: string;
  RelayIp?: string;
  RelayNum?: number;
  ReaderId?: number;
  GateDirection?: GateDirections;
  GateNumber: number;
  CloseDelay?: number;
}

export interface SignalingGateInfo {
  GateNumber: string;
  GateDevice: GateDevice | null;
}

export interface DeviceListSignal {
  MessageType: SignalMessageType;
  MyInfo: SignalingGateInfo | null;
  Message: string;
}

export interface HealthReport {
  DeviceId: string;
  Timestamp: string;
  CpuUsage: number;
  MemoryUsage: number;
  DiskTotalMB: number;
  DiskFreeMB: number;
  DiskUsagePercent: number;
  UptimeSeconds: number;
  Status: string;
}

/**
 * Active branch/department item returned by GET /api/Kiosk/Branches
 */
export interface KioskBranch {
  id: string;
  code: string;
  name: string;
  building: string;
  floor: string;
  roomRange: string;
  defaultHost: string;
  hostRole: string;
  capacity: number;
  activeCount: number;
  availableSlots: number;
  waitMinutes: number;
  category: string;
}

/**
 * Public kiosk settings returned by GET /api/Kiosk/Config
 */
export interface KioskPublicConfig {
  branchName: string;
  minCompareScore: number;
  gateCount: number;
  serverTime: string;
  kioskTrafficMode?: KioskTrafficMode;
  modeCode?: number;
  serverOnlyGateOpen?: boolean;
}

/**
 * Response from GET /api/Kiosk/TrafficMode?gateNumber=1
 */
export interface KioskTrafficModeConfig {
  gateNumber: number;
  kioskTrafficMode: KioskTrafficMode;
  modeCode: number;
  requiresIdCard: boolean;
  requiresFaceCapture: boolean;
  requiresFaceCompare: boolean;
  printsTurnTicket: boolean;
  opensGateImmediately: boolean;
}

/**
 * Request payload for POST /api/Kiosk/TrafficEntry
 */
export interface KioskTrafficEntryPayload {
  gateNumber: number;
  deviceId: string;
  trafficMode: 'fast_1' | 'fast_2';
  faceImageBase64?: string;
  faceFrameAddr?: string;
  livenessScore?: number;
}

/**
 * Response JSON from POST /api/Kiosk/TrafficEntry
 */
export interface KioskTrafficEntryResponse {
  ok: boolean;
  entryId: number;
  turnNumber: number;
  trackingCode: string;
  trafficMode: KioskTrafficMode;
  shouldPrintTicket: boolean;
  shouldOpenGate: boolean;
  gateOpened?: boolean;
  relayIp?: string;
  relayNum?: number;
  printedAt?: string;
  message?: string;
}

export type KioskHelpRequestReason =
  | 'visitor_button'
  | 'consecutive_failures'
  | 'timeout'
  | 'relay_failure';

/**
 * Request payload sent to POST /api/Kiosk/HelpRequest?gateNumber={gn}&gn={gn}
 * so the backend announces "کیوسک شماره {gateNumber} نیاز به یاری دارد" on the server speaker.
 */
export interface KioskHelpRequestPayload {
  gateNumber: number;
  gn: number;
  deviceId: string;
  branchName: string;
  reason: KioskHelpRequestReason;
  stage: string;
  consecutiveFailures: number;
  speakOnServerSpeaker: boolean;
  announcementText: string;
  announcementTextDigits: string;
  requestedAt: string;
}

export interface KioskHelpRequestResponse {
  ok: boolean;
  announced: boolean;
  announcementText?: string;
  requestId?: string;
  message?: string;
}

/**
 * Companion item sent in POST /api/Kiosk/PreRegister and PUT /api/Kiosk/Queue/{turnOrRecordId}
 */
export interface KioskCompanion {
  fullName: string;
  nationalId: string;
  phone: string;
  relation: string;
  description: string;
}

export interface PreRegisterPayload {
  entryId: number;
  turnNumber: number;
  gateNumber: number;
  departmentId: string;
  nationalId: string;
  fullName: string;
  phone: string;
  visitPurpose: string;
  companions: KioskCompanion[];
}

export interface KioskQueueRecord {
  id: string;
  entryId: number;
  turnNumber: number;
  gateNumber: number;
  status: string;
  departmentId?: string;
  departmentName?: string;
  building?: string;
  floor?: string;
  roomNumber?: string;
  hostName?: string;
  nationalId?: string;
  fullName?: string;
  phone?: string;
  visitPurpose?: string;
  companionsCount: number;
  companions: KioskCompanion[];
  createdAt: string;
  updatedAt?: string;
  trafficMode?: KioskTrafficMode;
}

export interface KioskVerifyApiResponse {
  ok: boolean;
  matched: boolean;
  turnNumber: number;
  entryId: number;
  queueRecordId: string;
  livenessLabel?: string;
  livenessScore?: number;
  compareScore?: number;
  minCompareScore?: number;
  gateNumber: number;
  gateOpened: boolean;
  message: string;
  queueRecord?: KioskQueueRecord;
}

/**
 * Mirrors every key from App.config in Dadban.Gate.Sgi plus new /api/Kiosk/* API base & mode.
 */
export interface GateConfig {
  apiMode: KioskApiMode;
  kioskApiBase: string;
  serverPath: string;
  signalServer: string;
  gateNumber: string;
  serverRelayAddress: string;
  faceCenterThreshold: number;
  faceCameraIndex: number;
  madrakCameraIndex: number;
  faceCameraDeviceId?: string;
  madrakCameraDeviceId?: string;
  faceCameraLabel?: string;
  madrakCameraLabel?: string;
  faceCameraMirror?: boolean;
  madrakCameraMirror?: boolean;
  openGateLocal: boolean;
  gateRelayAddress: string;
  branchName: string;
  faceCameraRotation: number;
  madrakCameraRotationCart: number;
  madrakCameraRotationDocs: number;
  printerName: string;
  executionMode: ExecutionMode;
  simulationOutcome: SimulationOutcome;
  trafficMode?: KioskTrafficMode;
  syncTrafficModeFromServer?: boolean;
  swapDualCameras?: boolean;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  autoNightlyRefresh?: boolean;
}

export interface FaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CapturedFaceCandidate {
  id: number;
  fullDataUrl: string;
  cropDataUrl: string;
  sharpness: number;
  timestamp: string;
}

export interface VerificationResult {
  kind: 'approved' | 'liveness_fail' | 'mismatch_fail' | 'invalid_json';
  rawMessage: string;
  displayMessage: string;
  ticketNumber: string;
  entryId?: number;
  queueRecordId?: string;
  livenessLabel?: string;
  livenessScore?: number;
  compareScore?: number;
  minCompareScore?: number;
  gateOpened?: boolean;
  queueRecord?: KioskQueueRecord;
  trafficMode?: KioskTrafficMode;
  trackingCode?: string;
  relayIp?: string;
  relayNum?: number;
  printedAt?: string;
}

export interface BranchVisualMeta {
  number: number;
  colorName: string;
  accentHex: string;
  badgeBgClass: string;
  borderClass: string;
  textClass: string;
  iconKey: 'scale' | 'file' | 'gavel' | 'clipboard' | 'shield' | 'heart';
}

export interface ReceiptRecord {
  ticketNumber: string;
  entryId?: number;
  queueRecordId?: string;
  trackingCode?: string;
  trafficMode?: KioskTrafficMode;
  jalaliDate: string;
  timeStr: string;
  branchName: string;
  gateNumber: string;
  printerName: string;
  madrakType: MadrakType;
  departmentName?: string;
  departmentLocation?: string;
  hostName?: string;
  visitorName?: string;
  visitPurpose?: string;
  companionsCount?: number;
  branchVisualNumber?: number;
  branchColorName?: string;
  branchColorHex?: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface EndpointTrace {
  id: string;
  timestamp: string;
  method: 'POST' | 'GET' | 'PUT' | 'WS';
  url: string;
  detail: string;
  status: 'ok' | 'error' | 'pending';
  responsePreview?: string;
}
