import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Animated } from "react-native";
import { Segmented, useShake } from "@/components/motion";
import { TourTarget, useTour } from "@/components/tour";
import { Body, Button, Eyebrow, Field, Screen } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { signUp } from "@/lib/merchant";
import { colors } from "@/theme";

const digits = (s: string, max: number) => s.replace(/\D/g, "").slice(0, max);

/** CLABE check digit (weights 3,7,1 · sum mod 10), same rule the backend enforces. */
function clabeOk(c: string) {
  if (!/^\d{18}$/.test(c)) return false;
  const w = [3, 7, 1];
  const sum = [...c.slice(0, 17)].reduce((a, d, i) => a + ((Number(d) * w[i % 3]!) % 10), 0);
  return (10 - (sum % 10)) % 10 === Number(c[17]);
}

/** Two steps on one screen: access (business, phone, PIN) and payout account (CLABE registered in CoDi). */
export default function MerchantSignup() {
  const router = useRouter();
  const [business, setBusiness] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [owner, setOwner] = useState("");
  const [clabe, setClabe] = useState("");
  const [entity, setEntity] = useState<"PERSON" | "BUSINESS">("PERSON");
  const [rfc, setRfc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shake = useShake();
  const tour = useTour("comercio-registro", [
    { target: "pin", title: t("tour.signup.pin.title"), body: t("tour.signup.pin.body") },
    { target: "clabe", title: t("tour.signup.clabe.title"), body: t("tour.signup.clabe.body") },
  ]);

  const clabeBad = clabe.length === 18 && !clabeOk(clabe);
  const ready = business.trim().length >= 2 && phone.length === 10 && pin.length >= 4 && owner.trim().length >= 3 && clabeOk(clabe);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await signUp({ business_name: business.trim(), phone, pin, owner_name: owner.trim(), clabe, entity, tax_id: rfc.trim() || undefined });
      feedback.success();
      router.replace("/comercio");
    } catch (e) {
      feedback.error();
      shake.shake();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("merchant.signup") }} />
      <Eyebrow>01 · {t("merchant.step_account")}</Eyebrow>
      <Field label={t("merchant.business")} value={business} onChangeText={setBusiness} autoCapitalize="words" maxLength={80} />
      <Field label={t("merchant.phone")} value={phone} onChangeText={(v) => setPhone(digits(v, 10))} keyboardType="number-pad" autoComplete="tel" />
      <TourTarget tour={tour} id="pin">
        <Field label={t("merchant.pin")} value={pin} onChangeText={(v) => setPin(digits(v, 6))} keyboardType="number-pad" secureTextEntry />
      </TourTarget>

      <Eyebrow style={{ marginTop: 8 }}>02 · {t("merchant.step_bank")}</Eyebrow>
      <Field label={t("merchant.owner")} value={owner} onChangeText={setOwner} autoCapitalize="words" maxLength={120} />
      <TourTarget tour={tour} id="clabe">
        <Field label={t("merchant.clabe")} value={clabe} onChangeText={(v) => setClabe(digits(v, 18))} keyboardType="number-pad" />
      </TourTarget>
      {clabeBad && <Body color={colors.dangerStrong}>{t("errors.clabe_invalid")}</Body>}
      <Eyebrow>{t("merchant.entity")}</Eyebrow>
      <Segmented
        options={[
          { value: "PERSON", label: t("merchant.person") },
          { value: "BUSINESS", label: t("merchant.company") },
        ]}
        value={entity}
        onChange={setEntity}
      />
      <Field label={t("merchant.rfc")} value={rfc} onChangeText={(v) => setRfc(v.toUpperCase().slice(0, 13))} autoCapitalize="characters" />

      <Animated.View style={shake.style}>
        <Button title={t("merchant.create")} variant="success" size="lg" haptic="press" onPress={go} loading={busy} disabled={!ready} />
      </Animated.View>
      {error && <Body color={colors.dangerStrong}>{error}</Body>}
      {tour.element}
    </Screen>
  );
}
