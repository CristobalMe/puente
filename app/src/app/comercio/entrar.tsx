import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Animated } from "react-native";
import { useShake } from "@/components/motion";
import { Body, Button, Field, Screen } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { signIn } from "@/lib/merchant";
import { colors } from "@/theme";

const digits = (s: string, max: number) => s.replace(/\D/g, "").slice(0, max);

export default function MerchantLogin() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shake = useShake();

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await signIn(phone, pin);
      feedback.success();
      router.replace("/comercio");
    } catch (e) {
      feedback.error();
      shake.shake();
      setPin("");
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("merchant.enter") }} />
      <Field label={t("merchant.phone")} value={phone} onChangeText={(v) => setPhone(digits(v, 10))} keyboardType="number-pad" autoComplete="tel" />
      <Animated.View style={shake.style}>
        <Field label={t("merchant.pin")} value={pin} onChangeText={(v) => setPin(digits(v, 6))} keyboardType="number-pad" secureTextEntry />
      </Animated.View>
      <Button title={t("merchant.enter")} size="lg" haptic="press" onPress={go} loading={busy} disabled={phone.length !== 10 || pin.length < 4} />
      {error && <Body color={colors.dangerStrong}>{error}</Body>}
    </Screen>
  );
}
