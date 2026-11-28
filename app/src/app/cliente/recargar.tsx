import * as Linking from "expo-linking";
import { Stack, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Body, Button, Card, Eyebrow, Row, Screen } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { api } from "@/lib/api";
import { mxn } from "@/lib/qr.ts";
import { createTopup } from "@/lib/wallet";
import { colors } from "@/theme";

const AMOUNTS = [5000, 10000, 20000];

/** Top-up = a CoDi charge to the merchant; its webhook credits balance usable only there (closed loop). */
export default function Topup() {
  const router = useRouter();
  const [merchants, setMerchants] = useState<{ slug: string; name: string }[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [amount, setAmount] = useState(AMOUNTS[1]!);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ merchants: { slug: string; name: string }[] }>("/v1/merchants")
      .then((r) => {
        setMerchants(r.merchants);
        setSlug(r.merchants[0]?.slug ?? null);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  async function go() {
    if (!slug) return;
    setBusy(true);
    setError(null);
    try {
      const { pay_url } = await createTopup(slug, amount);
      await Linking.openURL(pay_url); // bank app (sandbox: local fake bank page)
      setOpened(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("topup.title") }} />
      <Eyebrow>{t("topup.where")}</Eyebrow>
      {merchants.map((m) => (
        <Card key={m.slug} tint={m.slug === slug ? "primary" : "gray"} pad="sm" onPress={() => setSlug(m.slug)}>
          <Body color={m.slug === slug ? colors.white : colors.foreground}>{m.name}</Body>
        </Card>
      ))}
      <Eyebrow>{t("topup.amount")}</Eyebrow>
      <Row>
        {AMOUNTS.map((a) => (
          <Button key={a} title={mxn(a)} size="sm" variant={a === amount ? "dark" : "secondary"} onPress={() => setAmount(a)} style={{ flex: 1 }} />
        ))}
      </Row>
      <Body muted>{t("topup.hint")}</Body>
      <Button title={t("topup.go")} size="lg" onPress={go} loading={busy} disabled={!slug} />
      {opened && <Button title={t("topup.back")} variant="success" size="lg" onPress={() => router.replace("/cliente")} />}
      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
    </Screen>
  );
}
