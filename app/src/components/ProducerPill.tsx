// Who produced a song: a gray pill beside it. The names are cut short when it's tight; pointing at it says them all.
import { producersOf, type Track } from '@shared/types';
import { UserRound } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Text } from './primitives';

export function ProducerPill({ track, max, short, onPick }: { track: Track; max: number; /** Just the name. */ short?: boolean; /** Desktop: clicking it. */ onPick?: (name: string) => void }) {
  const [hover, setHover] = useState(false);
  const people = producersOf(track);
  if (!people.length) return null;
  const pick = () => (people.length === 1 ? onPick!(people[0]!) : ui.actions({ title: 'Show only songs by', actions: people.map((p) => ({ label: p, onPress: () => onPick!(p) })) }));
  const events = {
    dataSet: { hint: `Produced by ${people.join(', ')}${onPick ? '. Click to show only theirs' : ''}` },
    onMouseEnter: () => setHover(true),
    onMouseLeave: () => setHover(false),
    ...(onPick
      ? {
          onClick: (e: MouseEvent) => {
            e.stopPropagation(); // not a click on the song
            if (e.detail < 2) pick();
          },
        }
      : null),
  };
  return (
    <View
      {...(events as object)}
      style={{ flexShrink: 0, maxWidth: max, height: 20, paddingHorizontal: 9, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: hover && onPick ? 'rgba(255,255,255,0.17)' : 'rgba(255,255,255,0.08)' }}>
      {short ? null : <UserRound size={11} color={colors.textDim} strokeWidth={2.2} />}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 11, color: '#CBC9C2' }}>
        {people.join(', ')}
      </Text>
    </View>
  );
}
