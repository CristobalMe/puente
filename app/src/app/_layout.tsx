import {
  Outfit_400Regular,
  Outfit_600SemiBold,
  Outfit_700Bold,
  Outfit_800ExtraBold,
  useFonts,
} from "@expo-google-fonts/outfit";
import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { View } from "react-native";
import { BackButton } from "@/components/ui";
import { preloadFeedback } from "@/lib/feedback";
import { colors, fonts } from "@/theme";

export default function RootLayout() {
  const [loaded] = useFonts({ Outfit_400Regular, Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold });
  const router = useRouter();
  useEffect(preloadFeedback, []);
  if (!loaded) return <View style={{ flex: 1, backgroundColor: colors.background }} />;

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          // Flat headers: solid white, no hairline shadow, Outfit 800 title (headers use system fonts unless set).
          headerTransparent: false,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.ink,
          headerTitleStyle: { fontFamily: fonts.extrabold, fontSize: 18 },
          headerBackButtonDisplayMode: "minimal",
          headerBackTitle: "Regresar",
          // Native default back button renders a ~30x30 tap target; this swaps in one sized to the 44x44 minimum.
          // headerLeft props carry no onPress (only canGoBack, tintColor, label, href), so going back is on us.
          headerLeft: (props) => <BackButton onPress={() => router.back()} canGoBack={props.canGoBack} />,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}
