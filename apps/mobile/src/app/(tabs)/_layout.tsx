import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, usePathname } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { CheckingSignIn } from '@/components/AuthScreen';
import { type IconName } from '@/components/ui';
import { useConnectivity } from '@/state/network';
import {
  pendingStep,
  recheckInterval,
  recheckSession,
  useSession,
  useSessionStatus,
} from '@/state/session';
import { TOUCH_TARGET, colors } from '@/theme';
import { initializeOfflineSync, syncPendingAttendance } from '@/data/offline-sync';

const TABS: { name: string; title: string; icon: IconName; iconActive: IconName }[] = [
  { name: 'index', title: 'Today', icon: 'today-outline', iconActive: 'today' },
  { name: 'capture', title: 'Capture', icon: 'camera-outline', iconActive: 'camera' },
  { name: 'sync', title: 'Sync', icon: 'cloud-upload-outline', iconActive: 'cloud-upload' },
  { name: 'more', title: 'More', icon: 'menu-outline', iconActive: 'menu' },
];

/**
 * Signed-in area: four tabs at the bottom, within thumb reach. Signed-out users go to login, and
 * a sign-in step still due (two-factor code, password change) comes first.
 */
export default function TabsLayout() {
  const session = useSession();
  const status = useSessionStatus();
  const pathname = usePathname();
  const connectivity = useConnectivity();

  // Opened offline from the saved profile: check with the server as soon as there is signal, and
  // keep trying every minute (the phone can be online while the server is not), so a leaver is
  // never left signed in just because the connection did not change again.
  const unverified = !!session?.unverified;
  useEffect(() => {
    if (!unverified || connectivity !== 'online') return;
    void recheckSession();
    const timer = setInterval(() => void recheckSession(), recheckInterval());
    return () => clearInterval(timer);
  }, [unverified, connectivity]);

  useEffect(() => {
    void initializeOfflineSync().then(() => {
      if (connectivity === 'online') void syncPendingAttendance();
    });
  }, [connectivity, session?.me?.user.id]);

  if (!session && status === 'checking') return <CheckingSignIn />;
  // Remember where a deep link was going, so sign-in can return there.
  if (!session) return <Redirect href={{ pathname: '/login', params: { next: pathname } }} />;
  const step = pendingStep(session);
  if (step) return <Redirect href={step} />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors['muted-foreground'],
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          minHeight: TOUCH_TARGET + 16,
        },
        tabBarItemStyle: { minHeight: TOUCH_TARGET },
        tabBarLabelStyle: { fontSize: 13, fontWeight: '600' },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            tabBarAccessibilityLabel: t.title,
            tabBarButtonTestID: `tab-${t.name}`,
            tabBarIcon: ({ color, focused }) => (
              <Ionicons name={focused ? t.iconActive : t.icon} size={26} color={String(color)} />
            ),
          }}
        />
      ))}
      <Tabs.Screen name="site-tools" options={{ href: null }} />
    </Tabs>
  );
}
