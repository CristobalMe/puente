import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Brand } from "@/components/brand";
import { NetBadge } from "@/components/net-badge";
import { Body, Button, Card, Eyebrow, Field, Title } from "@/components/ui";
import { t } from "@/i18n/messages";
import { apiUrl, setApiUrl } from "@/lib/api";
import { colors, space } from "@/theme";

export default function Home() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    apiUrl().then(setUrl);
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ padding: space.xl, gap: space.lg, flex: 1 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Brand />
          <NetBadge />
        </View>
        <Title level="display" style={{ marginTop: space.lg }}>
          {t("home.tagline")}
        </Title>

        <Card tint="primary" pad="lg" onPress={() => router.push("/cliente")}>
          <Eyebrow color={colors.white}>01</Eyebrow>
          <Title level="h2" color={colors.white}>
            {t("home.client")}
          </Title>
          <Body color={colors.white}>{t("home.client_hint")}</Body>
        </Card>

        <Card tint="emerald" pad="lg" onPress={() => router.push("/comercio")}>
          <Eyebrow color={colors.ink}>02</Eyebrow>
          <Title level="h2" color={colors.ink}>
            {t("home.merchant")}
          </Title>
          <Body color={colors.ink}>{t("home.merchant_hint")}</Body>
        </Card>

        <View style={{ flex: 1 }} />
        {editing ? (
          <View style={{ gap: space.sm }}>
            <Field label={t("home.server")} value={url} onChangeText={setUrl} autoCapitalize="none" keyboardType="url" />
            <Button
              title={t("common.save")}
              variant="dark"
              size="sm"
              onPress={async () => {
                await setApiUrl(url);
                setEditing(false);
              }}
            />
          </View>
        ) : (
          <Button title={`${t("home.server")}: ${url}`} variant="ghost" size="sm" onPress={() => setEditing(true)} />
        )}
      </View>
    </SafeAreaView>
  );
}
