import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { NetBadge, useOnline } from "@/components/net-badge";
import { Badge, Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { mxn } from "@/lib/qr.ts";
import { activateWallet, loadWallet, syncBalances, type Balance } from "@/lib/wallet";
import { colors } from "@/theme";

export default function ClientHome() {
  const router = useRouter();
  const online = useOnline();
  const [ready, setReady] = useState<boolean | null>(null);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [synced, setSynced] = useState(false);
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
      await activateWallet();
      await refresh();
    } catch (e) {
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
          <Body muted>{t("client.activate_hint")}</Body>
          <Button title={t("client.activate")} onPress={activate} loading={busy} disabled={!online} />
          {error && <Body color={colors.dangerStrong}>{error}</Body>}
        </Card>
      )}

      {ready && (
        <>
          <Row style={{ justifyContent: "space-between" }}>
            <Eyebrow>{synced ? t("client.synced") : t("client.cached")}</Eyebrow>
          </Row>
          {balances.length === 0 && (
            <Card tint="amber">
              <Body>{t("client.no_balance")}</Body>
            </Card>
          )}
          {balances.map((b) => (
            <Card key={b.merchant_id} tint="gray">
              <Eyebrow>{b.merchant_name}</Eyebrow>
              <Title level="h1">{mxn(b.balance_cents)}</Title>
              <Badge label={b.merchant_slug} tone="gray" />
            </Card>
          ))}
          <Button title={t("client.pay")} size="lg" onPress={() => router.push("/cliente/escanear")} />
          <Button title={t("client.topup")} variant="secondary" size="lg" disabled={!online} onPress={() => router.push("/cliente/recargar")} />
        </>
      )}
    </Screen>
  );
}
