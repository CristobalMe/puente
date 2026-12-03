import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Body, Button, Field, Screen } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { signIn } from "@/lib/merchant";
import { colors } from "@/theme";

const digits = (s: string, max: number) => s.replace(/\D/g, "").slice(0, max);

export default function MerchantLogin() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await signIn(phone, pin);
      router.replace("/comercio");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("merchant.enter") }} />
      <Field label={t("merchant.phone")} value={phone} onChangeText={(v) => setPhone(digits(v, 10))} keyboardType="number-pad" autoComplete="tel" />
      <Field label={t("merchant.pin")} value={pin} onChangeText={(v) => setPin(digits(v, 6))} keyboardType="number-pad" secureTextEntry />
      <Button title={t("merchant.enter")} size="lg" onPress={go} loading={busy} disabled={phone.length !== 10 || pin.length < 4} />
      {error && <Body color={colors.dangerStrong}>{error}</Body>}
    </Screen>
  );
}
