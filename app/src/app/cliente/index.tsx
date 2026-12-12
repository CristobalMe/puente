import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Appear } from "@/components/motion";
import { NetBadge, useOnline } from "@/components/net-badge";
import { TourTarget, useTour } from "@/components/tour";
import { Body, Button, Card, Eyebrow, Field, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { mxn } from "@/lib/qr.ts";
import { activateWallet, loadWallet, syncBalances, type Balance } from "@/lib/wallet";
import { colors, space } from "@/theme";

const digits = (s: string, max: number) => s.replace(/\D/g, "").slice(0, max);

export default function ClientHome() {
  const router = useRouter();
  const online = useOnline();
  const [ready, setReady] = useState<boolean | null>(null);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [synced, setSynced] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The wallet lives on this phone, so the tours are per device. Welcome before the wallet exists, the rest after.
  const welcomeTour = useTour(
    "cliente-bienvenida",
    [
      { target: "activate", title: t("tour.client.activate.title"), body: t("tour.client.activate.body") },
      { target: "phone", title: t("tour.client.phone.title"), body: t("tour.client.phone.body") },
    ],
    ready === false,
  );
  const homeTour = useTour(
    "cliente-saldo",
    [
      { target: "balances", title: t("tour.client.balances.title"), body: t("tour.client.balances.body") },
      { target: "pay", title: t("tour.client.pay.title"), body: t("tour.client.pay.body") },
      { target: "topup", title: t("tour.client.topup.title"), body: t("tour.client.topup.body") },
    ],
    ready === true,
  );

  const offlineTour = useTour(
    "cliente-sin-internet",
    [
      { target: "pay", title: t("tour.offline.pay.title"), body: t("tour.offline.pay.body") },
      { target: "topup", title: t("tour.offline.topup.title"), body: t("tour.offline.topup.body") },
    ],
    ready === true && !online,
  );

  const refresh = useCallback(async () => {
    const w = await loadWallet();
    setReady(!!w);
    if (!w) return;
    setBalances(w.balances);
    setSynced(false);
    if (online) {
      try {
        setBalances(await syncBalances());
        setSynced(true);
      } catch {
        /* offline or server down: keep cached balances */
      }
    }
  }, [online]);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  async function activate() {
    setBusy(true);
    setError(null);
    try {
      await activateWallet(phone, name.trim() || undefined);
      feedback.success();
      await refresh();
    } catch (e) {
      feedback.error();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("client.title"), headerRight: () => <NetBadge /> }} />

      {ready === false && (
        <TourTarget tour={welcomeTour} id="activate">
        <Card tint="blue" pad="lg">
          <Title level="h2">{t("client.activate")}</Title>
          <TourTarget tour={welcomeTour} id="phone">
            <Field label={t("client.phone")} value={phone} onChangeText={(v) => setPhone(digits(v, 10))} keyboardType="number-pad" autoComplete="tel" />
          </TourTarget>
          <Field label={t("client.name")} value={name} onChangeText={setName} autoCapitalize="words" maxLength={80} />
          <Button title={t("client.activate")} onPress={activate} loading={busy} disabled={!online || phone.length !== 10} />
          {error && <Body color={colors.dangerStrong}>{error}</Body>}
        </Card>
        </TourTarget>
      )}

      {ready && (
        <>
          {!synced && <Eyebrow>{t("client.cached")}</Eyebrow>}
          <TourTarget tour={homeTour} id="balances" style={{ gap: space.lg }}>
          {balances.length === 0 && (
            <Appear>
              <Card tint="amber">
                <Body>{t("client.no_balance")}</Body>
              </Card>
            </Appear>
          )}
          {balances.map((b, i) => (
            <Appear key={b.merchant_id} delay={i * 50}>
              <Card tint="gray">
                <Eyebrow>{b.merchant_name}</Eyebrow>
                <Title level="h1">{mxn(b.balance_cents)}</Title>
              </Card>
            </Appear>
          ))}
          </TourTarget>
          <TourTarget tour={[homeTour, offlineTour]} id="pay">
            <Button title={t("client.pay")} size="lg" haptic="press" onPress={() => router.push("/cliente/escanear")} />
          </TourTarget>
          <Row>
            <TourTarget tour={[homeTour, offlineTour]} id="topup" style={{ flex: 1 }}>
              <Button title={t("client.topup")} variant="secondary" size="lg" disabled={!online} onPress={() => router.push("/cliente/recargar")} />
            </TourTarget>
            <Button title={t("history.title")} variant="secondary" size="lg" style={{ flex: 1 }} onPress={() => router.push("/cliente/historial")} />
          </Row>
        </>
      )}
      {ready !== null && (
        <Row style={{ justifyContent: "center" }}>
          <Button title={t("tour.replay")} variant="ghost" size="sm" onPress={() => (ready ? homeTour.restart() : welcomeTour.restart())} />
        </Row>
      )}
      {welcomeTour.element}
      {homeTour.element}
      {offlineTour.element}
    </Screen>
  );
}
