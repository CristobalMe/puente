import { useNetworkState } from "expo-network";
import { View } from "react-native";
import { t } from "@/i18n/messages";
import { Badge } from "./ui";

export function useOnline() {
  const net = useNetworkState();
  return net.isInternetReachable ?? net.isConnected ?? false;
}

export function NetBadge() {
  const online = useOnline();
  return (
    <View style={{ alignSelf: "center" }}>
      <Badge label={online ? t("net.online") : t("net.offline")} tone={online ? "green" : "amber"} />
    </View>
  );
}
