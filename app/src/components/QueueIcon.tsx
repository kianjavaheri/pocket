// The queue's own marks: the next song on top of the ones after it, and the same with a plus.
import Svg, { Path, Rect } from 'react-native-svg';

interface Look {
  size: number;
  color: string;
  strokeWidth?: number;
}

export const QueueIcon = ({ size, color, strokeWidth = 1.8 }: Look) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
    <Rect x={3} y={3.5} width={18} height={7} rx={2.6} />
    <Path d="M3 15.5h18M3 20.5h18" />
  </Svg>
);

export const QueueAddIcon = ({ size, color, strokeWidth = 1.8 }: Look) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
    <Path d="M6.5 2.5v7M3 6h7M14 6h7M3 14h18M3 20h18" />
  </Svg>
);
