// Changing your password (or making a first one), from Settings and Profile.
import * as AppleAuthentication from 'expo-apple-authentication';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import { ui, useUi } from '@/stores/ui';
import { colors } from '@/theme';
import { Button, Field, Text } from './primitives';

export const MIN_PASSWORD = 8;
const phone = Platform.OS === 'ios';

export const passwordLabel = (hasPassword: boolean | undefined) => (hasPassword === false ? 'Set a password' : 'Change password');

export function openPassword() {
  const user = useAuth.getState().user;
  if (user) ui.custom({ title: passwordLabel(user.hasPassword), centered: true, width: 360, render: () => <PasswordSheet hasPassword={user.hasPassword !== false} hasApple={user.hasApple} /> });
}

/** Signs in with Apple again to show it's really them. Null: they changed their mind. */
async function appleToken(): Promise<string | null> {
  try {
    return (await AppleAuthentication.signInAsync({ requestedScopes: [] })).identityToken;
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
    throw e;
  }
}

function PasswordSheet({ hasPassword, hasApple }: { hasPassword: boolean; hasApple: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canApple = phone && hasApple;

  if (!hasPassword && !canApple) {
    return (
      <View style={{ gap: 14, paddingBottom: 4 }}>
        <Text variant="caption" style={{ lineHeight: 19 }}>
          You sign in with Apple, so this account has no password yet. Open Pocket on your iPhone, go to Profile and choose “Set a password”. After that you can sign in with your email here too.
        </Text>
        <Button title="OK" onPress={() => useUi.getState().close()} />
      </View>
    );
  }

  const save = async (withApple: boolean) => {
    if (busy) return;
    setError(null);
    if (next.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters.`);
    if (!withApple && !current) return setError('Type your current password first.');
    setBusy(true);
    try {
      const identityToken = withApple ? await appleToken() : undefined;
      if (identityToken === null) return;
      useAuth.getState().setUser(await api.setPassword(withApple ? { identityToken, password: next } : { currentPassword: current, password: next }));
      useUi.getState().close();
      ui.toast('Password saved. Your other devices were signed out.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 10, paddingBottom: 4 }}>
      {hasPassword ? (
        <Field autoFocus value={current} onChangeText={setCurrent} placeholder="Current password" secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" />
      ) : null}
      <Field
        autoFocus={!hasPassword}
        value={next}
        onChangeText={setNext}
        placeholder={`New password (${MIN_PASSWORD}+ characters)`}
        secureTextEntry
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={() => void save(!hasPassword)}
      />
      {error ? <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text> : null}
      <Button title={hasPassword ? 'Save' : 'Confirm with Apple'} loading={busy} disabled={!next || (hasPassword && !current && !canApple)} onPress={() => void save(!hasPassword)} />
      {hasPassword && canApple ? <Button title="Forgot it? Confirm with Apple" variant="ghost" disabled={busy || !next} onPress={() => void save(true)} /> : null}
      <Text variant="caption" style={{ fontSize: 12.5, lineHeight: 17, color: colors.textFaint }}>
        Every other device signs out. This one stays signed in.
      </Text>
    </View>
  );
}
