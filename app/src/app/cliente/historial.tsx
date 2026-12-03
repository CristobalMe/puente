import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator } from "react-native";
import { ActivityList } from "@/components/activity-list";
import { NetBadge, useOnline } from "@/components/net-badge";
import { Eyebrow, Screen } from "@/components/ui";
import { t } from "@/i18n/messages";
import { walletActivity, type ActivityItem } from "@/lib/wallet";
import { colors } from "@/theme";

export default function ClientHistory() {
  const online = useOnline();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [cached, setCached] = useState(false);

  const load = useCallback(async () => {
    const out = await walletActivity(online);
    setItems(out.items);
    setCached(out.cached);
  }, [online]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  return (
    <Screen onRefresh={load}>
      <Stack.Screen options={{ title: t("history.title"), headerRight: () => <NetBadge /> }} />
      {cached && <Eyebrow>{t("history.offline")}</Eyebrow>}
      {items === null ? <ActivityIndicator color={colors.primaryStrong} /> : <ActivityList items={items} side="client" />}
    </Screen>
  );
}
