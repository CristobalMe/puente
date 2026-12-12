import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Appear, Pulse, Segmented, SuccessMark } from "@/components/motion";
import { TourTarget, useTour } from "@/components/tour";
import { Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { api } from "@/lib/api";
import { feedback } from "@/lib/feedback";
import { openExternal } from "@/lib/open";
import { mxn } from "@/lib/qr.ts";
import { cancelTopup, requestTopup, topupStatus, type Topup } from "@/lib/wallet";
import { colors, space } from "@/theme";

const AMOUNTS = ["5000", "10000", "20000"] as const;
type MerchantOpt = { id: string; slug: string; name: string };

/**
 * Ask a merchant for a top-up -> the merchant accepts in their app -> CoDi push to this phone ->
 * approve in the bank app -> balance at that merchant. The merchant always agrees to what it owes.
 */
export default function TopupScreen() {
  const router = useRouter();
  const [merchants, setMerchants] = useState<MerchantOpt[] | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [amount, setAmount] = useState<(typeof AMOUNTS)[number]>("10000");
  const [topup, setTopup] = useState<Topup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<Topup["status"] | null>(null);
  const formTour = useTour(
    "cliente-recarga",
    [
      { target: "merchants", title: t("tour.topup.merchants.title"), body: t("tour.topup.merchants.body") },
      { target: "amount", title: t("tour.topup.amount.title"), body: t("tour.topup.amount.body") },
      { target: "go", title: t("tour.topup.go.title"), body: t("tour.topup.go.body") },
    ],
    !topup && !!merchants?.length,
  );
  const waitTour = useTour(
    "cliente-recarga-espera",
    [{ target: "status", title: t("tour.topup.wait.title"), body: t("tour.topup.wait.body") }],
    topup?.status === "awaiting_merchant",
  );

  useEffect(() => {
    api<{ merchants: MerchantOpt[] }>("/v1/merchants")
      .then((r) => {
        setMerchants(r.merchants);
        setSlug(r.merchants[0]?.slug ?? null);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  // Follow the request: merchant decides, then the bank.
  useEffect(() => {
    if (!topup || !["awaiting_merchant", "approved"].includes(topup.status)) return;
    const timer = setInterval(async () => {
      try {
        const next = await topupStatus(topup.id);
        if (next.status !== last.current) {
          last.current = next.status;
          if (next.status === "paid") feedback.success();
          else if (next.status === "approved") feedback.notify();
          else if (next.status === "rejected" || next.status === "expired") feedback.error();
        }
        setTopup(next);
      } catch {
        /* keep polling */
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [topup]);

  async function ask() {
    if (!slug) return;
    setBusy(true);
    setError(null);
    try {
      const out = await requestTopup(slug, Number(amount));
      last.current = out.status;
      setTopup(out);
    } catch (e) {
      feedback.error();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!topup) return;
    await cancelTopup(topup.id).catch(() => {});
    setTopup(null);
  }

  const m = topup?.merchant_name ?? "";

  if (topup?.status === "paid") {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("topup.title") }} />
        <Appear scale={0.96}>
          <Card tint="green" pad="lg" style={{ alignItems: "center", gap: space.md }}>
            <SuccessMark />
            <Title level="display">{mxn(topup.amount_cents)}</Title>
            <Body>
              {t("topup.done")} · {m}
            </Body>
          </Card>
        </Appear>
        <Button title={t("common.continue")} size="lg" onPress={() => router.replace("/cliente")} />
      </Screen>
    );
  }

  if (topup) {
    const waiting = topup.status === "awaiting_merchant" || topup.status === "approved";
    return (
      <Screen>
        <Stack.Screen options={{ title: t("topup.title") }} />
        <TourTarget tour={waitTour} id="status">
        <Appear key={topup.status}>
          <Card tint={waiting ? (topup.status === "approved" ? "amber" : "blue") : "red"} pad="lg">
            <Eyebrow color={colors.ink}>{m}</Eyebrow>
            <Title level="display">{mxn(topup.amount_cents)}</Title>
            <Row>
              {waiting && <Pulse color={topup.status === "approved" ? colors.accentStrong : colors.primaryStrong} />}
              <Body style={{ flex: 1 }}>
                {topup.status === "awaiting_merchant"
                  ? t("topup.awaiting", { m })
                  : topup.status === "approved"
                    ? t("topup.approved")
                    : topup.status === "rejected"
                      ? t("topup.rejected", { m })
                      : t("topup.expired")}
              </Body>
            </Row>
          </Card>
        </Appear>
        </TourTarget>
        {topup.status === "approved" && topup.sandbox_url && (
          <Button title={t("pay.open_sandbox")} variant="secondary" onPress={() => openExternal(topup.sandbox_url!)} />
        )}
        {topup.status === "awaiting_merchant" && <Button title={t("topup.cancel")} variant="ghost" onPress={cancel} />}
        {!waiting && <Button title={t("topup.again")} size="lg" onPress={() => setTopup(null)} />}
        {waitTour.element}
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("topup.title") }} />
      {merchants?.length === 0 && (
        <Card tint="amber">
          <Body>{t("topup.none")}</Body>
        </Card>
      )}
      {!!merchants?.length && (
        <>
          <Eyebrow>{t("topup.where")}</Eyebrow>
          <TourTarget tour={formTour} id="merchants" style={{ gap: space.sm }}>
            {merchants.map((x, i) => (
              <Appear key={x.slug} delay={i * 40}>
                <Card
                  tint={x.slug === slug ? "primary" : "gray"}
                  pad="sm"
                  onPress={() => {
                    if (x.slug !== slug) feedback.tap();
                    setSlug(x.slug);
                  }}
                >
                  <Body color={x.slug === slug ? colors.white : colors.foreground}>{x.name}</Body>
                </Card>
              </Appear>
            ))}
          </TourTarget>
          <Eyebrow>{t("topup.amount")}</Eyebrow>
          <TourTarget tour={formTour} id="amount">
            <Segmented options={AMOUNTS.map((a) => ({ value: a, label: mxn(Number(a)) }))} value={amount} onChange={setAmount} />
          </TourTarget>
          <TourTarget tour={formTour} id="go">
            <Button title={t("topup.go")} size="lg" haptic="press" onPress={ask} loading={busy} disabled={!slug} />
          </TourTarget>
          <Button title={t("tour.replay")} variant="ghost" size="sm" onPress={formTour.restart} />
        </>
      )}
      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
      {formTour.element}
    </Screen>
  );
}
