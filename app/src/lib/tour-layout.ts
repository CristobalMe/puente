/** Geometry for the onboarding spotlight. Pure (no React Native) so `npm test` can cover it. */

export type Rect = { x: number; y: number; w: number; h: number };
export type Size = { width: number; height: number };

/** Grows `r` by `pad` on every side and keeps it inside the window. */
export function padRect(r: Rect, pad: number, win: Size): Rect {
  const x = Math.max(0, r.x - pad);
  const y = Math.max(0, r.y - pad);
  const right = Math.min(win.width, r.x + r.w + pad);
  const bottom = Math.min(win.height, r.y + r.h + pad);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

/** A target is usable when it has size and at least part of it is on screen. */
export function visible(r: Rect, win: Size): boolean {
  return r.w > 0 && r.h > 0 && r.x < win.width && r.y < win.height && r.x + r.w > 0 && r.y + r.h > 0;
}

export type TipPlacement = { side: "below" | "above" | "bottom"; top?: number; bottom?: number };

/**
 * Where the message bubble goes: under the hole if it fits, else above it, else pinned to the bottom
 * of the screen (the hole is huge). `est` is the bubble's expected height; "above" anchors by its
 * bottom edge, so the real height does not matter once chosen.
 */
export function placeTip(hole: Rect, win: Size, est = 220, gap = 12, margin = 16): TipPlacement {
  const below = win.height - (hole.y + hole.h);
  if (below >= est + gap + margin) return { side: "below", top: hole.y + hole.h + gap };
  if (hole.y >= est + gap + margin) return { side: "above", bottom: win.height - hole.y + gap };
  return { side: "bottom", bottom: margin };
}

/** Index of the next step at or after `from` whose target can be shown; -1 when none is left. */
export function nextUsable(from: number, count: number, usable: (i: number) => boolean): number {
  for (let i = Math.max(0, from); i < count; i++) if (usable(i)) return i;
  return -1;
}

/** Only one tour may be on screen at a time: the others wait their turn. */
export class TourLock {
  private owner: unknown = null;

  /** True when `who` now holds the lock (or already did). */
  take(who: unknown): boolean {
    if (this.owner && this.owner !== who) return false;
    this.owner = who;
    return true;
  }

  release(who: unknown) {
    if (this.owner === who) this.owner = null;
  }
}
