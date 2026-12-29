// Who produced a song: a gray pill beside it. The names are cut short when it's tight; pointing at it says them all.
import { producersOf, type Track } from '@shared/types';
import { UserRound } from 'lucide-react-native';
import { useContext, useState } from 'react';
import { View } from 'react-native';

import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { OnColor, SHADE, Text } from './primitives';
import { openProducers } from './producers';

export function ProducerPill({ track, max, short, onPick }: { track: Track; max: number; /** Just the name. */ short?: boolean; /** Desktop: clicking it. */ onPick?: (name: string) => void }) {
  const [hover, setHover] = useState(false);
  const onColor = useContext(OnColor);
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
      style={{ flexShrink: 0, maxWidth: max, height: 20, paddingHorizontal: 9, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: onColor ? SHADE : hover && onPick ? 'rgba(255,255,255,0.17)' : 'rgba(255,255,255,0.08)' }}>
      {short ? null : <UserRound size={11} color={onColor ? colors.text : colors.textDim} strokeWidth={2.2} />}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 11, color: onColor ? colors.text : '#CBC9C2' }}>
        {people.join(', ')}
      </Text>
    </View>
  );
}

/** Where the pill would be, on a song that doesn't say who produced it: a person, and clicking it asks who. */
export function AddProducer({ track, off }: { track: Track; /** Just there, while songs are being picked. */ off?: boolean }) {
  const [hover, setHover] = useState(false);
  const events = off
    ? null
    : {
        role: 'button',
        'aria-label': `Add a producer to ${track.title}`,
        dataSet: { hint: 'Add a producer' },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onClick: (e: MouseEvent) => {
          e.stopPropagation(); // not a click on the song
          if (e.detail < 2) openProducers([track.id]);
        },
      };
  return (
    <View {...(events as object)} style={{ flexShrink: 0, width: 30, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: hover ? 'rgba(255,255,255,0.17)' : 'rgba(255,255,255,0.08)' }}>
      <UserRound size={12} color={hover ? colors.text : colors.textDim} strokeWidth={2.2} />
    </View>
  );
}
