import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

/**
 * Pocket mark — "Playhead": an open ring with the playhead riding its edge, on a cool white
 * squircle. Mirrors the app icon (assets/icon/pocket-icon.svg).
 */
export function Logo({ size = 64 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <Defs>
        <LinearGradient id="pocket-bg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#ECEFF1" />
          <Stop offset="1" stopColor="#E4E8EA" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="1024" height="1024" rx="230" fill="url(#pocket-bg)" />
      <Path d="M719.1 477.4 A224 224 0 1 1 507.8 300.1" fill="none" stroke="#0D0E10" strokeWidth="68" strokeLinecap="round" />
      <Circle cx="644" cy="352.4" r="62" fill="#0D0E10" />
    </Svg>
  );
}
