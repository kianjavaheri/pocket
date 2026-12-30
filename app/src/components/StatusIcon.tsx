// What kind of state a song is in, each with its own little picture: a plain dot is a tag. Not steps on a way to
// "done": most songs stay an idea, and that's fine. (Never a sparkle or a star, anywhere in Pocket.)
import { STATUS_COLORS, type TrackStatus } from '@shared/types';
import { Blocks, Brush, Check, CircleDashed, Lightbulb, SlidersVertical } from 'lucide-react-native';

import { colors } from '@/theme';

const ICONS: Record<TrackStatus, typeof Check> = { idea: Lightbulb, wip: Blocks, mixing: SlidersVertical, refining: Brush, done: Check, none: CircleDashed };

export function StatusIcon({ status, size = 14, color = STATUS_COLORS[status] ?? colors.textFaint, strokeWidth = 2 }: { status: TrackStatus; size?: number; color?: string; strokeWidth?: number }) {
  const Icon = ICONS[status] ?? CircleDashed;
  return <Icon size={size} color={color} strokeWidth={status === 'done' ? strokeWidth + 0.5 : strokeWidth} />;
}
