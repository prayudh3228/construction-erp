import { mfaVerifyRequestSchema } from '@erp/shared';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AuthScreen, Notice } from '@/components/AuthScreen';
import { StepGuard } from '@/components/StepGuard';
import { TextField } from '@/components/TextField';
import { Button } from '@/components/ui';
import { useAnnounce } from '@/lib/announce';
import { errorMessage } from '@/lib/api';
import { signOut, verifyTwoFactor } from '@/state/session';
import { space } from '@/theme';

export default function TwoFactorScreen() {
  return (
    <StepGuard step="/two-factor">
      <TwoFactorForm />
    </StepGuard>
  );
}

/** Second sign-in step: a code from the authenticator app, or one of the saved recovery codes. */
function TwoFactorForm() {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useAnnounce(error);

  const submit = async () => {
    if (busy) return;
    const input = useRecovery ? { recoveryCode: value } : { code: value.replace(/\s+/g, '') };
    const parsed = mfaVerifyRequestSchema.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      setFailure(null);
      return;
    }
    setError(undefined);
    setFailure(null);
    setBusy(true);
    try {
      // Success replaces the half-signed-in session; StepGuard then moves on by itself.
      await verifyTwoFactor(parsed.data);
    } catch (e) {
      setValue('');
      setFailure(errorMessage(e, 'That code did not work. Please try again.'));
      setBusy(false);
    }
  };

  return (
    <AuthScreen
      title="Enter your code"
      subtitle={
        useRecovery
          ? 'Type one of the recovery codes you saved when you set up two-factor sign-in. Each code works once.'
          : 'Open your authenticator app and type the 6-digit code for Construction ERP.'
      }
    >
      <View style={styles.form}>
        <TextField
          key={useRecovery ? 'recovery' : 'code'}
          label={useRecovery ? 'Recovery code' : '6-digit code'}
          required
          value={value}
          onChangeText={(v) => {
            setValue(v);
            if (error) setError(undefined);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          {...(useRecovery
            ? {}
            : {
                keyboardType: 'number-pad' as const,
                autoComplete: 'one-time-code' as const,
                textContentType: 'oneTimeCode' as const,
                maxLength: 8,
              })}
          returnKeyType="go"
          onSubmitEditing={submit}
          error={error}
        />
        {failure && <Notice tone="error">{failure}</Notice>}
        <Button label="Continue" size="lg" loading={busy} onPress={submit} />
        <Button
          label={useRecovery ? 'Use the authenticator app instead' : 'Use a recovery code instead'}
          variant="outline"
          onPress={() => {
            setUseRecovery((r) => !r);
            setValue('');
            setError(undefined);
            setFailure(null);
          }}
        />
        <Button label="Cancel and sign out" variant="outline" onPress={() => void signOut()} />
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space(4) },
});
