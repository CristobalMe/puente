import { StyleSheet, Text, View } from "react-native";
import { t } from "@/i18n/messages";
import { mxn } from "@/lib/qr.ts";
import { colors, fonts, space, type } from "@/theme";
import { Appear } from "./motion";
import { Body, Eyebrow } from "./ui";

export type Item = {
  id: string;
  type: "charge" | "topup" | "payment";
  amount_cents: number;
  status: string;
  via: "codi" | "wallet" | null;
  who: string | null;
  at: string;
};

const time = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat("es-MX", { weekday: "short", day: "numeric", month: "short" });

function dayLabel(d: Date) {
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (diff === 0) return t("history.today");
  if (diff === 1) return t("history.yesterday");
  return date.format(d);
}

const statusColor: Record<string, string> = {
  paid: colors.secondaryStrong,
  pending: colors.primaryStrong,
  approved: colors.primaryStrong,
  awaiting_merchant: colors.accentStrong,
  rejected: colors.dangerStrong,
  expired: colors.mutedForeground,
};

/**
 * One list for both sides. `side` decides the sign: for the merchant every paid row is money in;
 * for the customer payments are money out and top-ups are balance in.
 */
export function ActivityList({ items, side }: { items: Item[]; side: "merchant" | "client" }) {
  if (items.length === 0) return <Body muted>{t("history.empty")}</Body>;
  const groups: { label: string; items: Item[] }[] = [];
  for (const it of items) {
    const label = dayLabel(new Date(it.at));
    const g = groups[groups.length - 1];
    if (g?.label === label) g.items.push(it);
    else groups.push({ label, items: [it] });
  }
  let n = 0;
  return (
    <View style={{ gap: space.lg }}>
      {groups.map((g) => (
        <View key={g.label} style={{ gap: space.xs }}>
          <Eyebrow style={{ textTransform: "capitalize" }}>{g.label}</Eyebrow>
          {g.items.map((it) => (
            <Appear key={it.id} delay={Math.min(n++, 10) * 35} from={8}>
              <Row item={it} side={side} />
            </Appear>
          ))}
        </View>
      ))}
    </View>
  );
}

function Row({ item, side }: { item: Item; side: "merchant" | "client" }) {
  const title = item.type === "topup" ? t("history.topup") : item.type === "payment" ? t("history.payment") : t("history.charge");
  const via = item.via === "wallet" ? t("history.via_wallet") : item.via === "codi" ? t("history.via_codi") : null;
  const paid = item.status === "paid";
  const outgoing = side === "client" && item.type === "payment";
  const sub = [item.who, time.format(new Date(item.at)), paid ? via : t(`status.${item.status}`)].filter(Boolean).join(" · ");
  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: statusColor[item.status] ?? colors.mutedForeground }]} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.sub} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      <Text
        style={[
          styles.amount,
          { color: !paid ? colors.mutedForeground : outgoing ? colors.foreground : colors.secondaryStrong },
          !paid && item.status !== "pending" && item.status !== "approved" && item.status !== "awaiting_merchant" && styles.struck,
        ]}
      >
        {paid ? (outgoing ? "−" : "+") : ""}
        {mxn(item.amount_cents)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  dot: { width: 10, height: 10, borderRadius: 5 },
  title: { ...type.body, fontFamily: fonts.semibold, color: colors.foreground },
  sub: { ...type.small, color: colors.mutedForeground },
  amount: { fontFamily: fonts.bold, fontSize: 18, letterSpacing: -0.3, fontVariant: ["tabular-nums"] },
  struck: { textDecorationLine: "line-through" },
});
