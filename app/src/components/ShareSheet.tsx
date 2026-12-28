// Share options for a track's (or collection's) listening link: copy/share, downloads, comments, password, expiry.
import type { Share, ShareSettings } from '@shared/types';
import * as Clipboard from 'expo-clipboard';
import { Link, Share as ShareIcon } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, Pressable, Share as RNShare, StyleSheet, Switch, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { api, ApiError } from '@/lib/api';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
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
  const [share, setShare] = useState<Share | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<number | null | undefined>(undefined);
  /** The password is being typed: a first one, or another. */
  const [typing, setTyping] = useState(false);
  const [pw, setPw] = useState('');

  useEffect(() => {
    let alive = true;
    api.createShare(trackId, {}, kind).then(
      (s) => alive && setShare(s),
      (e) => alive && setError(e instanceof ApiError ? e.message : "Couldn't create a link."),
    );
    return () => {
      alive = false;
    };
  }, [trackId, kind]);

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
      <View style={styles.link}>
        <Text numberOfLines={1} selectable style={{ fontSize: web ? 12.5 : 15, color: colors.textDim }}>
          {share.url.replace(/^https?:\/\//, '')}
        </Text>
      </View>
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

function SwitchLine({ label, value, extra, onChange }: { label: string; value: boolean; /** Beside the switch. */ extra?: ReactNode; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.line}>
      <Text style={[styles.label, { flex: 1 }]}>{label}</Text>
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
