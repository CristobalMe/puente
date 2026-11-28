/**
 * Puente · Flat Design tokens, ported 1:1 from ROSS (frontend/src/styles/globals.css).
 * Zero artificial depth: no shadows, no elevation, no blur, no decorative gradients.
 * Hierarchy comes from size, weight and solid color blocks.
 */
export const colors = {
  background: "#FFFFFF",
  foreground: "#111827",

  // Primary = action blue. `primaryStrong` goes behind white text to pass WCAG AA (5.2:1).
  primary: "#3B82F6",
  primaryStrong: "#2563EB",
  primaryDeep: "#1D4ED8",
  primaryTint: "#EFF6FF",
  primaryTintStrong: "#DBEAFE",

  // Secondary / accent carry ink text (7.3:1 and 9.1:1).
  secondary: "#10B981",
  secondaryStrong: "#059669",
  secondaryTint: "#ECFDF5",
  secondaryTintStrong: "#D1FAE5",

  accent: "#F59E0B",
  accentStrong: "#D97706",
  accentTint: "#FFFBEB",
  accentTintStrong: "#FEF3C7",

  danger: "#EF4444",
  dangerStrong: "#DC2626",
  dangerTint: "#FEF2F2",

  muted: "#F3F4F6",
  mutedStrong: "#E5E7EB",
  mutedForeground: "#4B5563",
  border: "#E5E7EB",
  ink: "#111827",
  inkSoft: "#1F2937",
  white: "#FFFFFF",
} as const;

export const radius = { md: 6, lg: 8, full: 999 } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const fonts = {
  regular: "Outfit_400Regular",
  semibold: "Outfit_600SemiBold",
  bold: "Outfit_700Bold",
  extrabold: "Outfit_800ExtraBold",
} as const;

/** Headings: weight 800, -0.02em tracking, tight line height. */
export const type = {
  display: { fontFamily: fonts.extrabold, fontSize: 56, lineHeight: 58, letterSpacing: -1.1 },
  h1: { fontFamily: fonts.extrabold, fontSize: 40, lineHeight: 42, letterSpacing: -0.8 },
  h2: { fontFamily: fonts.extrabold, fontSize: 28, lineHeight: 30, letterSpacing: -0.56 },
  h3: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 24, letterSpacing: -0.3 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  small: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 19 },
  // Uppercase `tracking-wider` labels.
  eyebrow: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 1, textTransform: "uppercase" as const },
} as const;

/** Press feedback = color shift + scale (ROSS uses hover:scale-105; on touch we scale on press). */
export const motion = { pressScale: 0.97, durationMs: 200 } as const;
