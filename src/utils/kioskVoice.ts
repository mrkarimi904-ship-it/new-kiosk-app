/**
 * Persian step-by-step voice guidance engine for elderly and low-literacy kiosk visitors.
 * Uses Web Speech API (fa-IR) at a calm, slower rate (0.85) with subtle Web Audio feedback,
 * and safely handles headless/browsers without speechSynthesis.
 */

export const STAGE_VOICE_PROMPTS = {
  fast_button_ready: 'برای دریافت برگه نوبت و باز شدن درب، دکمه بزرگ دریافت شماره را لمس کنید.',
  detecting_face: 'لطفاً مستقیم به دوربین نگاه کنید و کمی نزدیک‌تر بیایید.',
  detecting_face_fast1: 'لطفاً مستقیم به دوربین نگاه کنید؛ نیاز به قرار دادن کارت ملی نیست.',
  capturing_face: 'چهره شما شناسایی شد، لطفاً چند لحظه ثابت بمانید.',
  awaiting_card: 'حالا کارت ملی خود را در محفظه زیر صفحه قرار دهید.',
  verifying: 'لطفاً کمی صبر کنید، در حال بررسی تصویر هستیم.',
  verifying_normal_no_match: 'تصاویر شما ثبت شد، در حال صدور نوبت و باز کردن درب هستیم.',
  verifying_fast1: 'تصویر شما ثبت شد، در حال صدور نوبت و باز کردن درب هستیم.',
  select_branch: 'هویت شما تائید شد. لطفاً با لمس شماره یا رنگ مرکز، مقصد خود را انتخاب کنید.',
  gate_open: 'درب باز شد، لطفاً عبور کنید و برگه نوبت را بردارید.',
  take_ticket_reminder: 'لطفاً برگه نوبت خود را بردارید.',
  gate_relay_failed: 'نوبت شما ثبت شد، اما درب باز نشد. راهنما در حال آمدن است، لطفاً همین جا منتظر بمانید.',
  rejected: 'دوباره تلاش کنید. لطفاً مقابل دوربین قرار بگیرید.',
  help_requested: 'درخواست کمک ارسال شد. راهنما در حال آمدن است، لطفاً همین جا منتظر بمانید.',
} as const;

let audioCtx: AudioContext | null = null;

function playGentleChime(kind: 'prompt' | 'success' | 'alert' = 'prompt'): void {
  if (typeof window === 'undefined') return;
  try {
    const nav = navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } };
    if (nav.userActivation && !nav.userActivation.hasBeenActive) {
      return;
    }
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    const freqs =
      kind === 'success'
        ? [523.25, 659.25]
        : kind === 'alert'
          ? [440, 392]
          : [480, 540];

    osc.frequency.setValueAtTime(freqs[0], now);
    osc.frequency.setValueAtTime(freqs[1], now + 0.14);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start(now);
    osc.stop(now + 0.36);
  } catch {
    // Audio playback may be blocked prior to user gesture — fail silently
  }
}

export function stopPersianVoice(): void {
  if (typeof window === 'undefined') return;
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // Ignore
  }
}

export function speakPersianCalm(
  text: string,
  options: {
    muted?: boolean;
    tone?: 'prompt' | 'success' | 'alert';
    rate?: number;
  } = {}
): void {
  if (options.muted || typeof window === 'undefined') return;

  playGentleChime(options.tone ?? 'prompt');

  try {
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;

    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'fa-IR';
    utterance.rate = options.rate ?? 0.85; // Calm, clear, slightly slower for seniors
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    const voices = synth.getVoices();
    const persianVoice = voices.find(
      (v) => v.lang.toLowerCase().startsWith('fa') || v.name.toLowerCase().includes('persian')
    );
    if (persianVoice) {
      utterance.voice = persianVoice;
    }

    synth.speak(utterance);
  } catch {
    // Fail silently if speech synthesis is unavailable
  }
}
