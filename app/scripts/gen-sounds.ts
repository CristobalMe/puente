/**
 * Renders src/lib/sound-spec.ts to 16-bit mono WAV files in assets/sounds (used by iOS/Android).
 *   node --experimental-strip-types scripts/gen-sounds.ts
 */
import { writeFileSync } from "node:fs";
import { ATTACK_S, SOUNDS, type Note } from "../src/lib/sound-spec.ts";

const RATE = 44100;

function render(notes: Note[]) {
  const end = Math.max(...notes.map((n) => n.at + n.dur)) + 0.02;
  const out = new Float32Array(Math.ceil(end * RATE));
  for (const n of notes) {
    const start = Math.floor(n.at * RATE);
    const len = Math.floor(n.dur * RATE);
    for (let i = 0; i < len; i++) {
      const t = i / RATE;
      const phase = 2 * Math.PI * n.f * t;
      const wave = n.wave === "triangle" ? (2 / Math.PI) * Math.asin(Math.sin(phase)) : Math.sin(phase);
      const env = t < ATTACK_S ? t / ATTACK_S : Math.exp((-5 * (t - ATTACK_S)) / n.dur);
      out[start + i]! += wave * env * n.gain;
    }
  }
  return out;
}

function wav(samples: Float32Array) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), 44 + i * 2));
  return buf;
}

for (const [name, notes] of Object.entries(SOUNDS)) {
  writeFileSync(new URL(`../assets/sounds/${name}.wav`, import.meta.url), wav(render(notes)));
  console.log(`assets/sounds/${name}.wav`);
}
