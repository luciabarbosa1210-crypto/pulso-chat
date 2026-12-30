let audioCtx = null;
let ringTimer = null;

function ensureCtx() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx?.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, duration = 0.09, type = 'sine', volume = 0.07, delay = 0) {
  const enabled = localStorage.getItem('pulso_sounds') !== '0';
  if (!enabled) return;
  const ctx = ensureCtx();
  if (!ctx) return;

  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export const sounds = {
  join() {
    playTone(523.25, 0.09, 'sine', 0.07, 0);
    playTone(659.25, 0.12, 'sine', 0.07, 0.08);
  },
  leave() {
    playTone(523.25, 0.09, 'sine', 0.06, 0);
    playTone(392.0, 0.13, 'sine', 0.06, 0.08);
  },
  mute() {
    playTone(340, 0.07, 'triangle', 0.05, 0);
  },
  unmute() {
    playTone(480, 0.07, 'triangle', 0.05, 0);
  },
  message() {
    playTone(720, 0.07, 'sine', 0.045, 0);
  },
  startRing() {
    this.stopRing();
    const chime = () => {
      playTone(587.33, 0.16, 'sine', 0.07, 0);
      playTone(783.99, 0.22, 'sine', 0.07, 0.18);
    };
    chime();
    ringTimer = setInterval(chime, 2200);
  },
  stopRing() {
    if (ringTimer) {
      clearInterval(ringTimer);
      ringTimer = null;
    }
  },
};
