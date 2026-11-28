import * as Linking from "expo-linking";
import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useOnline } from "@/components/net-badge";
import { Scanner } from "@/components/scanner";
import { Badge, Body, Button, Card, Eyebrow, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { mxn, parseQr } from "@/lib/qr.ts";
import { session } from "@/lib/session";
import { applyReceipt, loadWallet, signPayment } from "@/lib/wallet";
import { colors, space } from "@/theme";

type Step = "choose" | "show" | "scan_receipt" | "done";

/**
 * Path A (online): open the CoDi page -> bank app approves straight from the account.
 * Path B (offline): biometrics -> signed payment QR -> merchant validates online -> receipt QR.
 */
export default function Pay() {
  const router = useRouter();
  const online = useOnline();
  const scanned = session.scanned;
  const [step, setStep] = useState<Step>("choose");
  const [payment, setPayment] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadWallet().then((w) => setBalance(w?.balances.find((b) => b.merchant_id === scanned?.claims.mid)?.balance_cents ?? 0));
  }, [scanned?.claims.mid]);

  if (!scanned) {
    router.replace("/cliente");
    return null;
  }
  const { claims } = scanned;

  async function payWithBalance() {
    setError(null);
    try {
      setPayment(await signPayment(claims, t("pay.confirm_prompt")));
      setStep("show");
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function onReceipt(data: string) {
    const q = parseQr(data);
    try {
      if (q.kind !== "jws" || q.typ !== "puente.rcpt") throw new Error("errors.payment_malformed");
      const r = await applyReceipt(q.token);
      setLeft(r.bal);
      setStep("done");
    } catch (e) {
      setError(errorText(e));
      setStep("show");
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: claims.mname }} />

      <Card tint={step === "done" ? "emerald" : "blue"} pad="lg">
        <Eyebrow color={colors.ink}>{step === "done" ? t("receipt.title") : t("pay.eyebrow")}</Eyebrow>
        <Title level="display">{mxn(claims.amt)}</Title>
        <Body>{claims.mname}</Body>
      </Card>

      {step === "choose" && (
        <>
          {online && (
            <View style={{ gap: space.sm }}>
              <Button title={t("pay.with_codi")} size="lg" onPress={() => Linking.openURL(scanned.url)} />
              <Body muted>{t("pay.with_codi_hint")}</Body>
            </View>
          )}
          <Card tint="gray">
            <Eyebrow>{t("pay.balance_left")}</Eyebrow>
            <Title level="h2">{balance === null ? "…" : mxn(balance)}</Title>
            {!online && <Body muted>{t("pay.offline_note")}</Body>}
            <Button
              title={t("pay.with_balance")}
              variant={online ? "secondary" : "primary"}
              size="lg"
              disabled={balance !== null && balance < claims.amt}
              onPress={payWithBalance}
            />
            {balance !== null && balance < claims.amt && <Badge label={t("errors.insufficient_balance")} tone="red" />}
          </Card>
        </>
      )}

      {step === "show" && payment && (
        <>
          <Eyebrow>{t("pay.show_merchant")}</Eyebrow>
          <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg }}>
            <QRCode value={payment} size={300} ecl="M" color={colors.ink} backgroundColor={colors.white} />
          </View>
          <Button title={t("pay.scan_receipt")} variant="dark" size="lg" onPress={() => setStep("scan_receipt")} />
        </>
      )}

      {step === "scan_receipt" && <Scanner onScan={onReceipt} />}

      {step === "done" && (
        <Card tint="gray">
          <Eyebrow>{t("receipt.left")}</Eyebrow>
          <Title level="h1">{left === null ? "" : mxn(left)}</Title>
          <Button title={t("merchant.new")} variant="secondary" onPress={() => router.replace("/cliente")} />
        </Card>
      )}

      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
    </Screen>
  );
}
