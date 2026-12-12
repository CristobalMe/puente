/**
 * Guided tour: dims the screen, cuts a hole around one element and explains it in a bubble.
 *
 *   const tour = useTour("comercio-teclado", steps, ready);
 *   <TourTarget tour={tour} id="amount">…</TourTarget>
 *   …
 *   {tour.element}
 *
 * Shows once per account (`scope` = merchant id; per device if omitted, see lib/tour.ts), can be skipped, and `tour.restart()` replays it. Steps whose
 * target is not on screen are skipped, so one list can serve screens that change shape.
 */
import { useCallback, useEffect, useRef, useState, type ElementRef, type ReactNode } from "react";
import { Modal, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { t } from "@/i18n/messages";
import { nextUsable, padRect, placeTip, visible, type Rect } from "@/lib/tour-layout";
import { tourMark, tourSeen } from "@/lib/tour";
import { colors, radius, space } from "@/theme";
import { Appear } from "./motion";
import { Body, Button, Card, Eyebrow, Row, Title } from "./ui";

export type TourStep = { target: string; title: string; body: string };

const DIM = "rgba(17,24,39,0.78)";
const HOLE_PAD = 8;
/** Lets the screen finish its first layout and entrance animations before measuring. */
const START_DELAY_MS = 700;

type Node = ElementRef<typeof View>;

function measure(node: Node | undefined): Promise<Rect | null> {
  if (!node) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 500);
    node.measureInWindow((x: number, y: number, w: number, h: number) => {
      clearTimeout(timer);
      resolve({ x, y, w, h });
    });
  });
}

export function useTour(name: string, steps: TourStep[], enabled = true, scope?: string) {
  const win = useWindowDimensions();
  const nodes = useRef(new Map<string, Node>());
  const live = useRef({ steps, win });
  live.current = { steps, win };
  const [shown, setShown] = useState<{ index: number; rect: Rect } | null>(null);

  const finish = useCallback(async () => {
    setShown(null);
    await tourMark(name, scope);
  }, [name, scope]);

  /** Shows the first step at or after `from` whose target is visible; ends the tour if none is left. */
  const go = useCallback(
    async (from: number) => {
      const { steps: list, win: size } = live.current;
      const rects = await Promise.all(list.map((s) => measure(nodes.current.get(s.target))));
      const i = nextUsable(from, list.length, (n) => !!rects[n] && visible(rects[n]!, size));
      if (i < 0) await finish();
      else setShown({ index: i, rect: rects[i]! });
    },
    [finish],
  );

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    tourSeen(name, scope).then((seen) => {
      if (!cancelled && !seen) timer = setTimeout(() => go(0), START_DELAY_MS);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, name, scope, go]);

  const ref = useCallback(
    (id: string) => (node: Node | null) => {
      if (node) nodes.current.set(id, node);
      else nodes.current.delete(id);
    },
    [],
  );

  const step = shown ? steps[shown.index] : undefined;
  const element =
    shown && step ? (
      <Overlay
        step={step}
        n={shown.index + 1}
        total={steps.length}
        last={shown.index === steps.length - 1}
        rect={shown.rect}
        onNext={() => go(shown.index + 1)}
        onSkip={finish}
      />
    ) : null;

  return { ref, element, active: !!shown, restart: () => go(0) };
}

export type Tour = ReturnType<typeof useTour>;

/** Marks a piece of the screen the tour can point at. `collapsable={false}` keeps it measurable on Android. */
export function TourTarget({ tour, id, style, children }: { tour: Tour; id: string; style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <View ref={tour.ref(id)} collapsable={false} style={style}>
      {children}
    </View>
  );
}

function Overlay({
  step,
  n,
  total,
  last,
  rect,
  onNext,
  onSkip,
}: {
  step: TourStep;
  n: number;
  total: number;
  last: boolean;
  rect: Rect;
  onNext: () => void;
  onSkip: () => void;
}) {
  const win = useWindowDimensions();
  const hole = padRect(rect, HOLE_PAD, win);
  const tip = placeTip(hole, win);
  const holeRight = hole.x + hole.w;
  const holeBottom = hole.y + hole.h;
  return (
    <Modal transparent animationType="none" statusBarTranslucent onRequestClose={onSkip}>
      <View style={StyleSheet.absoluteFill}>
        {/* Four dim panels around the hole: flat, no masks. */}
        <View style={[styles.dim, { left: 0, top: 0, width: win.width, height: hole.y }]} />
        <View style={[styles.dim, { left: 0, top: holeBottom, width: win.width, height: Math.max(0, win.height - holeBottom) }]} />
        <View style={[styles.dim, { left: 0, top: hole.y, width: hole.x, height: hole.h }]} />
        <View style={[styles.dim, { left: holeRight, top: hole.y, width: Math.max(0, win.width - holeRight), height: hole.h }]} />
        <View pointerEvents="none" style={[styles.ring, { left: hole.x, top: hole.y, width: hole.w, height: hole.h }]} />

        <View pointerEvents="box-none" style={[styles.tip, { top: tip.top, bottom: tip.bottom }]}>
          <Appear key={n} from={tip.side === "above" ? -10 : 10}>
            <Card tint="white" pad="sm" style={{ gap: space.sm }}>
              <Eyebrow color={colors.primaryStrong}>{t("tour.step", { n: String(n), total: String(total) })}</Eyebrow>
              <Title level="h3">{step.title}</Title>
              <Body>{step.body}</Body>
              <Row style={{ justifyContent: "flex-end", marginTop: space.xs }}>
                {!last && <Button title={t("tour.skip")} variant="ghost" size="sm" onPress={onSkip} />}
                <Button title={last ? t("tour.done") : t("tour.next")} variant="dark" size="sm" haptic="tap" onPress={onNext} />
              </Row>
            </Card>
          </Appear>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dim: { position: "absolute", backgroundColor: DIM },
  ring: { position: "absolute", borderWidth: 3, borderColor: colors.accent, borderRadius: radius.lg },
  tip: { position: "absolute", left: space.lg, right: space.lg },
});
