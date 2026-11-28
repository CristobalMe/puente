import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { Scanner } from "@/components/scanner";
import { Badge, Body, Button, Card, Eyebrow, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { getCharge, redeem, type Charge } from "@/lib/merchant";
import { mxn, parseQr } from "@/lib/qr.ts";
import { colors, space } from "@/theme";

/**
 * Merchant is always online here. One QR on screen:
 *  - customer with data scans it -> CoDi -> webhook -> this screen sees "paid" (polling)
 *  - customer without data shows their signed payment -> we scan it -> backend validates & debits
 */
export default function ChargeScreen() {
  const router = useRouter();
  const { id, qr, amount } = useLocalSearchParams<{ id: string; qr: string; amount: string }>();
  const [status, setStatus] = useState<Charge["status"]>("pending");
  const [paidVia, setPaidVia] = useState<Charge["paid_via"]>(null);
  const [scanning, setScanning] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (status !== "pending") return;
    const timer = setInterval(async () => {
      try {
        const c = await getCharge(id);
        setStatus(c.status);
        setPaidVia(c.paid_via);
      } catch {
        /* keep polling */
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [id, status]);

  async function onPayment(data: string) {
    setScanning(false);
    setError(null);
    const q = parseQr(data);
    if (q.kind !== "jws" || q.typ !== "puente.pay") {
      setError(t("errors.payment_malformed"));
      return;
    }
    try {
      const out = await redeem(id, q.token);
      setReceipt(out.receipt);
      setStatus("paid");
      setPaidVia("wallet");
    } catch (e) {
      setError(errorText(e));
    }
  }

  const paid = status === "paid";
  return (
    <Screen>
      <Stack.Screen options={{ title: t("merchant.title") }} />
      <Card tint={paid ? "emerald" : status === "pending" ? "blue" : "red"} pad="lg">
        <Eyebrow color={colors.ink}>{paid ? t("merchant.paid") : status === "pending" ? t("merchant.waiting") : t("merchant.expired")}</Eyebrow>
        <Title level="display">{mxn(Number(amount))}</Title>
        {paid && <Badge label={paidVia === "codi" ? t("merchant.paid_codi") : t("merchant.paid_wallet")} tone="dark" />}
      </Card>

      {status === "pending" && !scanning && (
        <>
          <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg }}>
            <QRCode value={qr} size={300} ecl="M" color={colors.ink} backgroundColor={colors.white} />
          </View>
          <Body muted>{t("merchant.scan_hint")}</Body>
          <Button
            title={t("merchant.scan_payment")}
            variant="dark"
            size="lg"
            onPress={() => {
              setAttempt((n) => n + 1);
              setScanning(true);
            }}
          />
        </>
      )}

      {scanning && (
        <>
          <Scanner key={attempt} onScan={onPayment} />
          <Button title={t("common.cancel")} variant="secondary" onPress={() => setScanning(false)} />
        </>
      )}

      {receipt && (
        <>
          <Eyebrow>{t("merchant.show_receipt")}</Eyebrow>
          <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg }}>
            <QRCode value={receipt} size={280} ecl="M" color={colors.ink} backgroundColor={colors.white} />
          </View>
        </>
      )}

      {status !== "pending" && <Button title={t("merchant.new")} size="lg" onPress={() => router.back()} />}

      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
    </Screen>
  );
}
