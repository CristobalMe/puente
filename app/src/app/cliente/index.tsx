import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Appear } from "@/components/motion";
import { NetBadge, useOnline } from "@/components/net-badge";
import { Body, Button, Card, Eyebrow, Field, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { mxn } from "@/lib/qr.ts";
import { activateWallet, loadWallet, syncBalances, type Balance } from "@/lib/wallet";
import { colors } from "@/theme";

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
        <Card tint="blue" pad="lg">
          <Title level="h2">{t("client.activate")}</Title>
          <Field label={t("client.phone")} value={phone} onChangeText={(v) => setPhone(digits(v, 10))} keyboardType="number-pad" autoComplete="tel" />
          <Field label={t("client.name")} value={name} onChangeText={setName} autoCapitalize="words" maxLength={80} />
          <Button title={t("client.activate")} onPress={activate} loading={busy} disabled={!online || phone.length !== 10} />
          {error && <Body color={colors.dangerStrong}>{error}</Body>}
        </Card>
      )}

      {ready && (
        <>
          {!synced && <Eyebrow>{t("client.cached")}</Eyebrow>}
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
          <Button title={t("client.pay")} size="lg" haptic="press" onPress={() => router.push("/cliente/escanear")} />
          <Row>
            <Button title={t("client.topup")} variant="secondary" size="lg" style={{ flex: 1 }} disabled={!online} onPress={() => router.push("/cliente/recargar")} />
            <Button title={t("history.title")} variant="secondary" size="lg" style={{ flex: 1 }} onPress={() => router.push("/cliente/historial")} />
          </Row>
        </>
      )}
    </Screen>
  );
}
