import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { Scanner } from "@/components/scanner";
import { Badge, Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { codiQr, getCharge, redeem, type Charge } from "@/lib/merchant";
import { mxn, parseQr } from "@/lib/qr.ts";
import { colors, space } from "@/theme";

/**
 * The merchant is always online here. Two ways to show the charge:
 *  - "QR Puente": works with or without the customer's data (camera -> CoDi push page; Puente app -> balance)
 *  - "QR CoDi":   pey's real CoDi QR, scanned from any bank app
 * Plus scanning the signed payment of a customer with no data.
 */
export default function ChargeScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const qrSize = Math.min(width - space.xl * 2 - space.lg * 2, 360);
  const { id, qr, amount } = useLocalSearchParams<{ id: string; qr: string; amount: string }>();
  const [tab, setTab] = useState<"puente" | "codi">("puente");
  const [codi, setCodi] = useState<string | null>(null);
  const [codiBusy, setCodiBusy] = useState(false);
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

  async function showCodi() {
    setTab("codi");
    if (codi) return;
    setCodiBusy(true);
    setError(null);
    try {
      setCodi((await codiQr(id)).qr_string);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setCodiBusy(false);
    }
  }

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
  const value = tab === "puente" ? qr : codi;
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
          <Row>
            <Button title={t("merchant.tab_puente")} size="sm" variant={tab === "puente" ? "dark" : "secondary"} style={{ flex: 1 }} onPress={() => setTab("puente")} />
            <Button title={t("merchant.tab_codi")} size="sm" variant={tab === "codi" ? "dark" : "secondary"} style={{ flex: 1 }} onPress={showCodi} loading={codiBusy} />
          </Row>
          <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg, minHeight: qrSize + space.lg * 2 }}>
            {value ? <QRCode value={value} size={qrSize} ecl="L" quietZone={8} color={colors.ink} backgroundColor={colors.white} /> : null}
          </View>
          <Body muted>{tab === "puente" ? t("merchant.puente_hint") : t("merchant.codi_hint")}</Body>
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
            <QRCode value={receipt} size={qrSize} ecl="L" quietZone={8} color={colors.ink} backgroundColor={colors.white} />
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
