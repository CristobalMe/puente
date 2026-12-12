import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Animated, Pressable, Text, View } from "react-native";
import { Appear, spring } from "@/components/motion";
import { TourTarget, useTour } from "@/components/tour";
import { Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { ApiError } from "@/lib/api";
import { feedback } from "@/lib/feedback";
import { acceptTopup, createCharge, loadSession, me, rejectTopup, signOut, topupInbox, type Merchant, type TopupRequest } from "@/lib/merchant";
import { mxn } from "@/lib/qr.ts";
import { colors, fonts, space } from "@/theme";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"];

export default function MerchantHome() {
  const router = useRouter();
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [loading, setLoading] = useState(true);
  const [cents, setCents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requests, setRequests] = useState<TopupRequest[]>([]);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const bump = useRef(new Animated.Value(1)).current;
  const activating = merchant?.bank_status === "PENDING" || merchant?.bank_status === "PROCESSING";
  const bankTour = useTour("comercio-clabe", [{ target: "bank", title: t("tour.bank.title"), body: t("tour.bank.body") }], activating, merchant?.id);
  const topupTour = useTour(
    "comercio-recarga",
    [{ target: "topup", title: t("tour.topupreq.title"), body: t("tour.topupreq.body") }],
    !!merchant && requests.length > 0,
    merchant?.id,
  );
  const keypadTour = useTour(
    "comercio-teclado",
    [
      { target: "amount", title: t("tour.keypad.amount.title"), body: t("tour.keypad.amount.body") },
      { target: "keys", title: t("tour.keypad.keys.title"), body: t("tour.keypad.keys.body") },
      { target: "charge", title: t("tour.keypad.charge.title"), body: t("tour.keypad.charge.body") },
    ],
    !!merchant?.can_charge,
    merchant?.id,
  );

  const refresh = useCallback(async () => {
    setError(null);
    try {
      if (await loadSession()) setMerchant(await me());
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await signOut();
        setMerchant(null);
      } else setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // Top-up requests: checked every few seconds while this screen is open; a new one chimes.
  const loadInbox = useCallback(async () => {
    try {
      if (!(await loadSession())) return;
      const { requests: list } = await topupInbox();
      const known = seen.current;
      if (known && list.some((r) => !known.has(r.id))) feedback.notify();
      seen.current = new Set(list.map((r) => r.id));
      setRequests(list);
    } catch {
      /* next tick */
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refresh();
      loadInbox();
      const timer = setInterval(loadInbox, 4000);
      return () => clearInterval(timer);
    }, [refresh, loadInbox]),
  );

  async function decide(r: TopupRequest, accept: boolean) {
    setDeciding(r.id);
    setError(null);
    try {
      if (accept) {
        await acceptTopup(r.id);
        feedback.success();
        setNotice(t("merchant.accepted", { p: r.phone ?? "" }));
      } else await rejectTopup(r.id);
      setRequests((list) => list.filter((x) => x.id !== r.id));
    } catch (e) {
      feedback.error();
      setError(errorText(e));
      loadInbox();
    } finally {
      setDeciding(null);
    }
  }

  async function charge() {
    setBusy(true);
    setError(null);
    try {
      const out = await createCharge(cents);
      router.push({ pathname: "/comercio/cobro", params: { id: out.charge.id, qr: out.qr, amount: String(cents) } });
      setCents(0);
    } catch (e) {
      feedback.error();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const press = (k: string) => {
    setCents((c) => (k === "⌫" ? Math.floor(c / 10) : Math.min(c * (k === "00" ? 100 : 10) + (k === "00" ? 0 : Number(k)), 10_000_000)));
    // The amount answers each key with a tiny settle (critically damped, no wobble).
    bump.setValue(k === "⌫" ? 0.97 : 1.03);
    Animated.spring(bump, { toValue: 1, ...spring(0.25, 1) }).start();
  };

  if (loading) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("merchant.title") }} />
        <ActivityIndicator color={colors.primaryStrong} />
      </Screen>
    );
  }

  if (!merchant) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("merchant.title") }} />
        <Appear>
          <Card tint="emerald" pad="lg">
            <Title level="h2" color={colors.ink}>
              {t("merchant.welcome")}
            </Title>
          </Card>
        </Appear>
        <Button title={t("merchant.signup")} size="lg" onPress={() => router.push("/comercio/registro")} />
        <Button title={t("merchant.login")} variant="secondary" size="lg" onPress={() => router.push("/comercio/entrar")} />
        {error && <Body color={colors.dangerStrong}>{error}</Body>}
      </Screen>
    );
  }

  const blocked = !merchant.can_charge;
  return (
    <Screen>
      <Stack.Screen
        options={{
          title: merchant.name,
          headerRight: () => (
            <Pressable accessibilityRole="button" hitSlop={10} onPress={() => router.push("/comercio/historial")}>
              <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: colors.primaryStrong }}>{t("history.title")}</Text>
            </Pressable>
          ),
        }}
      />
      {blocked && (
        <TourTarget tour={bankTour} id="bank">
        <Card tint={merchant.bank_status === "ERROR" ? "red" : "amber"}>
          <Eyebrow>
            {t("merchant.account")} · CLABE ···{merchant.clabe_last4 ?? "----"}
          </Eyebrow>
          <Body>
            {merchant.bank_status === "ERROR"
              ? `${t("merchant.bank_error")} ${merchant.bank_error ?? ""}`
              : merchant.bank_status === "NONE"
                ? t("merchant.bank_none")
                : t("merchant.bank_pending")}
          </Body>
          <Button title={t("merchant.refresh")} variant="secondary" size="sm" onPress={refresh} />
        </Card>
        </TourTarget>
      )}

      {requests.map((r, i) => (
        <TourTarget key={r.id} tour={topupTour} id={i === 0 ? "topup" : `topup-${i}`}>
        <Appear scale={0.97}>
          <Card tint="amber">
            <Eyebrow>
              {t("merchant.topup_request")} · {[r.customer, r.phone].filter(Boolean).join(" ")}
            </Eyebrow>
            <Title level="h2">{mxn(r.amount_cents)}</Title>
            <Row>
              <Button title={t("merchant.reject")} variant="secondary" size="sm" style={{ flex: 1 }} disabled={!!deciding} onPress={() => decide(r, false)} />
              <Button
                title={t("merchant.accept")}
                variant="dark"
                size="sm"
                haptic="press"
                style={{ flex: 1 }}
                loading={deciding === r.id}
                disabled={!!deciding || blocked}
                onPress={() => decide(r, true)}
              />
            </Row>
          </Card>
        </Appear>
        </TourTarget>
      ))}
      {notice && requests.length === 0 && (
        <Appear key={notice}>
          <Card tint="green" pad="sm" onPress={() => setNotice(null)}>
            <Body>{notice}</Body>
          </Card>
        </Appear>
      )}

      <TourTarget tour={keypadTour} id="amount">
      <Card tint="dark" pad="lg">
        <Eyebrow color={colors.white}>{t("merchant.charge")}</Eyebrow>
        <Animated.View style={{ transform: [{ scale: bump }], alignSelf: "flex-start" }}>
          <Title level="display" color={colors.white} style={{ fontVariant: ["tabular-nums"] }}>
            {mxn(cents)}
          </Title>
        </Animated.View>
      </Card>
      </TourTarget>
      <TourTarget tour={keypadTour} id="keys" style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {KEYS.map((k) => (
          <Button key={k} title={k} variant="secondary" size="lg" haptic="tap" style={{ width: "31.5%" }} onPress={() => press(k)} />
        ))}
      </TourTarget>
      <TourTarget tour={keypadTour} id="charge">
        <Button title={t("merchant.charge")} variant="success" size="lg" haptic="press" disabled={cents === 0 || blocked} loading={busy} onPress={charge} />
      </TourTarget>
      {error && <Body color={colors.dangerStrong}>{error}</Body>}
      <Row style={{ justifyContent: "center" }}>
        <Button title={t("tour.replay")} variant="ghost" size="sm" onPress={() => (blocked ? bankTour.restart() : keypadTour.restart())} />
        <Button
          title={t("merchant.sign_out")}
          variant="ghost"
          size="sm"
          onPress={async () => {
            await signOut();
            setMerchant(null);
          }}
        />
      </Row>
      {bankTour.element}
      {keypadTour.element}
      {topupTour.element}
    </Screen>
  );
}
