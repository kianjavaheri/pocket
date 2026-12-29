// Listening's own mark, drawn like the queue's (QueueIcon.tsx).
import Svg, { Path, Rect } from 'react-native-svg';

interface Look {
  size: number;
  color: string;
  strokeWidth?: number;
}

export const ListenIcon = ({ size, color, strokeWidth = 1.8 }: Look) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round">
    <Path d="M4 15v-2.5a8 8 0 0 1 16 0V15" />
    <Rect x={3} y={13.5} width={4.8} height={7} rx={2.2} fill={color} />
    <Rect x={16.2} y={13.5} width={4.8} height={7} rx={2.2} fill={color} />
  </Svg>
);
