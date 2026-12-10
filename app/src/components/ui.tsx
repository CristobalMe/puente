/**
 * Design-system primitives (same vocabulary as ROSS src/components/ui): Button, Card, Eyebrow, Badge, Field, Screen.
 * Flat: solid fills, no shadows/elevation. Press feedback starts on touch-down and springs back (motion.tsx).
 */
import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { feedback } from "@/lib/feedback";
import { colors, fonts, motion, radius, space, type } from "@/theme";
import { usePressScale } from "./motion";

// ---------- Button ----------
type ButtonVariant = "primary" | "secondary" | "success" | "accent" | "dark" | "danger" | "outline" | "ghost";
type ButtonSize = "lg" | "md" | "sm";

const buttonFill: Record<ButtonVariant, { bg: string; pressed: string; fg: string; border?: string }> = {
  primary: { bg: colors.primaryStrong, pressed: colors.primaryDeep, fg: colors.white },
  secondary: { bg: colors.muted, pressed: colors.mutedStrong, fg: colors.foreground },
  success: { bg: colors.secondary, pressed: colors.secondaryStrong, fg: colors.ink },
  accent: { bg: colors.accent, pressed: colors.accentStrong, fg: colors.ink },
  dark: { bg: colors.ink, pressed: colors.inkSoft, fg: colors.white },
  danger: { bg: colors.dangerStrong, pressed: "#B91C1C", fg: colors.white },
  outline: { bg: "transparent", pressed: colors.primaryStrong, fg: colors.primaryStrong, border: colors.primaryStrong },
  ghost: { bg: "transparent", pressed: colors.muted, fg: colors.foreground },
};
const buttonHeight: Record<ButtonSize, number> = { lg: 64, md: 56, sm: 40 };

export type ButtonProps = Omit<PressableProps, "style" | "children"> & {
  title: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  /** Haptic on touch-down: "tap" for keys and toggles, "press" for committing actions. */
  haptic?: "tap" | "press";
  style?: StyleProp<ViewStyle>;
};

export function Button({ title, variant = "primary", size = "md", loading, disabled, icon, haptic, style, onPressIn, onPressOut, ...rest }: ButtonProps) {
  const f = buttonFill[variant];
  const press = usePressScale(variant === "ghost" ? 1 : motion.pressScale);
  const off = disabled || loading;
  return (
    <Animated.View style={[{ transform: [{ scale: press.scale }], opacity: disabled ? 0.45 : 1 }, style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !!off, busy: !!loading }}
        disabled={off}
        onPressIn={(e) => {
          press.onPressIn();
          if (haptic) feedback[haptic]();
          onPressIn?.(e);
        }}
        onPressOut={(e) => {
          press.onPressOut();
          onPressOut?.(e);
        }}
        style={({ pressed }) => [
          styles.button,
          {
            height: buttonHeight[size],
            paddingHorizontal: size === "sm" ? space.lg : space.xl,
            backgroundColor: pressed ? f.pressed : f.bg,
            borderWidth: f.border ? 4 : 0,
            borderColor: f.border,
          },
        ]}
        {...rest}
      >
        {({ pressed }) => (
          <>
            {loading ? <ActivityIndicator color={f.fg} /> : icon}
            <Text
              style={[
                styles.buttonText,
                { color: variant === "outline" && pressed ? colors.white : f.fg, fontSize: size === "lg" ? 18 : size === "sm" ? 14 : 16 },
              ]}
            >
              {title}
            </Text>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

// ---------- BackButton (header): 44x44 tap target around a small chevron, same visual size as before ----------
export function BackButton({ onPress, canGoBack = true }: { onPress?: () => void; canGoBack?: boolean }) {
  const press = usePressScale(0.85);
  if (!canGoBack) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Regresar"
      hitSlop={8}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={styles.backButton}
    >
      <Animated.View style={{ transform: [{ scale: press.scale }, { rotate: "45deg" }] }}>
        <View style={styles.backChevron} />
      </Animated.View>
    </Pressable>
  );
}

// ---------- Card ("color block": solid fill, no border, no shadow) ----------
type Tint = "white" | "gray" | "blue" | "green" | "amber" | "red" | "primary" | "emerald" | "yellow" | "dark";
const tintBg: Record<Tint, { bg: string; fg: string }> = {
  white: { bg: colors.white, fg: colors.foreground },
  gray: { bg: colors.muted, fg: colors.foreground },
  blue: { bg: colors.primaryTint, fg: colors.foreground },
  green: { bg: colors.secondaryTint, fg: colors.foreground },
  amber: { bg: colors.accentTint, fg: colors.foreground },
  red: { bg: colors.dangerTint, fg: colors.foreground },
  primary: { bg: colors.primaryStrong, fg: colors.white },
  emerald: { bg: colors.secondary, fg: colors.ink },
  yellow: { bg: colors.accent, fg: colors.ink },
  dark: { bg: colors.ink, fg: colors.white },
};

export function cardFg(tint: Tint = "gray") {
  return tintBg[tint].fg;
}

export function Card({
  tint = "gray",
  pad = "md",
  onPress,
  style,
  children,
}: {
  tint?: Tint;
  pad?: "sm" | "md" | "lg";
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const padding = pad === "sm" ? space.lg : pad === "lg" ? space.xxl : space.xl;
  const base = [styles.card, { backgroundColor: tintBg[tint].bg, padding }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return <PressCard style={base} onPress={onPress}>{children}</PressCard>;
}

function PressCard({ style, onPress, children }: { style: StyleProp<ViewStyle>; onPress: () => void; children: ReactNode }) {
  const press = usePressScale(0.98);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} onPressIn={press.onPressIn} onPressOut={press.onPressOut}>
      <Animated.View style={[style, { transform: [{ scale: press.scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

// ---------- Text helpers ----------
export function Eyebrow({ children, color = colors.mutedForeground, style }: { children: ReactNode; color?: string; style?: StyleProp<TextStyle> }) {
  return <Text style={[type.eyebrow, { color }, style]}>{children}</Text>;
}

export function Title({ children, level = "h1", color = colors.foreground, style }: { children: ReactNode; level?: "display" | "h1" | "h2" | "h3"; color?: string; style?: StyleProp<TextStyle> }) {
  return <Text style={[type[level], { color }, style]}>{children}</Text>;
}

export function Body({ children, muted, color, style }: { children: ReactNode; muted?: boolean; color?: string; style?: StyleProp<TextStyle> }) {
  return <Text style={[type.body, { color: color ?? (muted ? colors.mutedForeground : colors.foreground) }, style]}>{children}</Text>;
}

// ---------- Badge ----------
type Tone = "gray" | "blue" | "green" | "amber" | "red" | "dark";
const toneBg: Record<Tone, { bg: string; fg: string }> = {
  gray: { bg: colors.mutedStrong, fg: colors.ink },
  blue: { bg: colors.primaryStrong, fg: colors.white },
  green: { bg: colors.secondary, fg: colors.ink },
  amber: { bg: colors.accent, fg: colors.ink },
  red: { bg: colors.dangerStrong, fg: colors.white },
  dark: { bg: colors.ink, fg: colors.white },
};

export function Badge({ label, tone = "gray" }: { label: string; tone?: Tone }) {
  return (
    <View style={[styles.badge, { backgroundColor: toneBg[tone].bg }]}>
      <Text style={[styles.badgeText, { color: toneBg[tone].fg }]}>{label}</Text>
    </View>
  );
}

// ---------- Field ----------
export function Field({ label, style, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: space.sm }}>
      <Eyebrow>{label}</Eyebrow>
      <TextInput placeholderTextColor={colors.mutedForeground} style={[styles.input, style]} {...props} />
    </View>
  );
}

// ---------- Screen ----------
export function Screen({ children, scroll = true, onRefresh }: { children: ReactNode; scroll?: boolean; onRefresh?: () => Promise<unknown> }) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = onRefresh
    ? async () => {
        setRefreshing(true);
        try {
          await onRefresh();
        } finally {
          setRefreshing(false);
        }
      }
    : undefined;
  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={styles.screen}>
      {scroll ? (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.screenContent}
          refreshControl={refresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primaryStrong} /> : undefined}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.screenContent, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap: space.md }, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    borderRadius: radius.md,
  },
  buttonText: { fontFamily: fonts.semibold },
  card: { borderRadius: radius.lg, gap: space.sm },
  badge: { alignSelf: "flex-start", borderRadius: radius.full, paddingHorizontal: space.md, paddingVertical: space.xs },
  badgeText: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 1, textTransform: "uppercase" },
  input: {
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.muted,
    paddingHorizontal: space.lg,
    fontFamily: fonts.regular,
    fontSize: 18,
    color: colors.foreground,
  },
  screen: { flex: 1, backgroundColor: colors.background },
  screenContent: { padding: space.xl, gap: space.lg },
  backButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  backChevron: { width: 10, height: 10, borderLeftWidth: 2.5, borderBottomWidth: 2.5, borderColor: colors.ink },
});
