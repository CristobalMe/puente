import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { colors, radius, space } from "@/theme";
import { Body, Button, Card, Row } from "./ui";

const ZOOMS = [0, 0.15, 0.3];

/**
 * QR scanner (iOS / Android). Fires `onScan` once per mount; remount (key) to scan again.
 * Focus: continuous autofocus; tapping the preview forces a refocus (iOS locks focus with "on",
 * so we pulse on -> off). Zoom steps help when the phone is too close for the lens to focus.
 */
export function Scanner({ onScan }: { onScan: (data: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const [focus, setFocus] = useState<"on" | "off">("off");
  const [zoom, setZoom] = useState(0);
  const [torch, setTorch] = useState(false);
  const fired = useRef(false);

  if (!permission) return <View style={styles.frame} />;
  if (!permission.granted) {
    return (
      <Card tint="amber">
        <Body>{t("scan.permission")}</Body>
        <Button title={t("scan.allow")} variant="accent" onPress={requestPermission} />
      </Card>
    );
  }
  const handle = (r: BarcodeScanningResult) => {
    if (fired.current) return;
    fired.current = true;
    feedback.scan();
    onScan(r.data);
  };
  const refocus = () => {
    setFocus("on");
    setTimeout(() => setFocus("off"), 300);
  };

  return (
    <View style={{ gap: space.sm }}>
      <Pressable onPress={refocus} style={styles.frame} accessibilityLabel={t("scan.title")}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          autofocus={focus}
          zoom={ZOOMS[zoom]}
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={handle}
        />
        <View pointerEvents="none" style={styles.reticle} />
      </Pressable>
      <Row>
        <Button
          title={`${t("scan.zoom")} ${["1×", "1.5×", "2×"][zoom]}`}
          variant="secondary"
          size="sm"
          style={{ flex: 1 }}
          onPress={() => setZoom((z) => (z + 1) % ZOOMS.length)}
        />
        <Button title={t("scan.light")} variant={torch ? "accent" : "secondary"} size="sm" style={{ flex: 1 }} onPress={() => setTorch((v) => !v)} />
      </Row>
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
