import { FolderOpen, Library, Video } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text, Touchable } from '@/components/primitives';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { pickSong } from '../common';
import { pickFiles, pickFromPhotos } from '../pickFiles';

const ic = { size: 19, color: colors.text, strokeWidth: 1.8 };

/** Where a clip can come from. */
export function Picks({ before }: { before?: () => void }) {
  const pick = (job: () => unknown) => () => {
    before?.();
    void job();
  };
  return (
    <View style={{ gap: 8 }}>
      <Pick icon={<Library {...ic} color={colors.accentText} />} label="From your library" main onPress={pick(pickSong)} />
      <Pick icon={<FolderOpen {...ic} />} label="From your files" onPress={pick(pickFiles)} />
      {pickFromPhotos ? <Pick icon={<Video {...ic} />} label="Video from Photos" onPress={pick(pickFromPhotos)} /> : null}
    </View>
  );
}
export const openPicks = () => ui.custom({ title: 'Add a clip', centered: true, width: 340, render: () => <Picks before={ui.dismiss} /> });

export function Pick({ icon, label, main, onPress }: { icon: ReactNode; label: string; main?: boolean; onPress: () => void }) {
  return (
    <Touchable haptics onPress={onPress} style={[styles.pick, main && { backgroundColor: colors.accent }]}>
      {icon}
      <Text style={[styles.text, main && { color: colors.accentText }]}>{label}</Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  pick: { height: 48, borderRadius: 24, flexDirection: 'row', gap: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceHigh },
  text: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
});
