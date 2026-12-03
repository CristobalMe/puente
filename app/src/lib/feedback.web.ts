/**
 * Web: the same notes played live with Web Audio (no file to fetch, so they land on the same frame
 * as the animation), plus the Vibration API where the browser has it (Android Chrome).
 * Browsers only allow audio after a user gesture, so the context is unlocked on the first touch.
 */
import { ATTACK_S, SOUNDS, type SoundName } from "./sound-spec";

let ctx: AudioContext | null = null;

function audio() {
  if (ctx) return ctx;
  const AC = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}

function play(name: SoundName) {
  const ac = audio();
  if (!ac || ac.state !== "running") return;
  const t0 = ac.currentTime + 0.005;
  for (const n of SOUNDS[name]) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = n.wave ?? "sine";
    osc.frequency.value = n.f;
    gain.gain.setValueAtTime(0.0001, t0 + n.at);
    gain.gain.linearRampToValueAtTime(n.gain, t0 + n.at + ATTACK_S);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
    osc.connect(gain).connect(ac.destination);
    osc.start(t0 + n.at);
    osc.stop(t0 + n.at + n.dur + 0.02);
  }
}

function vibrate(pattern: number | number[]) {
  try {
    (globalThis.navigator as Navigator | undefined)?.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}

export function preloadFeedback() {
  if (typeof window === "undefined") return;
  const unlock = () => {
    const ac = audio();
    if (ac && ac.state !== "running") ac.resume().catch(() => {});
  };
  window.addEventListener("pointerdown", unlock, { capture: true });
  window.addEventListener("keydown", unlock, { capture: true });
}

export const feedback = {
  tap: () => vibrate(6),
  press: () => vibrate(10),
  success: () => {
    play("success");
    vibrate([14, 70, 22]);
  },
  error: () => {
    play("error");
    vibrate([30, 50, 30]);
  },
  notify: () => {
    play("notify");
    vibrate([20, 60, 20]);
  },
  scan: () => {
    play("scan");
    vibrate(12);
  },
};
