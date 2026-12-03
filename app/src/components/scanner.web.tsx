/**
 * QR scanner for the web build (phones opening the ngrok link).
 * expo-camera's web camera asks the browser for its default stream (often 640×480, no focus hint),
 * which blurs dense QR codes. Here we ask for the rear camera at up to 1080p with continuous focus,
 * offer zoom/torch when the camera supports them, and decode with the browser's BarcodeDetector
 * (or the zxing-based polyfill on Safari).
 */
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { colors, radius, space } from "@/theme";
import { Body, Button, Card, Row } from "./ui";

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type Caps = MediaTrackCapabilities & { zoom?: { min: number; max: number }; torch?: boolean; focusMode?: string[] };

async function getDetector(): Promise<Detector> {
  const Native = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (Native) return new Native({ formats: ["qr_code"] });
  const { BarcodeDetector } = await import("barcode-detector");
  return new BarcodeDetector({ formats: ["qr_code"] }) as unknown as Detector;
}

export function Scanner({ onScan }: { onScan: (data: string) => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const fired = useRef(false);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan; // callers pass inline callbacks; don't restart the camera on every render
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [caps, setCaps] = useState<Caps | null>(null);
  const [zoomStep, setZoomStep] = useState(0);
  const [torch, setTorch] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
        if (stopped) return;
        const tr = stream.getVideoTracks()[0]!;
        track.current = tr;
        const c = (tr.getCapabilities?.() ?? {}) as Caps;
        setCaps(c);
        if (c.focusMode?.includes("continuous")) {
          await tr.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        }
        const v = video.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        const detector = await getDetector();
        const loop = async () => {
          if (stopped || fired.current) return;
          if (v.readyState >= 2) {
            try {
              const codes = await detector.detect(v);
              const hit = codes.find((x) => x.rawValue);
              if (hit && !fired.current) {
                fired.current = true;
                feedback.scan();
                onScanRef.current(hit.rawValue);
                return;
              }
            } catch {
              /* frame not ready */
            }
          }
          timer = setTimeout(loop, 150);
        };
        loop();
      } catch {
        setError(t("scan.error"));
      }
    })();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((x) => x.stop());
      track.current = null;
    };
  }, [attempt]);

  const apply = (c: MediaTrackConstraintSet) => track.current?.applyConstraints({ advanced: [c] }).catch(() => {});

  const refocus = () => {
    if (!caps?.focusMode) return;
    if (caps.focusMode.includes("single-shot")) {
      apply({ focusMode: "single-shot" } as MediaTrackConstraintSet)?.then(() =>
        setTimeout(() => apply({ focusMode: "continuous" } as MediaTrackConstraintSet), 800),
      );
    }
  };

  const zoomLevels = caps?.zoom ? [caps.zoom.min, Math.min(caps.zoom.max, caps.zoom.min * 1.5 || 1.5), Math.min(caps.zoom.max, 2)] : null;
  const cycleZoom = () => {
    if (!zoomLevels) return;
    const next = (zoomStep + 1) % zoomLevels.length;
    setZoomStep(next);
    apply({ zoom: zoomLevels[next] } as MediaTrackConstraintSet);
  };

  if (error) {
    return (
      <Card tint="amber">
        <Body>{error}</Body>
        <Body muted>{t("scan.permission")}</Body>
        <Button
          title={t("common.retry")}
          variant="accent"
          onPress={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      </Card>
    );
  }

  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.frame}>
        <video
          ref={video}
          playsInline
          muted
          autoPlay
          onClick={refocus}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
        <View pointerEvents="none" style={styles.reticle} />
      </View>
      {(zoomLevels || caps?.torch) && (
        <Row>
          {zoomLevels && (
            <Button title={`${t("scan.zoom")} ${["1×", "1.5×", "2×"][zoomStep]}`} variant="secondary" size="sm" style={{ flex: 1 }} onPress={cycleZoom} />
          )}
          {caps?.torch && (
            <Button
              title={t("scan.light")}
              variant={torch ? "accent" : "secondary"}
              size="sm"
              style={{ flex: 1 }}
              onPress={() => {
                setTorch((v) => !v);
                apply({ torch: !torch } as MediaTrackConstraintSet);
              }}
            />
          )}
        </Row>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: "100%", aspectRatio: 1, borderRadius: radius.lg, overflow: "hidden", backgroundColor: colors.ink },
  reticle: {
    position: "absolute",
    top: "15%",
    left: "15%",
    width: "70%",
    height: "70%",
    borderWidth: 4,
    borderColor: colors.accent,
    borderRadius: radius.lg,
  },
});
