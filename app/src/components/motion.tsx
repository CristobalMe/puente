/**
 * Motion, Apple style (WWDC "Designing Fluid Interfaces"):
 *  - springs, not durations; critically damped (no bounce) by default
 *  - animate from the current value, so anything can be interrupted mid-flight
 *  - press feedback starts on touch-down
 *  - reduced motion = short cross-fades instead of movement
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { colors, fonts, radius } from "@/theme";
import { feedback } from "@/lib/feedback";

const native = Platform.OS !== "web";

/** Apple's (response, dampingRatio) -> mass/stiffness/damping. response ≈ seconds to reach the target. */
export function spring(response = 0.35, dampingRatio = 1) {
  const stiffness = (2 * Math.PI / response) ** 2;
  return { stiffness, damping: (4 * Math.PI * dampingRatio) / response, mass: 1, useNativeDriver: native };
}

let reduced = false;
AccessibilityInfo.isReduceMotionEnabled?.()
  .then((v) => (reduced = v))
  .catch(() => {});
AccessibilityInfo.addEventListener?.("reduceMotionChanged", (v: boolean) => (reduced = v));

export function useReducedMotion() {
  const [r, setR] = useState(reduced);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.().then(setR).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.("reduceMotionChanged", setR);
    return () => sub?.remove?.();
  }, []);
  return r;
}

/** Content arrives: rises a few points and fades in. `delay` staggers lists (capped by the caller). */
export function Appear({ children, delay = 0, from = 14, scale = 1, style }: { children: ReactNode; delay?: number; from?: number; scale?: number; style?: StyleProp<ViewStyle> }) {
  const v = useRef(new Animated.Value(0)).current;
  const calm = useReducedMotion();
  useEffect(() => {
    const anim = calm
      ? Animated.timing(v, { toValue: 1, duration: 180, delay, useNativeDriver: native })
      : Animated.sequence([Animated.delay(delay), Animated.spring(v, { toValue: 1, ...spring(0.45, 1) })]);
    anim.start();
    return () => anim.stop();
  }, [v, delay, calm]);
  const transform = calm
    ? []
    : [
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) },
        ...(scale !== 1 ? [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [scale, 1] }) }] : []),
      ];
  return <Animated.View style={[{ opacity: v, transform }, style]}>{children}</Animated.View>;
}

/** Touch-down shrinks right away (100 ms ease-out); release springs back from wherever it is. */
export function usePressScale(to = 0.97) {
  const scale = useRef(new Animated.Value(1)).current;
  return {
    scale,
    onPressIn: () => {
      scale.stopAnimation();
      Animated.timing(scale, { toValue: to, duration: 100, easing: Easing.out(Easing.quad), useNativeDriver: native }).start();
    },
    onPressOut: () => Animated.spring(scale, { toValue: 1, ...spring(0.3, 1) }).start(),
  };
}

/** iOS-style segmented control: the selected pill slides (and can be redirected mid-slide). */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const [w, setW] = useState(0);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const x = useRef(new Animated.Value(0)).current;
  const seg = w / options.length;
  const first = useRef(true);
  useEffect(() => {
    if (!seg) return;
    if (first.current) {
      x.setValue(idx * seg);
      first.current = false;
    } else Animated.spring(x, { toValue: idx * seg, ...spring(0.3, 1) }).start();
  }, [idx, seg, x]);
  return (
    <View style={styles.segTrack} onLayout={(e) => setW(e.nativeEvent.layout.width - 8)}>
      {seg > 0 && <Animated.View style={[styles.segPill, { width: seg, transform: [{ translateX: x }] }]} />}
      {options.map((o) => (
        <Pressable
          key={o.value}
          accessibilityRole="tab"
          accessibilityState={{ selected: o.value === value }}
          style={styles.segItem}
          onPressIn={() => o.value !== value && feedback.tap()}
          onPress={() => onChange(o.value)}
        >
          <Text style={[styles.segText, { color: o.value === value ? colors.white : colors.mutedForeground }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const CHECK_LEN = 34;

/** Success: the disc settles in and the check draws itself. */
export function SuccessMark({ size = 72, color = colors.secondary }: { size?: number; color?: string }) {
  const disc = useRef(new Animated.Value(0)).current;
  const draw = useRef(new Animated.Value(0)).current;
  const [offset, setOffset] = useState(CHECK_LEN);
  const calm = useReducedMotion();
  useEffect(() => {
    // The stroke is driven through state (a few frames): animated SVG props leak RN-only attributes into the DOM on web.
    const id = draw.addListener(({ value }) => setOffset(CHECK_LEN * (1 - value)));
    return () => draw.removeListener(id);
  }, [draw]);
  useEffect(() => {
    if (calm) {
      disc.setValue(1);
      draw.setValue(1);
      return;
    }
    Animated.parallel([
      Animated.spring(disc, { toValue: 1, ...spring(0.4, 0.82) }),
      Animated.timing(draw, { toValue: 1, duration: 320, delay: 110, easing: Easing.out(Easing.cubic), useNativeDriver: false }),
    ]).start();
  }, [calm, disc, draw]);
  return (
    <Animated.View
      style={{ width: size, height: size, opacity: disc, transform: [{ scale: disc.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }}
      accessibilityRole="image"
      aria-hidden
    >
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Circle cx={24} cy={24} r={24} fill={color} />
        <Path
          d="M14 25 L21 32 L35 17"
          stroke={colors.ink}
          strokeWidth={4.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
          strokeDasharray={`${CHECK_LEN}`}
          strokeDashoffset={offset}
        />
      </Svg>
    </Animated.View>
  );
}

/** "Waiting" dot: a calm ~1 Hz breath (never the slow 0.2 Hz swell Apple warns about). Static with reduced motion. */
export function Pulse({ color = colors.primaryStrong, size = 10 }: { color?: string; size?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  const calm = useReducedMotion();
  useEffect(() => {
    if (calm) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
        Animated.timing(v, { toValue: 0, duration: 500, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v, calm]);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size,
        backgroundColor: color,
        opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }),
        transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.8] }) }],
      }}
    />
  );
}

/** A short horizontal shake for a wrong PIN or a refused payment. */
export function useShake() {
  const x = useRef(new Animated.Value(0)).current;
  const shake = () => {
    if (reduced) return;
    x.setValue(0);
    Animated.sequence(
      [10, -8, 6, -4, 0].map((toValue) => Animated.timing(x, { toValue, duration: 55, easing: Easing.out(Easing.quad), useNativeDriver: native })),
    ).start();
  };
  return { style: { transform: [{ translateX: x }] }, shake };
}

const styles = StyleSheet.create({
  segTrack: { flexDirection: "row", backgroundColor: "#E5E7EB", borderRadius: radius.md + 4, padding: 4, height: 48 },
  segPill: { position: "absolute", top: 4, bottom: 4, left: 4, backgroundColor: colors.ink, borderRadius: radius.md },
  segItem: { flex: 1, alignItems: "center", justifyContent: "center" },
  segText: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.1 },
});
