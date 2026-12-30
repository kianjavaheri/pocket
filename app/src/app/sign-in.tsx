import * as AppleAuthentication from 'expo-apple-authentication';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Logo } from '@/components/Logo';
import { Button, Field, Text, Touchable } from '@/components/primitives';
import { api, ApiError } from '@/lib/api';
import { deviceName, useAuth } from '@/stores/auth';
import { colors, fonts } from '@/theme';

/** 'forgot' asks for the address, 'reset' for the code that was sent to it. */
type Mode = 'login' | 'signup' | 'forgot' | 'reset';
const SUBMIT: Record<Mode, string> = { login: 'Sign in', signup: 'Create account', forgot: 'Email me a code', reset: 'Save and sign in' };

export default function SignIn() {
  const insets = useSafeAreaInsets();
  // "/sign-in?new": from "Get started" on the landing page.
  const { new: isNew } = useLocalSearchParams<{ new?: string }>();
  const [mode, setMode] = useState<Mode>(isNew === undefined ? 'login' : 'signup');
  const [code, setCode] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'ios') void AppleAuthentication.isAvailableAsync().then(setAppleAvailable);
  }, []);

  const go = (to: Mode) => {
    setMode(to);
    setError(null);
    setNote(null);
    setPassword('');
    setCode('');
  };
  const newPassword = mode === 'signup' || mode === 'reset';
  const ready = !!email && (mode === 'forgot' || !!password) && (mode !== 'reset' || !!code.trim());

  const submit = async () => {
    if (!ready || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (mode === 'forgot') {
        await api.forgotPassword(email.trim());
        go('reset');
        setNote(`If ${email.trim()} has a Pocket account, a code is on its way. It works for 15 minutes.`);
        return;
      }
      if (mode === 'reset') return await useAuth.getState().signedIn(await api.resetPassword(email.trim(), code, password, deviceName()));
      const res = mode === 'login' ? await api.login(email, password, deviceName()) : await api.signup(email, password, deviceName());
      await useAuth.getState().signedIn(res);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const apple = async () => {
    setError(null);
    try {
      const cred = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      if (!cred.identityToken) throw new Error('Apple did not return a token.');
      const name = [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(' ') || undefined;
      setBusy(true);
      await useAuth.getState().signedIn(await api.apple(cred.identityToken, name, deviceName()));
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return;
      setError(e instanceof ApiError ? e.message : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 28, paddingTop: insets.top + 28, paddingBottom: insets.bottom + 28 }}>
        <View style={{ width: '100%', maxWidth: 400, alignSelf: 'center', gap: 14 }}>
          <View style={{ alignItems: 'center', marginBottom: 28, gap: 18 }}>
            <Logo size={84} />
            <View style={{ alignItems: 'center', gap: 6 }}>
              <Text variant="title">Pocket</Text>
              <Text variant="caption" style={{ textAlign: 'center' }}>
                Drop a bounce on your computer.{'\n'}Hear it on your phone.
              </Text>
            </View>
          </View>

          {appleAvailable ? (
            <>
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
                cornerRadius={26}
                style={{ width: '100%', height: 52 }}
                onPress={apple}
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 6 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
                <Text variant="caption" style={{ fontSize: 13 }}>
                  or with email
                </Text>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
              </View>
            </>
          ) : null}

          <Field
            value={email}
            onChangeText={setEmail}
            placeholder="Email"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            editable={mode !== 'reset'}
            onSubmitEditing={mode === 'forgot' ? submit : undefined}
          />
          {mode === 'reset' ? (
            <Field value={code} onChangeText={setCode} placeholder="Code from the email" autoComplete="one-time-code" textContentType="oneTimeCode" keyboardType="number-pad" autoFocus />
          ) : null}
          {mode === 'forgot' ? null : (
            <Field
              value={password}
              onChangeText={setPassword}
              placeholder={mode === 'reset' ? 'New password (8+ characters)' : mode === 'signup' ? 'Password (8+ characters)' : 'Password'}
              secureTextEntry
              autoComplete={newPassword ? 'new-password' : 'current-password'}
              textContentType={newPassword ? 'newPassword' : 'password'}
              onSubmitEditing={submit}
              returnKeyType="go"
            />
          )}
          {note ? <Text variant="caption">{note}</Text> : null}
          {error ? <Text style={{ color: colors.danger, fontSize: 14 }}>{error}</Text> : null}
          <Button title={SUBMIT[mode]} onPress={submit} loading={busy} disabled={!ready} />
          {mode === 'login' ? (
            <Touchable onPress={() => go('forgot')} style={{ alignItems: 'center', paddingTop: 6 }}>
              <Text variant="caption">Forgot password?</Text>
            </Touchable>
          ) : null}
          {mode === 'reset' ? (
            <Touchable onPress={() => go('forgot')} style={{ alignItems: 'center', paddingTop: 6 }}>
              <Text variant="caption">Send a new code</Text>
            </Touchable>
          ) : null}
          <Touchable onPress={() => go(mode === 'login' ? 'signup' : 'login')} style={{ alignItems: 'center', paddingVertical: 10 }}>
            <Text variant="caption">
              {mode === 'login' ? 'New here? ' : mode === 'signup' ? 'Have an account? ' : 'Remembered it? '}
              <Text style={{ color: colors.text, fontFamily: fonts.semibold }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Text>
            </Text>
          </Touchable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
