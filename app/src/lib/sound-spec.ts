/**
 * Puente's sounds, as notes. One source for both renderers: the web plays them live with Web Audio
 * (zero latency, same frame as the animation) and scripts/gen-sounds.ts renders the same notes to
 * WAV files for iOS/Android. Short, soft, and only for moments that matter (Apple: "utility").
 */
export type Note = { f: number; at: number; dur: number; gain: number; wave?: "sine" | "triangle" };
export type SoundName = "success" | "error" | "notify" | "scan";

export const SOUNDS: Record<SoundName, Note[]> = {
  // Payment or top-up landed: two bright notes, a fifth apart, the second one rings out.
  success: [
    { f: 1046.5, at: 0, dur: 0.12, gain: 0.22 },
    { f: 1568, at: 0.09, dur: 0.42, gain: 0.26 },
    { f: 3136, at: 0.09, dur: 0.18, gain: 0.04 },
  ],
  // Something failed: two low, short, falling notes.
  error: [
    { f: 330, at: 0, dur: 0.11, gain: 0.2, wave: "triangle" },
    { f: 247, at: 0.13, dur: 0.16, gain: 0.2, wave: "triangle" },
  ],
  // A customer is asking the merchant for a top-up.
  notify: [
    { f: 784, at: 0, dur: 0.1, gain: 0.18 },
    { f: 988, at: 0.08, dur: 0.1, gain: 0.18 },
    { f: 1175, at: 0.16, dur: 0.32, gain: 0.2 },
  ],
  // The camera read a QR.
  scan: [{ f: 1760, at: 0, dur: 0.06, gain: 0.14 }],
};

/** Soft attack, exponential release: no clicks. */
export const ATTACK_S = 0.006;
