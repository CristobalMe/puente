import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { ActivityList } from "@/components/activity-list";
import { Appear } from "@/components/motion";
import { Body, Card, Eyebrow, Row, Screen, Title } from "@/components/ui";
import { errorText, t } from "@/i18n/messages";
import { activity, type ActivityItem } from "@/lib/merchant";
import { mxn } from "@/lib/qr.ts";
import { colors, space } from "@/theme";

export default function MerchantHistory() {
  const [data, setData] = useState<{ today: { sales_cents: number; count: number; topups_cents: number }; items: ActivityItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await activity());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      const timer = setInterval(load, 8000);
      return () => clearInterval(timer);
    }, [load]),
  );

  return (
    <Screen onRefresh={load}>
      <Stack.Screen options={{ title: t("history.title") }} />
      {!data && !error && <ActivityIndicator color={colors.primaryStrong} />}
      {data && (
        <>
          <Appear>
            <Card tint="dark" pad="lg">
              <Eyebrow color={colors.white}>
                {t("history.today")} · {t("history.sales")} ({data.today.count})
              </Eyebrow>
              <Title level="display" color={colors.white}>
                {mxn(data.today.sales_cents)}
              </Title>
              {data.today.topups_cents > 0 && (
                <Row>
                  <Body color="#D1D5DB">{t("history.topups")}</Body>
                  <View style={{ flex: 1 }} />
                  <Body color={colors.white}>{mxn(data.today.topups_cents)}</Body>
                </Row>
              )}
            </Card>
          </Appear>
          <View style={{ marginTop: space.sm }}>
            <ActivityList items={data.items} side="merchant" />
          </View>
        </>
      )}
      {error && (
        <Card tint="red">
          <Body>{error}</Body>
        </Card>
      )}
    </Screen>
  );
}
