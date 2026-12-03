/**
 * Sound + haptics for iOS/Android. Fired on the same frame as the visual change (Apple: "harmony"),
 * and only for moments that matter: a payment landing, an error, a request arriving, a QR read.
 */
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import type { SoundName } from "./sound-spec";

const files: Record<SoundName, number> = {
  success: require("../../assets/sounds/success.wav"),
  error: require("../../assets/sounds/error.wav"),
  notify: require("../../assets/sounds/notify.wav"),
  scan: require("../../assets/sounds/scan.wav"),
};
const players: Partial<Record<SoundName, AudioPlayer>> = {};

function play(name: SoundName) {
  try {
    const p = (players[name] ??= createAudioPlayer(files[name]));
    p.seekTo(0);
    p.play();
  } catch {
    /* sound is a bonus, never a blocker */
  }
}

const quiet = (p: Promise<unknown>) => p.catch(() => {});

/** Load the players up front so the first sound isn't late. The silent switch is respected. */
export function preloadFeedback() {
  quiet(setAudioModeAsync({ playsInSilentMode: false }));
  (Object.keys(files) as SoundName[]).forEach((n) => {
    try {
      players[n] ??= createAudioPlayer(files[n]);
    } catch {
      /* ignore */
    }
  });
}

export const feedback = {
  /** Keypad keys, segmented controls: a tick you feel, no sound. */
  tap: () => quiet(Haptics.selectionAsync()),
  /** A committing press (Cobrar, Aceptar). */
  press: () => quiet(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  success: () => {
    play("success");
    quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
  },
  error: () => {
    play("error");
    quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
  },
  notify: () => {
    play("notify");
    quiet(Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
  },
  scan: () => {
    play("scan");
    quiet(Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
  },
};
