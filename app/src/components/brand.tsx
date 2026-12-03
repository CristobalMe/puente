import { Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { colors, fonts } from "@/theme";

/**
 * Puente mark, in the ROSS geometric style: two flat blocks (client, merchant) joined by an arch (the bridge).
 * Same as backend/src/routes/html.ts `brandSvg`.
 */
export function Brand({ light = false, size = 40 }: { light?: boolean; size?: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View aria-hidden>
        <Svg width={size} height={size} viewBox="0 0 40 40">
        <Rect width={40} height={40} rx={8} fill={light ? colors.white : colors.primaryStrong} />
        <Path d="M9 27 Q20 9 31 27" stroke={light ? colors.primaryStrong : colors.white} strokeWidth={3.5} fill="none" strokeLinecap="square" />
        <Rect x={5} y={25} width={8} height={8} rx={1.5} fill={colors.accent} />
        <Rect x={27} y={25} width={8} height={8} rx={1.5} fill={colors.secondary} />
        </Svg>
      </View>
      <Text style={{ fontFamily: fonts.extrabold, fontSize: 24, letterSpacing: -0.5, color: light ? colors.white : colors.ink }}>Puente</Text>
    </View>
  );
}
