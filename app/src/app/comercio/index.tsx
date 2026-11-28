import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { Body, Button, Card, Eyebrow, Field, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { createCharge, loadMerchantKey, me, signInMerchant, signOutMerchant, type Merchant } from "@/lib/merchant";
import { mxn } from "@/lib/qr.ts";
import { colors, space } from "@/theme";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"];

export default function MerchantHome() {
  const router = useRouter();
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [cents, setCents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadMerchantKey().then((k) => {
      if (k) me().then(setMerchant).catch(() => {});
    });
  }, []);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      setMerchant(await signInMerchant(apiKey));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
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
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const press = (k: string) =>
    setCents((c) => (k === "⌫" ? Math.floor(c / 10) : Math.min(c * (k === "00" ? 100 : 10) + (k === "00" ? 0 : Number(k)), 1_000_000)));

  if (!merchant) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("merchant.title") }} />
        <Field label={t("merchant.api_key")} value={apiKey} onChangeText={setApiKey} autoCapitalize="none" autoCorrect={false} />
        <Body muted>{t("merchant.demo_hint")}</Body>
        <Button title={t("merchant.sign_in")} onPress={signIn} loading={busy} disabled={!apiKey} />
        {error && <Body color={colors.dangerStrong}>{error}</Body>}
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: merchant.name }} />
      <Card tint="dark" pad="lg">
        <Eyebrow color={colors.white}>{t("merchant.charge")}</Eyebrow>
        <Title level="display" color={colors.white}>
          {mxn(cents)}
        </Title>
      </Card>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {KEYS.map((k) => (
          <Button key={k} title={k} variant="secondary" size="lg" style={{ width: "31.5%" }} onPress={() => press(k)} />
        ))}
      </View>
      <Button title={t("merchant.charge")} variant="success" size="lg" disabled={cents === 0} loading={busy} onPress={charge} />
      {error && <Body color={colors.dangerStrong}>{error}</Body>}
      <Row style={{ justifyContent: "center" }}>
        <Button
          title={t("merchant.sign_out")}
          variant="ghost"
          size="sm"
          onPress={async () => {
            await signOutMerchant();
            setMerchant(null);
          }}
        />
      </Row>
    </Screen>
  );
}
