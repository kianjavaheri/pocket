// A link the owner wrote down, as a small button: the site's icon and what it's called there.
import { Link2 } from 'lucide-react-native';
import { useEffect } from 'react';
import { Linking, Platform, StyleSheet } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { openOutside } from '@/lib/desktop';
import { hostOf, lookUpTitle, type Site, siteOf, useLinkTitles } from '@/lib/links';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const FALLBACK: Record<Site, string> = { youtube: 'YouTube video', spotify: 'Spotify', soundcloud: 'SoundCloud' };

const open = (link: string) => void (web ? openOutside(link) : Linking.openURL(link)).catch(() => ui.toast('Couldn’t open that link.'));

export function LinkButton({ link }: { link: string }) {
  const site = siteOf(link);
  const title = useLinkTitles((s) => s[link]);
  useEffect(() => void lookUpTitle(link), [link]);
  const label = title ?? (site ? FALLBACK[site] : hostOf(link));
  return (
    <Touchable onPress={() => open(link)} hint={link} accessibilityRole="link" accessibilityLabel={`Open ${label}`} hitSlop={web ? 0 : 6} style={styles.button}>
      {site ? <SiteIcon site={site} /> : <Link2 size={web ? 12 : 15} color={colors.textDim} strokeWidth={2} />}
      <Text numberOfLines={1} style={styles.text}>
        {label}
      </Text>
    </Touchable>
  );
}

function SiteIcon({ site }: { site: Site }) {
  const h = web ? 12 : 15;
  if (site === 'youtube')
    return (
      <Svg width={(h * 24) / 17} height={h} viewBox="0 0 24 17">
        <Rect width={24} height={17} rx={4.6} fill="#FF0033" />
        <Path d="M9.7 4.9v7.2l6.2-3.6z" fill="#fff" />
      </Svg>
    );
  if (site === 'spotify')
    return (
      <Svg width={h + 1} height={h + 1} viewBox="0 0 24 24">
        <Rect width={24} height={24} rx={12} fill="#1ED760" />
        <Path d="M5.6 8.6c4.6-1.3 9.4-.9 13 1.2M6.3 12.3c3.8-1.1 7.9-.6 11 1.2M7 15.8c3.1-.8 6.2-.5 8.8 1" stroke="#000" strokeWidth={1.9} strokeLinecap="round" fill="none" />
      </Svg>
    );
  return (
    <Svg width={h * 1.6} height={h} viewBox="0 0 24 15">
      <Path d="M1.5 9v3.5M4.5 7v6.5M7.5 5.5v8M10.5 3v10.5" stroke="#FF5500" strokeWidth={1.7} strokeLinecap="round" />
      <Path d="M12.6 2.2A6 6 0 0 1 19.4 7a3.6 3.6 0 1 1 .8 7.1h-7.6z" fill="#FF5500" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  button: {
    maxWidth: '100%',
    height: web ? 24 : 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: web ? 7 : 8,
    paddingHorizontal: web ? 9 : 12,
    borderRadius: web ? 12 : 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  text: { flexShrink: 1, fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: colors.text },
});
