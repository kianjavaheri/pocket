// What the live bar and the listening screen both have besides play and skip.
import { Pin, Volume, Volume1, Volume2, VolumeX } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { usePlayer } from '@/stores/player';
import { colors } from '@/theme';
import { useElsewhere } from '../Devices';
import { IconButton } from '../primitives';
import { Tooltip } from '../Tooltip';
import { Slider } from './Slider';

/** A switch, with ShuffleButton's dot while it's on. */
export function ModeButton({ label, tooltip, active, size = 30, onPress, children }: { label: string; tooltip: string; active: boolean; size?: number; onPress: () => void; children: ReactNode }) {
  return (
    <Tooltip text={tooltip}>
      <IconButton label={label} size={size} hideTitle onPress={onPress}>
        {children}
        {active ? <View pointerEvents="none" style={[styles.dot, { bottom: Math.max(1, size / 2 - 14) }]} /> : null}
      </IconButton>
    </Tooltip>
  );
}

export function StayButton({ size, iconSize = 14 }: { size?: number; iconSize?: number }) {
  const on = usePlayer((s) => s.stayOnTrack);
  return (
    <ModeButton
      label={on ? 'Stay on current song' : 'Play next in list'}
      tooltip={on ? 'Stay on current song: on — stops after this one' : 'Stay on current song: off — the next one plays'}
      active={on}
      size={size}
      onPress={usePlayer.getState().toggleStayOnTrack}>
      <Pin size={iconSize} color={on ? colors.on : colors.textDim} strokeWidth={on ? 2.1 : 1.8} />
    </ModeButton>
  );
}

/** `width`: of the slider; 0 is only the button. Nothing while another device plays: that has its own. */
export function VolumeControl({ width }: { width: number }) {
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const p = usePlayer.getState();
  if (useElsewhere()) return null;
  const Icon = muted || volume === 0 ? VolumeX : volume < 0.34 ? Volume : volume < 0.67 ? Volume1 : Volume2;
  return (
    <>
      <IconButton label={muted ? 'Unmute' : 'Mute'} onPress={p.toggleMute} size={28}>
        <Icon size={16} color={colors.textDim} strokeWidth={1.8} />
      </IconButton>
      {width ? (
        <View style={{ width }}>
          <Slider label="Volume" value={muted ? 0 : volume} onChange={p.setVolume} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  dot: { position: 'absolute', width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on },
});
