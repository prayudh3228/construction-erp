import { PASSWORD_PROBLEM_MESSAGES, type PasswordProblem, checkPassword } from '@erp/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { StyleSheet, type TextInputInstance, View } from 'react-native';
import { AuthScreen, Notice } from '@/components/AuthScreen';
import { StepGuard } from '@/components/StepGuard';
import { TextField } from '@/components/TextField';
import { AppText, Button } from '@/components/ui';
import { useAnnounce } from '@/lib/announce';
import { errorMessage } from '@/lib/api';
import { changePassword, signOut, useSession } from '@/state/session';
import { colors, space } from '@/theme';

export default function ChangePasswordScreen() {
  return (
    <StepGuard step="/change-password">
      <ChangePasswordForm />
    </StepGuard>
  );
}

/** The rules shown as a checklist, in this order. Too long is rare, so it appears only if broken. */
const CHECKLIST: PasswordProblem[] = [
  'too_short',
  'common',
  'repetitive',
  'contains_personal_info',
];

type Field = 'current' | 'next' | 'confirm';

/** A new starter (or someone an admin reset) chooses their own password before anything else. */
function ChangePasswordForm() {
  const user = useSession()?.me?.user;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);
  useAnnounce(errors.current ?? errors.next ?? errors.confirm);

  const problems = checkPassword(next, user ?? {});
  const shown = problems.includes('too_long') ? [...CHECKLIST, 'too_long' as const] : CHECKLIST;

  const submit = async () => {
    if (busy) return;
    const found: Partial<Record<Field, string>> = {};
    if (!current) found.current = 'Enter the password you signed in with.';
    if (!next) found.next = 'Choose a new password.';
    else if (problems.length > 0) found.next = PASSWORD_PROBLEM_MESSAGES[problems[0]!];
    else if (next === current) found.next = 'Choose a password different from the current one.';
    if (next && confirm !== next) found.confirm = 'The two new passwords do not match.';
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      // Every other session ends; this phone gets a new token and moves on by itself.
      await changePassword(current, next);
    } catch (e) {
      setFailure(errorMessage(e, 'Your password could not be changed. Please try again.'));
      setBusy(false);
    }
  };

  const clear = (field: Field) => {
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  return (
    <AuthScreen
      title="Choose your password"
      subtitle="You signed in with a temporary password. Choose your own before you continue."
    >
      <View style={styles.form}>
        <TextField
          label="Current password"
          required
          value={current}
          onChangeText={(v) => {
            setCurrent(v);
            clear('current');
          }}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => nextRef.current?.focus()}
          error={errors.current}
        />
        <TextField
          ref={nextRef}
          label="New password"
          required
          value={next}
          onChangeText={(v) => {
            setNext(v);
            clear('next');
          }}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => confirmRef.current?.focus()}
          error={errors.next}
        />
        <View style={styles.checklist} accessibilityLabel="Password rules">
          {shown.map((p) => {
            const ok = next.length > 0 && !problems.includes(p);
            return (
              <View
                key={p}
                style={styles.rule}
                accessible
                accessibilityLabel={`${ok ? 'Done' : 'Not yet'}: ${PASSWORD_PROBLEM_MESSAGES[p]}`}
              >
                <Ionicons
                  name={ok ? 'checkmark-circle' : 'ellipse-outline'}
                  size={20}
                  color={ok ? colors.success : colors['muted-foreground']}
                />
                <AppText variant="small" style={styles.ruleText}>
                  {PASSWORD_PROBLEM_MESSAGES[p]}
                </AppText>
              </View>
            );
          })}
        </View>
        <TextField
          ref={confirmRef}
          label="New password again"
          required
          value={confirm}
          onChangeText={(v) => {
            setConfirm(v);
            clear('confirm');
          }}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={submit}
          error={errors.confirm}
        />
        {failure && <Notice tone="error">{failure}</Notice>}
        <Button label="Save password" size="lg" loading={busy} onPress={submit} />
        <Button label="Cancel and sign out" variant="outline" onPress={() => void signOut()} />
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space(4) },
  checklist: { gap: space(2) },
  rule: { flexDirection: 'row', gap: space(2), alignItems: 'flex-start' },
  ruleText: { flex: 1 },
});
