import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { ApiError } from "@/lib/api";
import { createCharge, loadSession, me, signOut, type Merchant } from "@/lib/merchant";
import { mxn } from "@/lib/qr.ts";
import { colors, space } from "@/theme";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"];

export default function MerchantHome() {
  const router = useRouter();
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [loading, setLoading] = useState(true);
  const [cents, setCents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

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
    setCents((c) => (k === "⌫" ? Math.floor(c / 10) : Math.min(c * (k === "00" ? 100 : 10) + (k === "00" ? 0 : Number(k)), 10_000_000)));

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
        <Card tint="emerald" pad="lg">
          <Title level="h2" color={colors.ink}>
            {t("merchant.welcome")}
          </Title>
          <Body color={colors.ink}>{t("merchant.welcome_hint")}</Body>
        </Card>
        <Button title={t("merchant.signup")} size="lg" onPress={() => router.push("/comercio/registro")} />
        <Button title={t("merchant.login")} variant="secondary" size="lg" onPress={() => router.push("/comercio/entrar")} />
        {error && <Body color={colors.dangerStrong}>{error}</Body>}
      </Screen>
    );
  }

  const blocked = !merchant.can_charge;
  return (
    <Screen>
      <Stack.Screen options={{ title: merchant.name }} />
      {blocked && (
        <Card tint={merchant.bank_status === "ERROR" ? "red" : "amber"}>
          <Eyebrow>{t("merchant.account")} · CLABE ···{merchant.clabe_last4 ?? "----"}</Eyebrow>
          <Body>
            {merchant.bank_status === "ERROR"
              ? `${t("merchant.bank_error")} ${merchant.bank_error ?? ""}`
              : merchant.bank_status === "NONE"
                ? t("merchant.bank_none")
                : t("merchant.bank_pending")}
          </Body>
          <Button title={t("merchant.refresh")} variant="secondary" size="sm" onPress={refresh} />
        </Card>
      )}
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
      <Button title={t("merchant.charge")} variant="success" size="lg" disabled={cents === 0 || blocked} loading={busy} onPress={charge} />
      {error && <Body color={colors.dangerStrong}>{error}</Body>}
      <Row style={{ justifyContent: "center" }}>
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
    </Screen>
  );
}
