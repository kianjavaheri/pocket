// Favorite songs: the star, and the collection they're in. That one is always there and isn't stored as a collection.
import type { Collection, Track } from '@shared/types';
import { Star } from 'lucide-react-native';
import { Platform, View } from 'react-native';

import { useLibrary } from '@/stores/library';
import { type SheetAction, ui } from '@/stores/ui';
import { colors } from '@/theme';
import { patchAll, tracksOf } from './patchAll';
import { IconButton } from './primitives';

const web = Platform.OS === 'web';

/** As in `/collections/favorites`. */
export const FAVORITES = 'favorites';
const NAME = 'Favorites';

const none: Collection = { id: FAVORITES, name: NAME, description: '', trackIds: [], coverUrl: null, createdAt: 0, updatedAt: 0 };
let last = { tracks: [] as Track[], made: none };
/** As a collection, the one that was starred last first. The same object for as long as the same songs are in it. */
export function favoritesOf(tracks: Track[]): Collection {
  if (last.tracks === tracks) return last.made;
  const trackIds = tracks
    .filter((t) => t.favoriteAt)
    .sort((a, b) => b.favoriteAt! - a.favoriteAt!)
    .map((t) => t.id);
  last = { tracks, made: trackIds.join() === last.made.trackIds.join() ? last.made : { ...none, trackIds } };
  return last.made;
}
export const useFavorites = () => useLibrary((s) => favoritesOf(s.tracks));

/** Stems can't be one: they're under their song. */
const songsOf = (ids: string[]) => tracksOf(ids).filter((t) => !t.parentId);
export const canFavorite = (t: Track) => !t.parentId && !t.onlyOn;

export function setFavorite(ids: string[], on: boolean) {
  const now = Date.now();
  // Several at once stay in the order they're in.
  return patchAll(
    songsOf(ids).map((t) => t.id),
    (t) => {
      if (!!t.favoriteAt === on) return null;
      const favoriteAt = on ? now - ids.indexOf(t.id) : null;
      return { optimistic: { ...t, favoriteAt }, body: { favoriteAt } };
    },
  );
}

/** In a song's menu, or that of several. */
export function favoriteAction(ids: string[]): SheetAction[] {
  const songs = songsOf(ids);
  if (!songs.length) return [];
  const all = songs.every((t) => t.favoriteAt);
  return [
    {
      label: all ? 'Remove from favorites' : 'Add to favorites',
      icon: <Star size={20} color={all ? colors.on : colors.text} fill={all ? colors.on : 'none'} strokeWidth={1.6} />,
      onPress: () => {
        void setFavorite(ids, !all);
        if (songs.length > 1) ui.toast(all ? `Removed ${songs.length} songs from Favorites` : `Added ${songs.length} songs to Favorites`);
      },
    },
  ];
}

/** Open, or filled when the song is one. `quiet`: there without being asked for (a row that's pointed at). */
export function FavoriteButton({ track, size = 40, iconSize = 22, color = colors.text, quiet }: { track: Track; size?: number; iconSize?: number; color?: string; quiet?: boolean }) {
  if (!canFavorite(track)) return null;
  const on = !!track.favoriteAt;
  const label = on ? 'Remove from favorites' : 'Add to favorites';
  return (
    <IconButton label={label} hint={quiet && !on ? 'Favorite' : label} size={size} onPress={() => void setFavorite([track.id], !on)}>
      <Star size={iconSize} color={on ? colors.on : color} fill={on ? colors.on : 'none'} strokeWidth={1.7} />
    </IconButton>
  );
}

/** Only says so. */
export const FavoriteMark = ({ track, size = 12 }: { track: Track; size?: number }) =>
  track.favoriteAt && canFavorite(track) ? <Star size={size} color={colors.on} fill={colors.on} strokeWidth={1.7} style={{ flexShrink: 0 }} {...(web ? null : { accessibilityLabel: 'Favorite' })} /> : null;

/** In place of the covers other collections have. */
export function FavoritesCover({ size, radius = Math.round(size * 0.16) }: { size: number; radius?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radius, alignItems: 'center', justifyContent: 'center', backgroundColor: '#3A2D14' }}>
      <Star size={Math.round(size * 0.5)} color={colors.on} fill={colors.on} strokeWidth={1.6} />
    </View>
  );
}
