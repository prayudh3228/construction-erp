import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { restoreSession } from '@/state/session';
import { colors } from '@/theme';

export default function RootLayout() {
  // Read the saved sign-in once at launch; screens show "Checking your sign-in…" until it is done.
  useEffect(() => {
    void restoreSession();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}
      />
    </SafeAreaProvider>
  );
}
