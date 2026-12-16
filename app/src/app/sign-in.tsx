import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Logo } from '@/components/Logo';
import { Button, Field, Text, Touchable } from '@/components/primitives';
import { api, ApiError } from '@/lib/api';
import { deviceName, useAuth } from '@/stores/auth';
import { colors, fonts } from '@/theme';

export default function SignIn() {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'ios') void AppleAuthentication.isAvailableAsync().then(setAppleAvailable);
  }, []);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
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
          />
          <Field
            value={password}
            onChangeText={setPassword}
            placeholder={mode === 'signup' ? 'Password (8+ characters)' : 'Password'}
            secureTextEntry
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            textContentType={mode === 'signup' ? 'newPassword' : 'password'}
            onSubmitEditing={submit}
            returnKeyType="go"
          />
          {error ? <Text style={{ color: colors.danger, fontSize: 14 }}>{error}</Text> : null}
          <Button title={mode === 'login' ? 'Sign in' : 'Create account'} onPress={submit} loading={busy} disabled={!email || !password} />
          <Touchable onPress={() => setMode(mode === 'login' ? 'signup' : 'login')} style={{ alignItems: 'center', paddingVertical: 10 }}>
            <Text variant="caption">
              {mode === 'login' ? 'New here? ' : 'Have an account? '}
              <Text style={{ color: colors.text, fontFamily: fonts.semibold }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Text>
            </Text>
          </Touchable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
