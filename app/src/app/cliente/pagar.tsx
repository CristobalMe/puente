import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useOnline } from "@/components/net-badge";
import { Appear, Pulse, SuccessMark } from "@/components/motion";
import { Scanner } from "@/components/scanner";
import { TourTarget, useTour } from "@/components/tour";
import { Badge, Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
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
        if ((await chargeStatus(scanned.claims.cid)).status === "paid") {
          feedback.success();
          setStep("done");
        }
      } catch {
        /* keep polling */
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [step, scanned]);

  const chooseTour = useTour(
    "cliente-pagar",
    [
      { target: "codi", title: t("tour.pay.codi.title"), body: t("tour.pay.codi.body") },
      { target: "balance", title: t("tour.pay.balance.title"), body: t("tour.pay.balance.body") },
    ],
    step === "choose" && balance !== null,
  );
  const receiptTour = useTour(
    "cliente-recibo",
    [
      { target: "qr", title: t("tour.pay.qr.title"), body: t("tour.pay.qr.body") },
      { target: "receipt", title: t("tour.pay.receipt.title"), body: t("tour.pay.receipt.body") },
    ],
    step === "show" && !!payment,
  );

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
      feedback.error();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function payWithBalance() {
    setError(null);
    try {
      setPayment(await signPayment(claims, t("pay.confirm_prompt")));
      feedback.press();
      setStep("show");
    } catch (e) {
      feedback.error();
      setError(errorText(e));
    }
  }

  async function onReceipt(data: string) {
    const q = parseQr(data);
    try {
      if (q.kind !== "jws" || q.typ !== "puente.rcpt") throw new Error("errors.payment_malformed");
      const r = await applyReceipt(q.token);
      feedback.success();
      setLeft(r.bal);
      setStep("done");
    } catch (e) {
      feedback.error();
      setError(errorText(e));
      setStep("show");
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: claims.mname }} />

      {step === "done" ? (
        <Appear scale={0.96}>
          <Card tint="green" pad="lg" style={{ alignItems: "center", gap: space.md }}>
            <SuccessMark />
            <Title level="display">{mxn(claims.amt)}</Title>
            <Body>
              {t("receipt.title")} · {claims.mname}
            </Body>
          </Card>
        </Appear>
      ) : (
        <Card tint="blue" pad="lg">
          <Eyebrow color={colors.ink}>{t("pay.eyebrow")}</Eyebrow>
          <Title level="display">{mxn(claims.amt)}</Title>
          <Body>{claims.mname}</Body>
        </Card>
      )}

      {step === "choose" && (
        <>
          {online && (
            <TourTarget tour={chooseTour} id="codi">
              <Button title={t("pay.with_codi")} size="lg" haptic="press" onPress={payWithBank} loading={busy} />
            </TourTarget>
          )}
          <TourTarget tour={chooseTour} id="balance">
          <Card tint="gray">
            <Eyebrow>{t("pay.balance_left")}</Eyebrow>
            <Title level="h2">{balance === null ? "…" : mxn(balance)}</Title>
            <Button
              title={t("pay.with_balance")}
              variant={online ? "secondary" : "primary"}
              size="lg"
              disabled={balance !== null && balance < claims.amt}
              onPress={payWithBalance}
            />
            {balance !== null && balance < claims.amt && <Badge label={t("errors.insufficient_balance")} tone="red" />}
          </Card>
          </TourTarget>
          <Button title={t("tour.replay")} variant="ghost" size="sm" onPress={chooseTour.restart} />
        </>
      )}

      {step === "bank" && (
        <Appear>
          <Card tint="amber">
            <Row>
              <Pulse color={colors.accentStrong} />
              <Body style={{ flex: 1 }}>{t("pay.check_bank")}</Body>
            </Row>
            {sandboxUrl && <Button title={t("pay.open_sandbox")} variant="secondary" onPress={() => openExternal(sandboxUrl)} />}
          </Card>
        </Appear>
      )}

      {step === "show" && payment && (
        <>
          <Eyebrow>{t("pay.show_merchant")}</Eyebrow>
          <TourTarget tour={receiptTour} id="qr">
            <Appear scale={0.98}>
              <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg }}>
                <QRCode value={payment} size={qrSize} ecl="L" quietZone={8} color={colors.ink} backgroundColor={colors.white} />
              </View>
            </Appear>
          </TourTarget>
          <TourTarget tour={receiptTour} id="receipt">
            <Button title={t("pay.scan_receipt")} variant="dark" size="lg" onPress={() => setStep("scan_receipt")} />
          </TourTarget>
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
      {chooseTour.element}
      {receiptTour.element}
    </Screen>
  );
}
