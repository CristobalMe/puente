import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { t } from "@/i18n/messages";
import { colors, radius } from "@/theme";
import { Body, Button, Card } from "./ui";

/** Square QR scanner. Fires `onScan` once per mount; remount (key) to scan again. */
export function Scanner({ onScan }: { onScan: (data: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions();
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
    onScan(r.data);
  };
  return (
    <View style={styles.frame}>
      <CameraView style={StyleSheet.absoluteFill} barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={handle} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: "100%", aspectRatio: 1, borderRadius: radius.lg, overflow: "hidden", backgroundColor: colors.ink },
});
