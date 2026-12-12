import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, useWindowDimensions, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { Appear, Pulse, Segmented, SuccessMark } from "@/components/motion";
import { Scanner } from "@/components/scanner";
import { TourTarget, useTour } from "@/components/tour";
import { Badge, Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { codiQr, getCharge, merchantId, redeem, type Charge } from "@/lib/merchant";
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
  // undefined = still reading the id; null = no id stored (falls back to a per-device flag).
  const [mid, setMid] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    merchantId().then(setMid, () => setMid(null));
  }, []);
  const tour = useTour(
    "comercio-cobro",
    [
      { target: "qr", title: t("tour.charge.qr.title"), body: t("tour.charge.qr.body") },
      { target: "tabs", title: t("tour.charge.tabs.title"), body: t("tour.charge.tabs.body") },
      { target: "scan", title: t("tour.charge.scan.title"), body: t("tour.charge.scan.body") },
    ],
    status === "pending" && mid !== undefined,
    mid ?? undefined,
  );

  useEffect(() => {
    if (status !== "pending") return;
    const timer = setInterval(async () => {
      try {
        const c = await getCharge(id);
        if (c.status === "paid") feedback.success();
        else if (c.status !== "pending") feedback.error();
        setStatus(c.status);
        setPaidVia(c.paid_via);
      } catch {
        /* keep polling */
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [id, status]);

  async function showCodi() {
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
      feedback.error();
      setError(t("errors.payment_malformed"));
      return;
    }
    try {
      const out = await redeem(id, q.token);
      feedback.success();
      setReceipt(out.receipt);
      setStatus("paid");
      setPaidVia("wallet");
    } catch (e) {
      feedback.error();
      setError(errorText(e));
    }
  }

  const paid = status === "paid";
  const paidTour = useTour(
    "comercio-cobro-pagado",
    [{ target: "paid", title: t("tour.paid.title"), body: t("tour.paid.body") }],
    paid && mid !== undefined,
    mid ?? undefined,
  );
  const value = tab === "puente" ? qr : codi;
  return (
    <Screen>
      <Stack.Screen options={{ title: t("merchant.title") }} />
      {paid ? (
        <TourTarget tour={paidTour} id="paid">
          <Appear scale={0.96}>
            <Card tint="green" pad="lg" style={{ alignItems: "center", gap: space.md }}>
              <SuccessMark />
              <Title level="display">{mxn(Number(amount))}</Title>
              <Badge label={`${t("merchant.paid")} · ${paidVia === "codi" ? t("merchant.paid_codi") : t("merchant.paid_wallet")}`} tone="dark" />
            </Card>
          </Appear>
        </TourTarget>
      ) : (
        <Card tint={status === "pending" ? "blue" : "red"} pad="lg">
          <Row>
            {status === "pending" && <Pulse />}
            <Eyebrow color={colors.ink}>{status === "pending" ? t("merchant.waiting") : t("merchant.expired")}</Eyebrow>
          </Row>
          <Title level="display">{mxn(Number(amount))}</Title>
        </Card>
      )}

      {status === "pending" && !scanning && (
        <>
          <TourTarget tour={tour} id="tabs">
            <Segmented
              options={[
                { value: "puente", label: t("merchant.tab_puente") },
                { value: "codi", label: t("merchant.tab_codi") },
              ]}
              value={tab}
              onChange={(v) => {
                setTab(v);
                if (v === "codi") showCodi();
              }}
            />
          </TourTarget>
          <TourTarget tour={tour} id="qr" style={{ alignItems: "center", justifyContent: "center", backgroundColor: colors.white, padding: space.lg, minHeight: qrSize + space.lg * 2 }}>
            {value ? (
              <Appear key={tab} scale={0.98} from={0}>
                <QRCode value={value} size={qrSize} ecl="L" quietZone={8} color={colors.ink} backgroundColor={colors.white} />
              </Appear>
            ) : codiBusy ? (
              <ActivityIndicator color={colors.primaryStrong} />
            ) : null}
          </TourTarget>
          <TourTarget tour={tour} id="scan">
            <Button
              title={t("merchant.scan_payment")}
              variant="dark"
              size="lg"
              onPress={() => {
                setAttempt((n) => n + 1);
                setScanning(true);
              }}
            />
          </TourTarget>
          <Button title={t("tour.replay")} variant="ghost" size="sm" onPress={tour.restart} />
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
          <Appear delay={200}>
            <View style={{ alignItems: "center", backgroundColor: colors.white, padding: space.lg }}>
              <QRCode value={receipt} size={qrSize} ecl="L" quietZone={8} color={colors.ink} backgroundColor={colors.white} />
            </View>
          </Appear>
        </>
      )}

      {status !== "pending" && <Button title={t("merchant.new")} size="lg" onPress={() => router.back()} />}

      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
      {tour.element}
      {paidTour.element}
    </Screen>
  );
}
