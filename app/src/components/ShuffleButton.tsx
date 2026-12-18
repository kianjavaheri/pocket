import { Shuffle } from 'lucide-react-native';
import { Platform, View } from 'react-native';

import { usePlayer } from '@/stores/player';
import { colors } from '@/theme';
import { IconButton } from './primitives';
import { Tooltip } from './Tooltip';

const web = Platform.OS === 'web';

/**
 * Shuffle is a switch, not an action: turning it on plays nothing, it only makes Next pick a
 * random song. Lit up (with a dot underneath) while it's on.
 */
export function ShuffleButton({ size = web ? 30 : 44, iconSize = web ? 15 : 20, offColor = colors.textDim }: { size?: number; iconSize?: number; offColor?: string }) {
  const on = usePlayer((s) => s.shuffle);
  const label = on ? 'Shuffle on' : 'Shuffle off';
  return (
    <Tooltip text={on ? 'Shuffle: on — plays songs in random order' : 'Shuffle: off'}>
      <IconButton label={label} size={size} hideTitle onPress={() => usePlayer.getState().toggleShuffle()}>
        <Shuffle size={iconSize} color={on ? colors.on : offColor} strokeWidth={on ? 2.2 : 1.9} />
        {on ? (
          <View
            pointerEvents="none"
            style={{ position: 'absolute', bottom: Math.max(1, (size - iconSize) / 2 - 7), width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on }}
          />
        ) : null}
      </IconButton>
    </Tooltip>
  );
}
