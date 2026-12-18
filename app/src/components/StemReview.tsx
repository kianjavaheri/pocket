// "Might be stems": uploads that might be stems of an existing song, waiting for a yes or no.
import type { Track } from '@shared/types';
import { router } from 'expo-router';
import { Layers } from 'lucide-react-native';
import { Platform, StyleSheet, View } from 'react-native';

import { trackById, useStemSuggestions } from '@/stores/library';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { Text, Touchable } from './primitives';
import { confirmSuggestion, dismissSuggestion } from './stems';

const web = Platform.OS === 'web';

/** A quiet row above the library list while anything is waiting. */
export function StemReviewBanner() {
  const waiting = useStemSuggestions();
  if (!waiting.length) return null;
  return (
    <Touchable onPress={() => router.push('/review')} style={styles.banner} accessibilityLabel="Review possible stems">
      <Layers size={web ? 14 : 17} color={colors.textDim} strokeWidth={1.8} />
      <Text style={{ flex: 1, fontSize: web ? 12.5 : 14, color: colors.text }}>
        {waiting.length === 1 ? '1 upload might be a stem' : `${waiting.length} uploads might be stems`}
      </Text>
      <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14, color: colors.textDim }}>Review</Text>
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
        These start with a song’s name. File them under it as stems, or keep them as their own songs.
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
  const song = track.suggestedParentId ? trackById(track.suggestedParentId) : undefined;
  if (!song) return null;
  return (
    <View style={styles.row}>
      <Cover title={track.title} url={track.coverUrl} size={web ? 32 : 42} radius={6} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: web ? 13 : 15, color: colors.text }}>
          {track.title}
        </Text>
        <Text numberOfLines={1} variant="caption" style={{ fontSize: web ? 11.5 : 13 }}>
          Stem of {song.title}?
        </Text>
      </View>
      <Touchable onPress={() => void dismissSuggestion(track)} style={[styles.btn, { backgroundColor: colors.surface }]} accessibilityLabel={`Keep ${track.title} as its own song`}>
        <Text style={[styles.btnText, { color: colors.text }]}>Own song</Text>
      </Touchable>
      <Touchable onPress={() => confirmSuggestion(track)} style={[styles.btn, { backgroundColor: colors.accent }]} accessibilityLabel={`File ${track.title} under ${song.title}`}>
        <Text style={[styles.btnText, { color: colors.accentText }]}>Stem</Text>
      </Touchable>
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 6 : 8 },
  btn: { height: web ? 26 : 32, paddingHorizontal: web ? 10 : 12, borderRadius: web ? 13 : 16, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: fonts.semibold, fontSize: web ? 12 : 13.5 },
});
