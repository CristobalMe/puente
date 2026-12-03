import * as Linking from "expo-linking";
import { Platform } from "react-native";

/** Opens the bank / CoDi page. Native: hands off to the bank app or browser. Web: new tab, so the app keeps its state. */
export async function openExternal(url: string) {
  if (Platform.OS === "web") {
    globalThis.open?.(url, "_blank", "noopener");
    return;
  }
  await Linking.openURL(url);
}
