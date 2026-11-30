import { loginFormSchema } from '@erp/shared';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, type TextInputInstance, View } from 'react-native';
import { AuthScreen, CheckingSignIn, Notice } from '@/components/AuthScreen';
import { TextField } from '@/components/TextField';
import { AppText, Button, Card } from '@/components/ui';
import { useAnnounce } from '@/lib/announce';
import { errorMessage } from '@/lib/api';
import { isDemoMode } from '@/lib/demo';
import { safeNextRoute } from '@/lib/next-route';
import {
  pendingStep,
  signInWithPassword,
  startDemoSession,
  useSession,
  useSessionStatus,
  useSignInNotice,
} from '@/state/session';
import { space } from '@/theme';

type Errors = Partial<Record<'username' | 'password', string>>;

export default function LoginScreen() {
  const router = useRouter();
  const session = useSession();
  const status = useSessionStatus();
  const notice = useSignInNotice();
  const demo = isDemoMode();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { next } = useLocalSearchParams<{ next?: string }>();
  const passwordRef = useRef<TextInputInstance>(null);
  // VoiceOver/TalkBack: read out the first error after a failed submit.
  useAnnounce(errors.username ?? errors.password);

  if (session) return <Redirect href={pendingStep(session) ?? safeNextRoute(next)} />;
  if (status === 'checking') return <CheckingSignIn />;

  const submit = async () => {
    if (busy) return;
    const result = loginFormSchema.safeParse({ username, password });
    if (!result.success) {
      const found: Errors = {};
      for (const issue of result.error.issues) {
        const key = issue.path[0] as keyof Errors;
        found[key] ??= issue.message;
      }
      setErrors(found);
      setFailure(null);
      return;
    }
    setErrors({});
    setFailure(null);
    setBusy(true);
    try {
      // On success the session store changes and the Redirect above takes over.
      await signInWithPassword(result.data.username, result.data.password);
    } catch (e) {
      setPassword('');
      setFailure(errorMessage(e, 'Sign-in failed. Please try again.'));
      setBusy(false);
    }
  };

  return (
    <AuthScreen title="Sign in">
      {notice && <Notice tone="info">{notice}</Notice>}

      {demo && (
        <Card>
          <AppText variant="small">This is a demo with fake data. No password is needed.</AppText>
          <Button
            label="Continue as demo user"
            size="lg"
            onPress={() => {
              startDemoSession();
              router.replace(safeNextRoute(next));
            }}
          />
        </Card>
      )}

      <View style={styles.form}>
        <TextField
          label="Username or email"
          required
          value={username}
          onChangeText={(v) => {
            setUsername(v);
            if (errors.username) setErrors((e) => ({ ...e, username: undefined }));
          }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          error={errors.username}
        />
        <TextField
          ref={passwordRef}
          label="Password"
          required
          value={password}
          onChangeText={(v) => {
            setPassword(v);
            if (errors.password) setErrors((e) => ({ ...e, password: undefined }));
          }}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={submit}
          error={errors.password}
        />
        {failure && <Notice tone="error">{failure}</Notice>}
        <Button
          label="Sign in"
          variant={demo ? 'outline' : 'primary'}
          size="lg"
          loading={busy}
          onPress={submit}
        />
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space(4) },
});
