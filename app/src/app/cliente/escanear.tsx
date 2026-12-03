import { Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Scanner } from "@/components/scanner";
import { Body, Button, Card, Screen } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { feedback } from "@/lib/feedback";
import { parseQr } from "@/lib/qr.ts";
import { session } from "@/lib/session";
import { verifyChargeRequest } from "@/lib/wallet";

/** Scans the merchant QR and verifies it offline with the pinned issuer key before showing anything. */
export default function ScanCharge() {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function onScan(data: string) {
    const q = parseQr(data);
    if (q.kind !== "charge") {
      feedback.error();
      return setError(t("scan.unknown"));
    }
    try {
      const claims = await verifyChargeRequest(q.request);
      session.scanned = { url: q.url, request: q.request, claims };
      router.replace("/cliente/pagar");
    } catch (e) {
      feedback.error();
      setError(errorText(e));
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t("scan.title") }} />
      <Scanner key={attempt} onScan={onScan} />
      {error && (
        <Card tint="red">
          <Body>{error}</Body>
          <Button
            title={t("common.retry")}
            variant="secondary"
            onPress={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          />
        </Card>
      )}
    </Screen>
  );
}
