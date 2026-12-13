import { Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { colors, fonts } from "@/theme";

/** [color, trazo] en orden de pintor, sobre 40×40. Generado por tools/logo/render.py (Blender). */
const MARK: [string, string][] = [
  ["#93C5FD", "M11.87 25.12L11.51 25.50L11.19 25.89L10.89 26.32L10.62 26.77L10.39 27.24L10.19 27.73L10.03 28.24L9.90 28.76L9.81 29.30L9.75 29.85L9.74 30.41L13.06 27.38L13.07 26.82L13.13 26.27L13.22 25.73L13.35 25.20L13.51 24.69L13.71 24.20L13.94 23.73L14.21 23.28L14.51 22.86L14.83 22.46L15.19 22.09Z"],
  ["#FFFFFF", "M4.00 29.37L4.00 16.18L32.68 21.37L32.68 34.57L26.94 33.53L26.93 32.96L26.87 32.39L26.78 31.82L26.65 31.25L26.49 30.68L26.29 30.12L26.06 29.56L25.79 29.02L25.49 28.48L25.17 27.97L24.81 27.47L24.42 26.99L24.01 26.53L23.58 26.09L23.12 25.68L22.64 25.30L22.15 24.94L21.63 24.62L21.11 24.32L20.57 24.06L20.02 23.83L19.46 23.64L18.90 23.49L18.34 23.36L17.78 23.28L17.22 23.24L16.66 23.23L16.11 23.25L15.57 23.32L15.05 23.42L14.53 23.56L14.04 23.74L13.56 23.95L13.10 24.19L12.67 24.47L12.26 24.78L11.87 25.12L11.51 25.50L11.19 25.89L10.89 26.32L10.62 26.77L10.39 27.24L10.19 27.73L10.03 28.24L9.90 28.76L9.81 29.30L9.75 29.85L9.74 30.41Z"],
  ["#DBEAFE", "M4.00 16.18L32.68 21.37L36.00 18.34L7.32 13.15Z"],
  ["#93C5FD", "M32.68 34.57L36.00 31.53L36.00 18.34L32.68 21.37Z"],
  ["#F59E0B", "M4.19 14.71L10.79 15.91L10.79 9.31L4.19 8.12Z"],
  ["#FCD34D", "M4.19 8.12L10.79 9.31L13.72 6.63L7.13 5.43Z"],
  ["#D97706", "M10.79 15.91L13.72 13.23L13.72 6.63L10.79 9.31Z"],
  ["#10B981", "M26.28 18.71L32.87 19.91L32.87 13.31L26.28 12.12Z"],
  ["#6EE7B7", "M26.28 12.12L32.87 13.31L35.81 10.63L29.21 9.43Z"],
  ["#059669", "M32.87 19.91L35.81 17.22L35.81 10.63L32.87 13.31Z"],
];

/** Sobre fondo claro invertido (azulejo blanco), los tonos del puente pasan a azules. */
const ON_WHITE: Record<string, string> = { "#FFFFFF": colors.primaryStrong, "#DBEAFE": colors.primary, "#93C5FD": colors.primaryDeep };

/**
 * Puente mark: a 3D arch bridge carrying two blocks (client, merchant), in flat colors per face.
 * Same as backend/src/routes/html.ts `brandSvg`.
 */
export function Brand({ light = false, size = 40 }: { light?: boolean; size?: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View aria-hidden>
        <Svg width={size} height={size} viewBox="0 0 40 40">
          <Rect width={40} height={40} rx={8} fill={light ? colors.white : colors.primaryStrong} />
          {MARK.map(([fill, d]) => (
            <Path key={d} d={d} fill={(light && ON_WHITE[fill]) || fill} />
          ))}
        </Svg>
      </View>
      <Text style={{ fontFamily: fonts.extrabold, fontSize: 24, letterSpacing: -0.5, color: light ? colors.white : colors.ink }}>Puente</Text>
    </View>
  );
}
