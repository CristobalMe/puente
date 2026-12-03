import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useOnline } from "@/components/net-badge";
import { Scanner } from "@/components/scanner";
import { Badge, Body, Button, Card, Eyebrow, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { openExternal } from "@/lib/open";
import { mxn, parseQr } from "@/lib/qr.ts";
import { session } from "@/lib/session";
import { applyReceipt, chargeStatus, loadWallet, pushForCharge, signPayment } from "@/lib/wallet";
import { colors, space } from "@/theme";

type Step = "choose" | "bank" | "show" | "scan_receipt" | "done";

/**
 * Online:  CoDi push to this phone -> approve in the bank app -> paid (straight from the account).
 * Offline: biometrics -> signed payment QR -> merchant validates online -> receipt QR.
 */
export default function Pay() {
  const router = useRouter();
  const online = useOnline();
  const { width } = useWindowDimensions();
  const qrSize = Math.min(width - space.xl * 2 - space.lg * 2, 360);
  const scanned = session.scanned;
  const [step, setStep] = useState<Step>("choose");
  const [payment, setPayment] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const [sandboxUrl, setSandboxUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadWallet().then((w) => setBalance(w?.balances.find((b) => b.merchant_id === scanned?.claims.mid)?.balance_cents ?? 0));
  }, [scanned?.claims.mid]);

  // While waiting for the bank app, watch the charge until it's paid.
  useEffect(() => {
    if (step !== "bank" || !scanned) return;
    const timer = setInterval(async () => {
      try {
        if ((await chargeStatus(scanned.claims.cid)).status === "paid") setStep("done");
      } catch {
        /* keep polling */
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [step, scanned]);

  if (!scanned) {
    router.replace("/cliente");
    return null;
  }
  const { claims } = scanned;

  async function payWithBank() {
    setBusy(true);
    setError(null);
    try {
      const out = await pushForCharge(claims.cid);
      setSandboxUrl(out.sandbox_url);
      setStep("bank");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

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
              <Button title={t("pay.with_codi")} size="lg" onPress={payWithBank} loading={busy} />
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

      {step === "bank" && (
        <Card tint="amber">
          <Eyebrow>{t("pay.check_bank")}</Eyebrow>
          <Body>{t("pay.check_bank_hint")}</Body>
          {sandboxUrl && <Button title={t("pay.open_sandbox")} variant="secondary" onPress={() => openExternal(sandboxUrl)} />}
        </Card>
      )}

      {step === "show" && payment && (
        <>
          <Eyebrow>{t("pay.show_merchant")}</Eyebrow>
          <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg }}>
            <QRCode value={payment} size={qrSize} ecl="L" quietZone={8} color={colors.ink} backgroundColor={colors.white} />
          </View>
          <Button title={t("pay.scan_receipt")} variant="dark" size="lg" onPress={() => setStep("scan_receipt")} />
        </>
      )}

      {step === "scan_receipt" && <Scanner onScan={onReceipt} />}

      {step === "done" && (
        <Card tint="gray">
          {left !== null && (
            <>
              <Eyebrow>{t("receipt.left")}</Eyebrow>
              <Title level="h1">{mxn(left)}</Title>
            </>
          )}
          <Button title={t("common.continue")} variant="secondary" onPress={() => router.replace("/cliente")} />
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
