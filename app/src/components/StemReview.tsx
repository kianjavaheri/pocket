// "Unsorted": uploads that might belong to an existing song (a stem or another version), waiting for an answer.
import type { Track } from '@shared/types';
import { router } from 'expo-router';
import { Layers } from 'lucide-react-native';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { trackById, useStemSuggestions } from '@/stores/library';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { Button, Text, Touchable } from './primitives';
import { confirmSuggestion, dismissSuggestion, versionOfSuggestion } from './stems';

const web = Platform.OS === 'web';

/** A quiet row above the library list while anything is waiting. */
export function StemReviewBanner() {
  const waiting = useStemSuggestions();
  if (!waiting.length) return null;
  return (
    <Touchable onPress={() => router.push('/review')} style={styles.banner} accessibilityLabel="Sort uploads">
      <Layers size={web ? 14 : 17} color={colors.textDim} strokeWidth={1.8} />
      <Text style={{ flex: 1, fontSize: web ? 12.5 : 14, color: colors.text }}>
        {waiting.length === 1 ? '1 upload to sort' : `${waiting.length} uploads to sort`}
      </Text>
      <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14, color: colors.textDim }}>Sort</Text>
    </Touchable>
  );
}

export function StemReviewList() {
  const waiting = useStemSuggestions();
  if (!waiting.length) {
    return (
      <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
        <Text variant="heading">All sorted</Text>
        <Text variant="caption">Nothing is waiting to be filed.</Text>
      </View>
    );
  }
  return (
    <View>
      <Text variant="caption" style={{ lineHeight: 19, marginBottom: 14 }}>
        These start with a song’s name. File each one under that song as a stem or another version, or keep it as its own song.
      </Text>
      {waiting.map((t) => (
        <SuggestionRow key={t.id} track={t} />
      ))}
      {waiting.length > 1 ? (
        <Touchable onPress={() => waiting.forEach(confirmSuggestion)} style={{ alignSelf: 'flex-start', paddingVertical: 12 }}>
          <Text style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.textDim }}>File all {waiting.length} as stems</Text>
        </Touchable>
      ) : null}
    </View>
  );
}

function SuggestionRow({ track }: { track: Track }) {
  const roomy = useWindowDimensions().width >= 600 && web;
  const song = track.suggestedParentId ? trackById(track.suggestedParentId) : undefined;
  if (!song) return null;
  const buttons = (
    <View style={styles.buttons}>
      <Choice label="Own song" onPress={() => void dismissSuggestion(track)} a11y={`Keep ${track.title} as its own song`} />
      <Choice label="Version" onPress={() => versionOfSuggestion(track)} a11y={`Add ${track.title} as a version of ${song.title}`} />
      <Choice label="Stem" primary onPress={() => confirmSuggestion(track)} a11y={`File ${track.title} as a stem of ${song.title}`} />
    </View>
  );
  return (
    <View style={styles.row}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: roomy ? 1 : undefined }}>
        <Cover title={track.title} url={track.coverUrl} size={web ? 32 : 42} radius={6} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: web ? 13 : 15, color: colors.text }}>
            {track.title}
          </Text>
          <Text numberOfLines={1} variant="caption" style={{ fontSize: web ? 11.5 : 13 }}>
            Part of {song.title}?
          </Text>
        </View>
        {roomy ? buttons : null}
      </View>
      {/* Three buttons don't fit beside the title on a phone or in a small window. */}
      {roomy ? null : <View style={{ paddingLeft: web ? 42 : 52, marginTop: 8 }}>{buttons}</View>}
    </View>
  );
}

function Choice({ label, primary, onPress, a11y }: { label: string; primary?: boolean; onPress: () => void; a11y: string }) {
  return (
    <View accessibilityLabel={a11y}>
      <Button title={label} size="sm" variant={primary ? 'primary' : 'secondary'} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    height: web ? 36 : 44,
    borderRadius: 10,
    backgroundColor: colors.surface,
    marginBottom: 8,
    marginTop: 2,
  },
  row: { paddingVertical: web ? 6 : 10 },
  buttons: { flexDirection: 'row', gap: web ? 6 : 8 },
});
