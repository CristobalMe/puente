import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Body, Button, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { api } from "@/lib/api";
import { openExternal } from "@/lib/open";
import { mxn } from "@/lib/qr.ts";
import { createTopup, syncBalances } from "@/lib/wallet";
import { colors } from "@/theme";

const AMOUNTS = [5000, 10000, 20000];

/** Top-up = CoDi push to the customer's phone, paid to that merchant; the balance is usable only there. */
export default function Topup() {
  const router = useRouter();
  const [merchants, setMerchants] = useState<{ id: string; slug: string; name: string }[] | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [amount, setAmount] = useState(AMOUNTS[1]!);
  const [waiting, setWaiting] = useState(false);
  const [done, setDone] = useState(false);
  const [sandboxUrl, setSandboxUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const before = useRef(0);

  useEffect(() => {
    api<{ merchants: { id: string; slug: string; name: string }[] }>("/v1/merchants")
      .then((r) => {
        setMerchants(r.merchants);
        setSlug(r.merchants[0]?.slug ?? null);
      })
      .catch((e) => setError(errorText(e)));
  }, []);

  // Poll the balance at that merchant until the top-up lands.
  useEffect(() => {
    if (!waiting) return;
    const m = merchants?.find((x) => x.slug === slug);
    const timer = setInterval(async () => {
      try {
        const bal = (await syncBalances()).find((b) => b.merchant_id === m?.id)?.balance_cents ?? 0;
        if (bal > before.current) {
          setWaiting(false);
          setDone(true);
        }
      } catch {
        /* keep polling */
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [waiting, merchants, slug]);

  async function go() {
    if (!slug) return;
    setBusy(true);
    setError(null);
    try {
      const m = merchants?.find((x) => x.slug === slug);
      before.current = (await syncBalances()).find((b) => b.merchant_id === m?.id)?.balance_cents ?? 0;
      const out = await createTopup(slug, amount);
      setSandboxUrl(out.sandbox_url);
      setWaiting(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t("topup.title") }} />
        <Card tint="emerald" pad="lg">
          <Eyebrow color={colors.ink}>{t("topup.done")}</Eyebrow>
          <Title level="display">{mxn(amount)}</Title>
        </Card>
        <Button title={t("common.continue")} size="lg" onPress={() => router.replace("/cliente")} />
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
          {merchants.map((m) => (
            <Card key={m.slug} tint={m.slug === slug ? "primary" : "gray"} pad="sm" onPress={() => !waiting && setSlug(m.slug)}>
              <Body color={m.slug === slug ? colors.white : colors.foreground}>{m.name}</Body>
            </Card>
          ))}
          <Eyebrow>{t("topup.amount")}</Eyebrow>
          <Row>
            {AMOUNTS.map((a) => (
              <Button key={a} title={mxn(a)} size="sm" variant={a === amount ? "dark" : "secondary"} onPress={() => !waiting && setAmount(a)} style={{ flex: 1 }} />
            ))}
          </Row>
          <Body muted>{t("topup.hint")}</Body>
          {!waiting && <Button title={t("topup.go")} size="lg" onPress={go} loading={busy} disabled={!slug} />}
        </>
      )}
      {waiting && (
        <Card tint="amber">
          <Eyebrow>{t("pay.check_bank")}</Eyebrow>
          <Body>{t("topup.waiting")}</Body>
          {sandboxUrl && <Button title={t("pay.open_sandbox")} variant="secondary" onPress={() => openExternal(sandboxUrl)} />}
        </Card>
      )}
      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
    </Screen>
  );
}
