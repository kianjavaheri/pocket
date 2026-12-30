// Share options for a track's (or collection's) listening link: copy/share, downloads, comments, password, expiry.
import { type Share, type ShareSettings, versionTag } from '@shared/types';
import * as Clipboard from 'expo-clipboard';
import { Link, Share as ShareIcon } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, Share as RNShare, StyleSheet, Switch, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { api, ApiError } from '@/lib/api';
import { isLocalId } from '@/lib/localLibrary';
import { trackById, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { abOf } from './ABSwitch';
import { PasswordField } from './PasswordField';
import { haptic, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const DAY = 86_400_000;
const EXPIRY: { label: string; ms: number | null }[] = [
  { label: 'Never', ms: null },
  { label: '1 day', ms: DAY },
  { label: '7 days', ms: 7 * DAY },
  { label: '30 days', ms: 30 * DAY },
];

/** `kind: 'pack'` shares a collection. */
export function openShareSheet(trackId: string, title: string, kind: 'track' | 'pack' = 'track') {
  ui.custom({ title: `Share “${title}”`, width: 332, render: () => <ShareSheet trackId={trackId} title={title} kind={kind} /> });
}

function ShareSheet({ trackId, title, kind }: { trackId: string; title: string; kind: 'track' | 'pack' }) {
  /** Songs in it that aren't in the cloud. */
  const missing = useLibrary((s) => (kind === 'pack' ? (s.collections.find((c) => c.id === trackId)?.trackIds.filter(isLocalId).length ?? 0) : 0));
  const [share, setShare] = useState<Share | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<number | null | undefined>(undefined);
  /** The password is being typed: a first one, or another. */
  const [typing, setTyping] = useState(false);
  const [pw, setPw] = useState('');
  // A link to the song, or one to two versions of it side by side.
  const files = useFiles(kind === 'track' ? trackId : null);
  const [compare, setCompare] = useState(false);
  const [picked, setPicked] = useState<[string, string] | null>(null);
  const pair = picked ?? firstPair(trackId, files);
  const [a, b] = (compare && pair) || [];

  useEffect(() => {
    let alive = true;
    api.createShare(trackId, {}, kind, a && b ? [a, b] : undefined).then(
      (s) => {
        if (!alive) return;
        setShare(s);
        setExpiry(undefined);
      },
      (e) => alive && setError(e instanceof ApiError ? e.message : "Couldn't create a link."),
    );
    return () => {
      alive = false;
    };
  }, [trackId, kind, a, b]);

  /** False when it didn't go through, so nothing looks saved that isn't. */
  const update = async (settings: ShareSettings): Promise<boolean> => {
    if (!share) return false;
    try {
      setShare(await api.updateShare(share.token, settings));
      return true;
    } catch (e) {
      ui.toast(e instanceof ApiError ? e.message : 'Could not save.');
      return false;
    }
  };

  const stopTyping = () => {
    setTyping(false);
    setPw('');
  };
  const setPassword = async () => {
    if (!pw.trim()) return stopTyping();
    if (await update({ password: pw.trim() })) {
      stopTyping();
      ui.toast('Password set');
    }
  };

  if (error) return <Text variant="caption" style={{ paddingVertical: 16 }}>{error}</Text>;
  if (!share) return <ActivityIndicator color={colors.textDim} style={{ paddingVertical: 28 }} />;

  const copy = async () => {
    await Clipboard.setStringAsync(share.url);
    ui.toast('Link copied');
  };
  const stop = async () => {
    const ok = await ui.confirm({ title: 'Stop sharing?', message: 'The link stops working for everyone who has it.', confirmLabel: 'Stop sharing', destructive: true });
    if (!ok) return;
    api.revokeShare(share.token).then(
      () => {
        // On the desktop the options are still open behind the question; that link is dead now.
        ui.dismiss();
        ui.toast('Link turned off');
      },
      () => ui.toast('Could not turn off the link.'),
    );
  };

  return (
    // A tap next to the controls puts the keyboard away.
    <Pressable accessible={false} disabled={web} onPress={Keyboard.dismiss} style={{ gap: web ? 10 : 14, paddingTop: 4, paddingHorizontal: web ? 6 : 0, paddingBottom: web ? 6 : 0, cursor: 'auto' }}>
      {pair ? (
        <Segments
          options={['The song', 'A/B test']}
          at={compare ? 1 : 0}
          onPick={(i) => {
            stopTyping();
            setCompare(!!i);
          }}
        />
      ) : null}
      {compare && pair ? (
        <View style={[styles.card, { paddingVertical: web ? 9 : 12, gap: web ? 8 : 12 }]}>
          {(['A', 'B'] as const).map((side, i) => (
            <View key={side} style={{ flexDirection: 'row', gap: 10 }}>
              <Text style={styles.side}>{side}</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel={side} style={styles.files}>
                {files.map((f) => {
                  const on = pair[i] === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      onPress={() => {
                        if (on) return;
                        haptic();
                        const other = pair[1 - i]!;
                        // The one that's in the other: they change places.
                        const rest = other === f.id ? pair[i]! : other;
                        setPicked(i ? [rest, f.id] : [f.id, rest]);
                      }}
                      style={[styles.file, on && { backgroundColor: colors.text }]}>
                      <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: on ? colors.accentText : colors.textDim }}>
                        {f.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
          <Text style={styles.note}>They hear both and switch between them at the same beat.</Text>
        </View>
      ) : null}
      <View style={styles.link}>
        <Text numberOfLines={1} selectable style={{ fontSize: web ? 12.5 : 15, color: colors.textDim }}>
          {share.url.replace(/^https?:\/\//, '')}
        </Text>
      </View>
      <Text style={[styles.note, { paddingHorizontal: 2, marginTop: web ? -4 : -6 }]}>{`Created ${dayOf(share.createdAt)}${share.expiresAt ? ` · ${leftOf(share.expiresAt)}` : ''}`}</Text>
      {missing ? (
        <Text variant="caption">
          {missing === 1 ? 'One song in here is only on a device, not in the cloud. It isn’t part of the link.' : `${missing} songs in here are only on a device, not in the cloud. They aren’t part of the link.`}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <PillButton main label="Copy link" icon={Link} onPress={copy} />
        {web ? null : <PillButton label="Share" icon={ShareIcon} onPress={() => void RNShare.share({ url: share.url, message: Platform.OS === 'ios' ? undefined : share.url, title })} />}
      </View>

      <View style={styles.card}>
        <SwitchLine label="Allow downloads" value={share.allowDownload} onChange={(v) => void update({ allowDownload: v })} />
        <View style={styles.rule} />
        <SwitchLine label="Allow comments" value={share.allowComments} onChange={(v) => void update({ allowComments: v })} />
        <View style={styles.rule} />
        <SwitchLine
          label="Show your comments"
          about={share.showNotes ? 'They see your notes and unfinished to-dos on the song, and what others wrote.' : 'They only see what they write themselves, and your replies.'}
          value={share.showNotes ?? false}
          onChange={(v) => void update({ showNotes: v })}
        />
        {compare && pair ? null : (
          <>
            <View style={styles.rule} />
            <SwitchLine
              label="Show version number"
              about={share.showVersion ? `The page says which version ${kind === 'pack' ? 'each song' : 'it'} is, like v2.` : undefined}
              value={share.showVersion ?? false}
              onChange={(v) => void update({ showVersion: v })}
            />
          </>
        )}
        <View style={styles.rule} />
        <SwitchLine
          label="Password"
          value={share.hasPassword || typing}
          extra={
            share.hasPassword && !typing ? (
              <Touchable hitSlop={10} onPress={() => setTyping(true)} accessibilityLabel="Change password">
                <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: colors.textDim }}>Change</Text>
              </Touchable>
            ) : null
          }
          onChange={(on) => {
            if (on) return setTyping(true);
            stopTyping();
            if (share.hasPassword) void update({ password: null });
          }}
        />
        {typing ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', paddingBottom: web ? 9 : 12 }}>
            <View style={{ flex: 1 }}>
              <PasswordField
                autoFocus
                value={pw}
                onChangeText={setPw}
                // Put away with nothing typed: no password after all.
                onBlur={() => web || pw || stopTyping()}
                placeholder={share.hasPassword ? 'New password' : 'Choose a password'}
                autoComplete="off"
                returnKeyType="done"
                onSubmitEditing={() => void setPassword()}
                style={styles.field}
              />
            </View>
            <PillButton main label="Set" disabled={!pw.trim()} onPress={() => void setPassword()} />
          </View>
        ) : null}
      </View>

      <View style={[styles.card, { paddingTop: web ? 9 : 13, paddingBottom: web ? 10 : 14, gap: web ? 9 : 12 }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text style={styles.label}>Link expires</Text>
          {share.expiresAt ? <Text style={{ fontSize: web ? 12 : 14, color: colors.textDim }}>{endOf(share.expiresAt)}</Text> : null}
        </View>
        <Segments
          options={EXPIRY.map((o) => o.label)}
          // A link from before that runs out some day: the date says when, none of these does.
          at={expiry !== undefined ? EXPIRY.findIndex((o) => o.ms === expiry) : share.expiresAt == null ? 0 : -1}
          onPick={(i) => {
            const before = expiry;
            const { ms } = EXPIRY[i]!;
            setExpiry(ms);
            void update({ expiresInMs: ms }).then((ok) => ok || setExpiry(before));
          }}
        />
      </View>

      <Touchable onPress={() => void stop()} style={styles.stop}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: web ? 12.5 : 15, color: colors.danger }}>Stop sharing</Text>
      </Touchable>
    </Pressable>
  );
}

type File = { id: string; name: string };
/** What can go in A and B: the song's versions, newest first, and its stems. */
function useFiles(songId: string | null): File[] {
  const [files, setFiles] = useState<File[]>([]);
  useEffect(() => {
    if (!songId) return;
    let alive = true;
    const byNumber = (x: { versionNumber: number }, y: { versionNumber: number }) => y.versionNumber - x.versionNumber;
    Promise.all([api.versions(songId), api.stemFiles(songId).catch(() => [])]).then(
      ([versions, stems]) => {
        if (!alive) return;
        const many = new Set(stems.filter((s) => stems.some((o) => o.trackId === s.trackId && o.id !== s.id)).map((s) => s.trackId));
        setFiles([
          ...[...versions].sort(byNumber).map((v) => ({ id: v.id, name: versions.length > 1 ? versionTag(v) : 'Song' })),
          ...[...stems].sort((x, y) => x.trackId.localeCompare(y.trackId) || byNumber(x, y)).map((s) => ({ id: s.id, name: `${trackById(s.trackId)?.title ?? 'Stem'}${many.has(s.trackId) ? ` ${versionTag(s)}` : ''}` })),
        ]);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [songId]);
  return files;
}
/** What's in A and B on the song's page, or else the newest two. */
function firstPair(songId: string, files: File[]): [string, string] | null {
  const there = abOf(songId);
  if (there?.every((id) => files.some((f) => f.id === id))) return there;
  return files.length > 1 ? [files[0]!.id, files[1]!.id] : null;
}

const dayOf = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** "6 days left", as the link's page says it (api/src/share/page.js). */
const leftOf = (ms: number) => {
  const min = Math.ceil((ms - Date.now()) / 60_000);
  const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'} left`;
  return min <= 0 ? 'expired' : min < 60 ? `${min} min left` : min < 48 * 60 ? some(Math.round(min / 60), 'hour') : some(Math.round(min / 1440), 'day');
};
const endOf = (ms: number) => {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};

/** One of a few, side by side; the highlight slides to the one picked. `at` -1: none of them. */
function Segments({ options, at, onPick }: { options: string[]; at: number; onPick: (i: number) => void }) {
  const share = 100 / options.length;
  return (
    <View accessibilityRole="radiogroup" style={styles.segments}>
      <View pointerEvents="none" style={styles.track}>
        <Animated.View
          style={[styles.thumb, { width: `${share}%`, left: `${Math.max(0, at) * share}%`, opacity: at < 0 ? 0 : 1 }, { transitionProperty: ['left', 'opacity'], transitionDuration: 200, transitionTimingFunction: 'ease-out' }]}
        />
      </View>
      {options.map((label, i) => (
        <Pressable
          key={label}
          accessibilityRole="radio"
          accessibilityState={{ checked: i === at }}
          onPress={() => {
            if (i === at) return;
            haptic();
            onPick(i);
          }}
          style={styles.segment}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: i === at ? colors.accentText : colors.textDim }}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function SwitchLine({ label, about, value, extra, onChange }: { label: string; /** What it means, as it's set now. */ about?: string; value: boolean; /** Beside the switch. */ extra?: ReactNode; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.line}>
      <View style={{ flex: 1, paddingVertical: about ? (web ? 7 : 10) : 0, gap: 1 }}>
        <Text style={styles.label}>{label}</Text>
        {about ? <Text style={styles.note}>{about}</Text> : null}
      </View>
      {extra}
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ false: '#3D3D42', true: '#9FD8A4' }}
        thumbColor={web ? colors.text : undefined}
        {...(web ? ({ activeThumbColor: colors.text } as object) : null)}
        style={web ? { transform: [{ scale: 0.8 }] } : { alignSelf: 'center' }}
      />
    </View>
  );
}

function PillButton({ label, icon: Icon, main, disabled, onPress }: { label: string; icon?: typeof Link; main?: boolean; disabled?: boolean; onPress: () => void }) {
  const ink = main ? colors.accentText : colors.text;
  return (
    <Touchable onPress={onPress} disabled={disabled} haptics accessibilityLabel={label} style={[styles.pill, { backgroundColor: main ? colors.accent : LIFT }]}>
      {Icon ? <Icon size={web ? 13 : 16} color={ink} strokeWidth={2.1} /> : null}
      <Text style={{ fontFamily: fonts.semibold, fontSize: web ? 12.5 : 14.5, color: ink }}>{label}</Text>
    </Touchable>
  );
}

/** A little lighter than the sheet, whatever that is here. */
const CARD = 'rgba(255,255,255,0.05)';
const LIFT = 'rgba(255,255,255,0.1)';
const R = web ? 10 : 14;

const styles = StyleSheet.create({
  side: { width: web ? 12 : 14, fontFamily: fonts.bold, fontSize: web ? 13 : 15, lineHeight: web ? 26 : 34, color: colors.on },
  files: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  file: { height: web ? 26 : 34, maxWidth: 170, paddingHorizontal: web ? 10 : 13, borderRadius: 17, justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.28)' },
  note: { fontSize: web ? 11.5 : 13, lineHeight: web ? 15 : 17, color: colors.textDim },
  link: { height: web ? 34 : 46, borderRadius: web ? 8 : 10, borderCurve: 'continuous', backgroundColor: CARD, justifyContent: 'center', paddingHorizontal: web ? 11 : 14 },
  pill: { height: web ? 30 : 40, borderRadius: 20, paddingHorizontal: web ? 13 : 17, flexDirection: 'row', alignItems: 'center', gap: web ? 6 : 8 },
  card: { borderRadius: R, borderCurve: 'continuous', backgroundColor: CARD, paddingHorizontal: web ? 11 : 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: web ? 8 : 12, minHeight: web ? 36 : 50 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: LIFT },
  label: { fontSize: web ? 13 : 16, color: colors.text },
  // Darker than the card it's in.
  field: { backgroundColor: 'rgba(0,0,0,0.28)' },
  segments: { flexDirection: 'row', height: web ? 28 : 36, padding: 2, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.28)' },
  track: { position: 'absolute', top: 2, bottom: 2, left: 2, right: 2 },
  thumb: { position: 'absolute', top: 0, bottom: 0, borderRadius: 16, backgroundColor: colors.text },
  segment: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  stop: { height: web ? 34 : 46, borderRadius: R, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.danger}1C` },
});
