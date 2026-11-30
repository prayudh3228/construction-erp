import { defaultBranding } from '@erp/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radii, space } from '@/theme';
import { AppText, LoadingState } from './ui';

/** Frame for the signed-out screens: sign-in, two-factor code, password change. */
export function AuthScreen({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const branding = defaultBranding;
  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            {/* Placeholder mark until the company logo is supplied (Q2). */}
            <View
              style={styles.logo}
              accessible
              accessibilityLabel={`${branding.companyName} logo`}
            >
              <Ionicons name="business" size={28} color={colors['primary-foreground']} />
            </View>
            <AppText variant="title" accessibilityRole="header">
              {title}
            </AppText>
            <AppText variant="small">
              {subtitle ?? `${branding.productName} for ${branding.companyName}`}
            </AppText>
          </View>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Shown while the app reads the saved sign-in at launch. */
export function CheckingSignIn() {
  return (
    <SafeAreaView style={[styles.safe, styles.center]}>
      <LoadingState label="Checking your sign-in…" />
    </SafeAreaView>
  );
}

/** A message box for the signed-out screens: info (blue) or error (red, read out at once). */
export function Notice({ tone, children }: { tone: 'info' | 'error'; children: string }) {
  const c =
    tone === 'error'
      ? { border: colors.danger, bg: colors['danger-subtle'], fg: colors['danger-foreground'] }
      : { border: colors.info, bg: colors['info-subtle'], fg: colors['info-foreground'] };
  return (
    <View
      style={[styles.notice, { borderColor: c.border, backgroundColor: c.bg }]}
      accessibilityRole={tone === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
    >
      <Ionicons
        name={tone === 'error' ? 'alert-circle-outline' : 'information-circle-outline'}
        size={20}
        color={c.fg}
      />
      <AppText variant="small" style={[styles.noticeText, { color: c.fg }]}>
        {children}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  center: { justifyContent: 'center' },
  flex: { flex: 1 },
  content: { padding: space(5), gap: space(6), paddingTop: space(10) },
  brand: { gap: space(2) },
  logo: {
    width: 52,
    height: 52,
    borderRadius: radii.lg,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space(2),
  },
  notice: {
    flexDirection: 'row',
    gap: space(2),
    padding: space(3),
    borderRadius: radii.lg,
    borderWidth: 1,
  },
  noticeText: { flex: 1 },
});
