import {
  analyzeDocumentSlotFrame,
  analyzeFaceFrameData,
  getTimeNow,
  normalizeCameraRotationDeg,
  selectDualKioskCameras,
} from '../core/kioskLogic';
import type {
  DocumentSlotAnalysis,
  FaceQualityCheck,
  VideoInputDescriptor,
} from '../core/kioskLogic';
import type { CapturedFaceCandidate, FaceRect, GateConfig } from '../core/types';
import { computeCanvasMetrics } from '../services/gateApi';

export interface OpenedDualCameras {
  faceStream: MediaStream | null;
  madrakStream: MediaStream | null;
  faceLabel: string;
  madrakLabel: string;
  cameraCount: number;
  autoDetectedLabels: boolean;
  permissionError?: string;
}

interface NativeFaceDetectorLike {
  detect: (
    image: CanvasImageSource
  ) => Promise<Array<{ boundingBox?: { x: number; y: number; width: number; height: number } }>>;
}

let cachedNativeDetector: NativeFaceDetectorLike | null | undefined;

function getNativeFaceDetector(): NativeFaceDetectorLike | null {
  if (cachedNativeDetector !== undefined) return cachedNativeDetector;
  const win = window as Window & {
    FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetectorLike;
  };
  if (typeof win.FaceDetector === 'function') {
    try {
      cachedNativeDetector = new win.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      return cachedNativeDetector;
    } catch {
      cachedNativeDetector = null;
      return null;
    }
  }
  cachedNativeDetector = null;
  return null;
}

function stopStream(stream: MediaStream | null | undefined) {
  if (!stream) return;
  stream.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // ignore
    }
  });
}

async function openVideoStreamByDeviceId(
  deviceId: string | undefined,
  fallbackFacing?: 'user' | 'environment'
): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    if (deviceId) {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: { exact: deviceId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    }
  } catch {
    // Fall back below if exact deviceId constraints fail
  }

  if (fallbackFacing) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { facingMode: fallbackFacing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Automatically discovers and opens:
 * - Built-in tablet front camera (faceStream)
 * - External connected USB webcam for National ID card (madrakStream)
 */
export async function openDualKioskCameras(
  config: Pick<GateConfig, 'faceCameraIndex' | 'madrakCameraIndex' | 'swapDualCameras'>
): Promise<OpenedDualCameras> {
  if (!navigator.mediaDevices?.getUserMedia || !navigator.mediaDevices?.enumerateDevices) {
    return {
      faceStream: null,
      madrakStream: null,
      faceLabel: '',
      madrakLabel: '',
      cameraCount: 0,
      autoDetectedLabels: false,
      permissionError: 'مرورگر از دسترسی مستقیم دوربین پشتیبانی نمی‌کند',
    };
  }

  let initialProbeStream: MediaStream | null = null;
  try {
    let devices = await navigator.mediaDevices.enumerateDevices();
    let videoInputs: VideoInputDescriptor[] = devices
      .filter((d) => d.kind === 'videoinput')
      .map((d) => ({ deviceId: d.deviceId, label: d.label, groupId: d.groupId }));

    const hasReadableLabels = videoInputs.some((d) => Boolean(d.label.trim()));
    if (!hasReadableLabels) {
      // Request one video stream first so Chromium/Edge unlocks hardware device labels & IDs
      initialProbeStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      devices = await navigator.mediaDevices.enumerateDevices();
      videoInputs = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d) => ({ deviceId: d.deviceId, label: d.label, groupId: d.groupId }));
    }

    const selection = selectDualKioskCameras(videoInputs, {
      faceCameraIndex: config.faceCameraIndex,
      madrakCameraIndex: config.madrakCameraIndex,
      swapDualCameras: config.swapDualCameras,
    });

    let faceStream: MediaStream | null = null;
    const probeTrackId = initialProbeStream?.getVideoTracks()[0]?.getSettings()?.deviceId;

    if (selection.faceDevice?.deviceId && probeTrackId === selection.faceDevice.deviceId) {
      faceStream = initialProbeStream;
      initialProbeStream = null;
    } else {
      stopStream(initialProbeStream);
      initialProbeStream = null;
      faceStream = await openVideoStreamByDeviceId(selection.faceDevice?.deviceId, 'user');
    }

    let madrakStream: MediaStream | null = null;
    if (
      selection.madrakDevice?.deviceId &&
      selection.madrakDevice.deviceId !== selection.faceDevice?.deviceId
    ) {
      madrakStream = await openVideoStreamByDeviceId(selection.madrakDevice.deviceId);
    }

    return {
      faceStream,
      madrakStream,
      faceLabel:
        selection.faceDevice?.label ||
        faceStream?.getVideoTracks()[0]?.label ||
        (faceStream ? 'دوربین چهره تبلت' : ''),
      madrakLabel:
        selection.madrakDevice?.label ||
        madrakStream?.getVideoTracks()[0]?.label ||
        (madrakStream ? 'وب‌کم کارت ملی' : ''),
      cameraCount: selection.cameraCount,
      autoDetectedLabels: selection.autoDetectedLabels,
    };
  } catch (err) {
    stopStream(initialProbeStream);
    return {
      faceStream: null,
      madrakStream: null,
      faceLabel: '',
      madrakLabel: '',
      cameraCount: 0,
      autoDetectedLabels: false,
      permissionError:
        err instanceof Error ? err.message : 'عدم دسترسی به دوربین تبلت یا وب‌کم',
    };
  }
}

const ANALYSIS_LONG = 160;
const ANALYSIS_SHORT = 120;

function drawRotatedVideoToCanvas(
  video: HTMLVideoElement,
  targetCanvas: HTMLCanvasElement,
  rotationDeg: number,
  mirrorX: boolean,
  targetW: number,
  targetH: number
): CanvasRenderingContext2D | null {
  const safeW = Math.max(16, Math.trunc(targetW || 640));
  const safeH = Math.max(16, Math.trunc(targetH || 480));
  const norm = normalizeCameraRotationDeg(rotationDeg);
  const swap = norm === 90 || norm === 270;
  targetCanvas.width = safeW;
  targetCanvas.height = safeH;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  if (!video || video.videoWidth < 16 || video.videoHeight < 16) {
    ctx.fillStyle = '#050914';
    ctx.fillRect(0, 0, safeW, safeH);
    return ctx;
  }

  const drawW = swap ? safeH : safeW;
  const drawH = swap ? safeW : safeH;

  ctx.save();
  ctx.translate(safeW / 2, safeH / 2);
  if (mirrorX) {
    ctx.scale(-1, 1);
  }
  if (norm !== 0) {
    ctx.rotate((norm * Math.PI) / 180);
  }
  ctx.drawImage(video, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
  return ctx;
}

export async function evaluateLiveFaceVideoFrame(
  video: HTMLVideoElement,
  faceCenterThreshold: number,
  faceRotationDeg = 0
): Promise<FaceQualityCheck> {
  if (!video || video.videoWidth < 16 || video.videoHeight < 16) {
    return {
      passed: false,
      hasFace: false,
      isCentered: false,
      isSharp: false,
      isWellLit: false,
      hint: 'no_face',
      hintTextFa: 'در انتظار تصویر دوربین چهره...',
      faceRect: null,
      sharpness: 0,
      meanBrightness: 0,
    };
  }

  const norm = normalizeCameraRotationDeg(faceRotationDeg);
  const swap = norm === 90 || norm === 270;
  const analysisW = swap ? ANALYSIS_SHORT : ANALYSIS_LONG;
  const analysisH = swap ? ANALYSIS_LONG : ANALYSIS_SHORT;

  const canvas = document.createElement('canvas');
  const ctx = drawRotatedVideoToCanvas(video, canvas, norm, true, analysisW, analysisH);
  if (!ctx) {
    return analyzeFaceFrameData([], analysisW, analysisH, faceCenterThreshold);
  }

  let nativeFaceBox: FaceRect | null = null;
  const detector = getNativeFaceDetector();
  if (detector) {
    try {
      const detected = await detector.detect(canvas);
      const box = detected[0]?.boundingBox;
      if (box && box.width > 12 && box.height > 12) {
        nativeFaceBox = {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        };
      }
    } catch {
      // Native FaceDetector unavailable in runtime; pure analyzer handles it seamlessly
    }
  }

  const rgba = ctx.getImageData(0, 0, analysisW, analysisH).data;
  return analyzeFaceFrameData(rgba, analysisW, analysisH, faceCenterThreshold, nativeFaceBox);
}

export function captureSharpFaceCandidate(
  video: HTMLVideoElement,
  frameIndex: number,
  detectedRect: FaceRect | null,
  faceRotationDeg = 0
): CapturedFaceCandidate {
  const norm = normalizeCameraRotationDeg(faceRotationDeg);
  const swap = norm === 90 || norm === 270;
  const rawW = Math.max(160, video?.videoWidth || 640);
  const rawH = Math.max(160, video?.videoHeight || 480);
  const outW = swap ? rawH : rawW;
  const outH = swap ? rawW : rawH;
  const analysisW = swap ? ANALYSIS_SHORT : ANALYSIS_LONG;
  const analysisH = swap ? ANALYSIS_LONG : ANALYSIS_SHORT;

  const fullCanvas = document.createElement('canvas');
  drawRotatedVideoToCanvas(video, fullCanvas, norm, true, outW, outH);

  // Crop tightly around detected face (with padding) when available, else center oval
  let cx: number;
  let cy: number;
  let cw: number;
  let ch: number;
  if (detectedRect && detectedRect.width > 8 && detectedRect.height > 8) {
    const sx = fullCanvas.width / analysisW;
    const sy = fullCanvas.height / analysisH;
    const padX = detectedRect.width * 0.25 * sx;
    const padY = detectedRect.height * 0.28 * sy;
    cw = Math.min(fullCanvas.width, Math.max(160, Math.round(detectedRect.width * sx + padX * 2)));
    ch = Math.min(fullCanvas.height, Math.max(180, Math.round(detectedRect.height * sy + padY * 2)));
    cx = Math.max(0, Math.min(fullCanvas.width - cw, Math.round(detectedRect.x * sx - padX)));
    cy = Math.max(0, Math.min(fullCanvas.height - ch, Math.round(detectedRect.y * sy - padY)));
  } else {
    cw = Math.round(fullCanvas.width * 0.42);
    ch = Math.round(fullCanvas.height * 0.56);
    cx = Math.round((fullCanvas.width - cw) / 2);
    cy = Math.round((fullCanvas.height - ch) / 2);
  }

  const MAX_CROP_DIM = 640;
  const cropScale = Math.min(1, MAX_CROP_DIM / Math.max(cw, ch));
  const outCropW = Math.max(120, Math.round(cw * cropScale));
  const outCropH = Math.max(120, Math.round(ch * cropScale));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = outCropW;
  cropCanvas.height = outCropH;
  const cctx = cropCanvas.getContext('2d');
  if (cctx) {
    cctx.drawImage(fullCanvas, cx, cy, cw, ch, 0, 0, outCropW, outCropH);
  }

  const cropMetrics = computeCanvasMetrics(cropCanvas);
  return {
    id: frameIndex,
    fullDataUrl: fullCanvas.toDataURL('image/jpeg', 0.86),
    cropDataUrl: cropCanvas.toDataURL('image/jpeg', 0.86),
    sharpness: cropMetrics.sharpness,
    timestamp: getTimeNow(),
  };
}

export function sampleVideoRgba(
  video: HTMLVideoElement,
  width = ANALYSIS_LONG,
  height = ANALYSIS_SHORT
): Uint8ClampedArray | null {
  if (!video || video.videoWidth < 16 || video.videoHeight < 16) return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

export function evaluateLiveMadrakVideoFrame(
  video: HTMLVideoElement,
  baselineRgba: Uint8ClampedArray
): DocumentSlotAnalysis {
  const current = sampleVideoRgba(video, ANALYSIS_LONG, ANALYSIS_SHORT);
  if (!current) {
    return { detected: false, diffScore: 0, coverage: 0, sharpness: 0 };
  }
  return analyzeDocumentSlotFrame(current, baselineRgba, ANALYSIS_LONG, ANALYSIS_SHORT);
}

export function captureMadrakImagesFromVideo(
  video: HTMLVideoElement,
  rotationDeg: number
): { fullDataUrl: string; cropDataUrl: string; sharpness: number } {
  const norm = normalizeCameraRotationDeg(rotationDeg);
  const swap = norm === 90 || norm === 270;
  const rawW = Math.max(160, video?.videoWidth || 640);
  const rawH = Math.max(160, video?.videoHeight || 480);
  const outW = swap ? rawH : rawW;
  const outH = swap ? rawW : rawH;

  const fullCanvas = document.createElement('canvas');
  drawRotatedVideoToCanvas(video, fullCanvas, norm, false, outW, outH);

  // Crop National ID portrait/photo region (adaptive center/right card photo band)
  const cropCanvas = document.createElement('canvas');
  const cw = Math.max(160, Math.round(fullCanvas.width * 0.45));
  const ch = Math.max(180, Math.round(fullCanvas.height * 0.55));
  const cx = Math.round((fullCanvas.width - cw) / 2);
  const cy = Math.round((fullCanvas.height - ch) / 2);
  cropCanvas.width = cw;
  cropCanvas.height = ch;
  const cctx = cropCanvas.getContext('2d');
  if (cctx) {
    cctx.drawImage(fullCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
  }

  const metrics = computeCanvasMetrics(cropCanvas);
  return {
    fullDataUrl: fullCanvas.toDataURL('image/jpeg', 0.88),
    cropDataUrl: cropCanvas.toDataURL('image/jpeg', 0.92),
    sharpness: metrics.sharpness,
  };
}
