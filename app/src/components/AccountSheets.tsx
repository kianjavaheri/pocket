// Deleting the account, and showing that its email address is yours. From Settings and Profile.
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { isLocalId, local } from '@/lib/localLibrary';
import { thisDevice } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui, useUi } from '@/stores/ui';
import { colors } from '@/theme';
import { PasswordField } from './PasswordField';
import { appleToken } from './PasswordSheet';
import { Button, Field, Text } from './primitives';

const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');

export function openDeleteAccount() {
  const user = useAuth.getState().user;
  if (user) ui.custom({ title: 'Delete your account?', centered: true, width: 380, render: () => <DeleteAccount hasPassword={user.hasPassword !== false} hasApple={user.hasApple} /> });
}

function DeleteAccount({ hasPassword, hasApple }: { hasPassword: boolean; hasApple: boolean }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tracks = useLibrary((s) => s.tracks);
  const canApple = Platform.OS === 'ios' && hasApple;
  const here = tracks.filter((t) => isLocalId(t.id)).length;
  const songs = tracks.length === 1 ? 'Your song' : `All ${tracks.length} songs`;

  const go = async (withApple: boolean) => {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const identityToken = withApple ? await appleToken() : undefined;
      if (identityToken === null) return;
      await api.deleteAccount(withApple ? { identityToken } : { currentPassword: password });
      usePlayer.getState().stop();
      useDownloads.getState().clearAll();
      await local.eraseAll().catch(() => {});
      useUi.getState().close();
      await useAuth.getState().signOut();
      ui.toast('Your account is deleted.');
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12, paddingBottom: 4 }}>
      <Text variant="caption" style={{ lineHeight: 19 }}>
        {tracks.length ? `${songs} with their versions, stems and notes` : 'Everything in it'} will be gone right away, on all your devices. Links you shared stop working. This can’t be undone, and nothing goes to Recently deleted.
      </Text>
      {here ? (
        <Text variant="caption" style={{ lineHeight: 19 }}>
          {here === 1 ? 'The song that’s' : `The ${here} songs that are`} only on {thisDevice} will be deleted too.
        </Text>
      ) : null}
      <Text variant="caption" style={{ lineHeight: 19 }}>
        Files in your own folders stay where they are.
      </Text>
      {hasPassword ? (
        <PasswordField value={password} onChangeText={setPassword} placeholder="Your password" autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={() => password && void go(false)} />
      ) : null}
      {error ? <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text> : null}
      {hasPassword ? <Button title="Delete account" variant="danger" loading={busy} disabled={!password} onPress={() => void go(false)} /> : null}
      {canApple ? <Button title="Confirm with Apple and delete" variant="danger" disabled={busy} onPress={() => void go(true)} /> : null}
      {!hasPassword && !canApple ? (
        <Text variant="caption" style={{ lineHeight: 19 }}>
          You sign in with Apple, so Apple has to confirm it’s you. Open Pocket on your iPhone and delete the account in Profile there.
        </Text>
      ) : null}
      <Button title="Keep my account" variant="ghost" disabled={busy} onPress={() => useUi.getState().close()} />
    </View>
  );
}

export function openConfirmEmail() {
  void api.sendConfirmCode().catch((e) => ui.toast(said(e)));
  ui.custom({ title: 'Confirm your email', centered: true, width: 360, render: () => <ConfirmEmail /> });
}

function ConfirmEmail() {
  const email = useAuth((s) => s.user?.email);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (busy || !code.trim()) return;
    setError(null);
    setBusy(true);
    try {
      useAuth.getState().setUser(await api.confirmEmail(code));
      useUi.getState().close();
      ui.toast('Email confirmed.');
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 10, paddingBottom: 4 }}>
      <Text variant="caption" style={{ lineHeight: 19 }}>
        We sent a code to {email}. It works for 15 minutes.
      </Text>
      <Field autoFocus value={code} onChangeText={setCode} placeholder="Code" accessibilityLabel="Code from the email" keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" onSubmitEditing={() => void save()} />
      {error ? <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text> : null}
      <Button title="Confirm" loading={busy} disabled={!code.trim()} onPress={() => void save()} />
      <Button title="Send a new code" variant="ghost" disabled={busy} onPress={() => void api.sendConfirmCode().then(() => ui.toast('Sent.'), (e) => setError(said(e)))} />
    </View>
  );
}
