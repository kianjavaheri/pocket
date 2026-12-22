// Share options for a track's (or collection's) listening link: copy/share, downloads, comments, password, expiry.
import type { Share, ShareSettings } from '@shared/types';
import * as Clipboard from 'expo-clipboard';
import { Copy, Share as ShareIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Share as RNShare, Switch, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Field, Text, Touchable } from './primitives';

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
  ui.custom({ title: `Share “${title}”`, width: 320, render: () => <ShareSheet trackId={trackId} title={title} kind={kind} /> });
}

function ShareSheet({ trackId, title, kind }: { trackId: string; title: string; kind: 'track' | 'pack' }) {
  const [share, setShare] = useState<Share | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<number | null | undefined>(undefined);
  const [pwOpen, setPwOpen] = useState(false);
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

  const setPassword = async () => {
    if (pw.trim() && (await update({ password: pw.trim() }))) setPwOpen(false);
  };

  if (error) return <Text variant="caption" style={{ paddingVertical: 16 }}>{error}</Text>;
  if (!share) return <ActivityIndicator color={colors.textDim} style={{ paddingVertical: 28 }} />;

  const copy = async () => {
    await Clipboard.setStringAsync(share.url);
    ui.toast('Link copied');
  };
  const selectedExpiry = expiry !== undefined ? expiry : share.expiresAt == null ? null : -1;

  return (
    <View style={{ gap: web ? 4 : 6, paddingTop: 4, paddingHorizontal: web ? 4 : 0 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={{ flex: 1, height: web ? 32 : 40, borderRadius: 8, backgroundColor: colors.surface, justifyContent: 'center', paddingHorizontal: 10 }}>
          <Text numberOfLines={1} selectable style={{ fontSize: web ? 12.5 : 14, color: colors.textDim }}>
            {share.url.replace(/^https?:\/\//, '')}
          </Text>
        </View>
        <SmallButton label="Copy" icon={<Copy size={web ? 13 : 16} color={colors.accentText} strokeWidth={2} />} onPress={copy} />
        {web ? null : (
          <SmallButton
            label="Share"
            icon={<ShareIcon size={16} color={colors.accentText} strokeWidth={2} />}
            onPress={() => void RNShare.share({ url: share.url, message: Platform.OS === 'ios' ? undefined : share.url, title })}
          />
        )}
      </View>

      <View style={{ marginTop: web ? 8 : 12 }}>
        <ToggleRow label="Allow downloads" value={share.allowDownload} onChange={(v) => void update({ allowDownload: v })} />
        <ToggleRow label="Allow comments" value={share.allowComments} onChange={(v) => void update({ allowComments: v })} />
        <ToggleRow
          label="Password"
          value={share.hasPassword || pwOpen}
          onChange={(v) => {
            if (v) setPwOpen(true);
            else {
              setPwOpen(false);
              setPw('');
              if (share.hasPassword) void update({ password: null });
            }
          }}
        />
        {pwOpen && !share.hasPassword ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', paddingBottom: 8 }}>
            <View style={{ flex: 1 }}>
              <Field
                autoFocus
                value={pw}
                onChangeText={setPw}
                placeholder="Choose a password"
                secureTextEntry
                autoCapitalize="none"
                onSubmitEditing={() => void setPassword()}
              />
            </View>
            <SmallButton label="Set" disabled={!pw.trim()} onPress={() => void setPassword()} />
          </View>
        ) : null}

        <View style={{ paddingVertical: web ? 8 : 12, gap: 8 }}>
          <Text style={labelStyle}>Link expires</Text>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {EXPIRY.map((o) => {
              const active = selectedExpiry === o.ms;
              return (
                <Touchable
                  key={o.label}
                  haptics
                  onPress={() => {
                    const before = expiry;
                    setExpiry(o.ms);
                    void update({ expiresInMs: o.ms }).then((ok) => ok || setExpiry(before));
                  }}
                  style={{ height: web ? 24 : 30, paddingHorizontal: web ? 10 : 12, borderRadius: 15, justifyContent: 'center', backgroundColor: active ? colors.text : colors.surface }}>
                  <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11.5 : 13, color: active ? colors.accentText : colors.text }}>{o.label}</Text>
                </Touchable>
              );
            })}
          </View>
          {share.expiresAt && selectedExpiry === -1 ? (
            <Text variant="caption">Expires {new Date(share.expiresAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</Text>
          ) : null}
        </View>
      </View>

      <Touchable
        onPress={async () => {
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
        }}
        style={{ paddingVertical: web ? 8 : 12 }}>
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.danger }}>Stop sharing</Text>
      </Touchable>
    </View>
  );
}

const labelStyle = { fontSize: web ? 13 : 15, color: colors.text } as const;

function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: web ? 6 : 8 }}>
      <Text style={labelStyle}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.surfaceHigh, true: '#9FD8A4' }}
        thumbColor={web ? colors.text : undefined}
        {...(web ? ({ activeThumbColor: colors.text } as object) : null)}
        style={web ? { transform: [{ scale: 0.8 }] } : undefined}
      />
    </View>
  );
}

function SmallButton({ label, icon, onPress, disabled }: { label: string; icon?: React.ReactNode; onPress: () => void; disabled?: boolean }) {
  return (
    <Touchable
      onPress={onPress}
      disabled={disabled}
      haptics
      accessibilityLabel={label}
      style={{ height: web ? 32 : 40, paddingHorizontal: web ? 11 : 14, borderRadius: 8, backgroundColor: colors.accent, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {icon}
      <Text style={{ fontFamily: fonts.semibold, fontSize: web ? 12.5 : 14, color: colors.accentText }}>{label}</Text>
    </Touchable>
  );
}
