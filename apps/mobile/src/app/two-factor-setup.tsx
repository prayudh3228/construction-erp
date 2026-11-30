import { StyleSheet, View } from 'react-native';
import { AuthScreen, Notice } from '@/components/AuthScreen';
import { StepGuard } from '@/components/StepGuard';
import { AppText, Button, Card } from '@/components/ui';
import { signOut, useSession } from '@/state/session';
import { space } from '@/theme';

export default function TwoFactorSetupScreen() {
  return (
    <StepGuard step="/two-factor-setup">
      <SetupOnWeb />
    </StepGuard>
  );
}

/**
 * The role must use two-factor sign-in and it is not set up yet. Setup happens on the web (A54):
 * the authenticator app usually lives on this same phone, so it cannot scan a QR code shown here,
 * and the recovery codes are easier to save from a computer.
 */
function SetupOnWeb() {
  const role = useSession()?.user.roleLabel ?? 'your';
  return (
    <AuthScreen
      title="Set up two-factor sign-in first"
      subtitle={`The ${role} role must use two-factor sign-in.`}
    >
      <Card style={styles.steps}>
        <AppText variant="bodyStrong">On a computer:</AppText>
        <AppText variant="body">1. Sign in to Construction ERP in the web browser.</AppText>
        <AppText variant="body">
          2. Scan the QR code with an authenticator app on this phone.
        </AppText>
        <AppText variant="body">3. Save your recovery codes somewhere safe.</AppText>
        <AppText variant="body">4. Come back here and sign in again.</AppText>
      </Card>
      <Notice tone="info">
        Until then this phone cannot open the app. Ask your administrator if you need help.
      </Notice>
      <View>
        <Button label="Sign out" size="lg" onPress={() => void signOut()} />
      </View>
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space(2) },
});
