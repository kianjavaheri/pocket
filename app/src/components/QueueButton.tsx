import { Platform, View } from 'react-native';

import { usePlayer } from '@/stores/player';
import { waiting } from '@/stores/queue';
import { colors } from '@/theme';
import { useTabs } from './desktop/tabs';
import { haptic, IconButton } from './primitives';
import { queueKeys, toggleQueue } from './queue';
import { QueueIcon } from './QueueIcon';

const web = Platform.OS === 'web';

/** Opens the queue. Lit while it's open beside the page; on a phone, while songs wait in it. */
export function QueueButton({ size = 40, iconSize = 20, color = colors.text, phone }: { size?: number; iconSize?: number; color?: string; phone?: boolean }) {
  const open = useTabs((s) => s.queueOpen);
  const some = usePlayer((s) => waiting(s) > 0);
  const on = phone ? some : open;
  return (
    <IconButton
      label={!phone && open ? 'Close queue' : 'Queue'}
      hint={phone ? undefined : `${open ? 'Close queue' : 'Queue'} (${queueKeys})`}
      size={size}
      hideTitle={phone && web}
      onPress={() => {
        haptic();
        toggleQueue();
      }}>
      <QueueIcon size={iconSize} color={on ? colors.on : color} />
      {on ? <View pointerEvents="none" style={{ position: 'absolute', bottom: Math.max(0, (size - iconSize) / 2 - 6), width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on }} /> : null}
    </IconButton>
  );
}
