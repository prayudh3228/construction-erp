import {
  PROJECT_TYPE_LABELS,
  mobileAttendanceResultSchema,
  type ProjectSummary,
  formatDate,
  toIsoDateInIndia,
} from '@erp/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import {
  enqueueAttendance,
  getLocalAttendance,
  saveSelfAttendance,
  syncPendingAttendance,
} from '@/data/offline-sync';
import { sessionToken } from '@/state/session';
import { useConnectivity } from '@/state/network';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Screen } from '@/components/Screen';
import {
  AppText,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  type IconName,
  LoadingState,
} from '@/components/ui';
import { useProjects } from '@/data/projects';
import { useSession } from '@/state/session';
import { persistCurrentSite, restoreCurrentSite, useCurrentSiteId } from '@/state/site';
import { TOUCH_TARGET, colors, radii, space } from '@/theme';

const ACTIONS: {
  label: string;
  icon: IconName;
  task: 'receive' | 'issue' | 'voucher' | 'capture';
}[] = [
  { label: 'Receive goods', icon: 'cube-outline', task: 'receive' },
  { label: 'Issue material', icon: 'arrow-redo-outline', task: 'issue' },
  { label: 'Site voucher', icon: 'receipt-outline', task: 'voucher' },
  { label: 'Progress photo', icon: 'images-outline', task: 'capture' },
];

export default function TodayScreen() {
  const session = useSession();
  const router = useRouter();
  const projects = useProjects();
  const siteId = useCurrentSiteId();
  const connectivity = useConnectivity();
  const [attendance, setAttendance] = useState<{
    status: string;
    checkIn: string | null;
    checkOut: string | null;
  } | null>(null);
  const [picking, setPicking] = useState(false);
  const today = formatDate(toIsoDateInIndia(new Date()));
  const isoToday = toIsoDateInIndia(new Date());
  useEffect(() => {
    if (projects.status === 'success') void restoreCurrentSite(projects.data.map((p) => p.id));
  }, [
    projects.status,
    projects.status === 'success' ? projects.data.map((p) => p.id).join(',') : '',
  ]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!siteId) return;
      const local = await getLocalAttendance(isoToday, siteId);
      if (alive) setAttendance(local);
      const token = sessionToken();
      if (connectivity === 'online' && token && session?.me) {
        const server = await apiFetch(
          `/employees/attendance/self?date=${isoToday}&projectId=${siteId}`,
          { token, schema: mobileAttendanceResultSchema },
        ).catch(() => undefined);
        if (alive && server !== undefined) {
          const snapshot = server
            ? {
                status: server.status,
                checkIn: server.checkIn ?? null,
                checkOut: server.checkOut ?? null,
              }
            : null;
          setAttendance(snapshot);
          await saveSelfAttendance(isoToday, siteId, snapshot);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [isoToday, connectivity, session?.me, siteId]);
  const markAttendance = async (action: 'check_in' | 'check_out') => {
    if (!siteId) return;
    const id = await enqueueAttendance(siteId, action, new Date().toISOString());
    void id;
    setAttendance(await getLocalAttendance(isoToday, siteId));
    if (connectivity === 'online') void syncPendingAttendance();
  };

  const site =
    projects.status === 'success' ? projects.data.find((p) => p.id === siteId) : undefined;
  const permissions = session?.me?.user.access.permissions;
  const visibleActions = ACTIONS.filter((action) => {
    if (session?.demo) return true;
    if (action.task === 'capture') return permissions?.documents?.includes('create') ?? false;
    if (action.task === 'voucher') return permissions?.site_funds?.includes('create') ?? false;
    return permissions?.stock?.includes('create') ?? false;
  });

  return (
    <Screen title="Today">
      <View>
        <AppText variant="small">{today}</AppText>
        <AppText variant="heading">Hello, {session?.user.name.split(' ')[0] ?? 'there'}</AppText>
      </View>

      {projects.status === 'loading' && <LoadingState label="Loading your sites…" />}
      {projects.status === 'error' && (
        <ErrorState
          title="Could not load your sites"
          description="Check your connection and try again."
          onRetry={projects.retry}
        />
      )}
      {projects.status === 'success' && projects.data.length === 0 && (
        <EmptyState
          icon="business-outline"
          title="No sites assigned yet"
          description="Ask the office to assign you to a project."
        />
      )}
      {projects.status === 'success' && projects.data.length > 0 && (
        <Card>
          <AppText variant="caption">Your site</AppText>
          {site ? (
            <View style={styles.siteRow}>
              <View style={styles.flex}>
                <AppText variant="subheading">{site.name}</AppText>
                <AppText variant="small">
                  {site.code} · {site.city}
                </AppText>
              </View>
              <Badge
                label={PROJECT_TYPE_LABELS[site.type]}
                tone={site.type === 'development' ? 'info' : 'neutral'}
              />
            </View>
          ) : (
            <AppText variant="small">Choose the site you are working on today.</AppText>
          )}
          <Button
            label={site ? 'Change site' : 'Choose site'}
            variant={site ? 'outline' : 'primary'}
            icon="location-outline"
            onPress={() => setPicking(true)}
          />
        </Card>
      )}

      {session?.me?.user.access.permissions.attendance?.includes('create') && siteId && (
        <Card>
          <AppText variant="subheading">Attendance</AppText>
          <AppText variant="small">
            {attendance?.checkIn
              ? `Checked in at ${attendance.checkIn}`
              : 'No check-in recorded today'}
            {attendance?.checkOut ? ` · checked out at ${attendance.checkOut}` : ''}
          </AppText>
          <Button
            label={attendance?.checkIn ? 'Check out' : 'Check in'}
            icon="time-outline"
            disabled={!!attendance?.checkOut}
            onPress={() =>
              void markAttendance(attendance?.checkIn ? 'check_out' : 'check_in').catch(
                () => undefined,
              )
            }
          />
        </Card>
      )}

      <View style={styles.section}>
        <AppText variant="subheading" accessibilityRole="header">
          Site actions
        </AppText>
        <View style={styles.grid}>
          {visibleActions.map((a) => (
            <Pressable
              key={a.label}
              style={({ pressed }) => [styles.tile, pressed && { opacity: 0.8 }]}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              onPress={() =>
                a.task === 'capture'
                  ? router.push('/(tabs)/capture')
                  : router.push({ pathname: '/(tabs)/site-tools', params: { task: a.task } })
              }
            >
              <Ionicons name={a.icon} size={28} color={colors.primary} />
              <AppText variant="bodyStrong" style={styles.tileLabel}>
                {a.label}
              </AppText>
            </Pressable>
          ))}
        </View>
      </View>

      {projects.status === 'success' && (
        <SitePicker
          visible={picking}
          projects={projects.data}
          selectedId={siteId}
          onClose={() => setPicking(false)}
          onPick={(id) => {
            void persistCurrentSite(id);
            setPicking(false);
          }}
        />
      )}
    </Screen>
  );
}

function SitePicker({
  visible,
  projects,
  selectedId,
  onClose,
  onPick,
}: {
  visible: boolean;
  projects: readonly ProjectSummary[];
  selectedId: string | null;
  onClose: () => void;
  onPick: (id: string) => void;
}) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="pageSheet"
    >
      <SafeAreaView style={styles.sheet}>
        <View style={styles.sheetHeader}>
          <AppText variant="heading" accessibilityRole="header">
            Choose your site
          </AppText>
          <Button label="Close" variant="outline" onPress={onClose} />
        </View>
        <ScrollView contentContainerStyle={styles.sheetList}>
          {projects.map((p) => {
            const selected = p.id === selectedId;
            return (
              <Pressable
                key={p.id}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected }}
                accessibilityLabel={`${p.code} ${p.name}, ${p.city}, ${PROJECT_TYPE_LABELS[p.type]}`}
                onPress={() => onPick(p.id)}
                style={({ pressed }) => [
                  styles.siteOption,
                  selected && styles.siteOptionSelected,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <View style={styles.flex}>
                  <AppText variant="bodyStrong">{p.name}</AppText>
                  <AppText variant="small">
                    {p.code} · {p.city}
                  </AppText>
                </View>
                <Badge
                  label={PROJECT_TYPE_LABELS[p.type]}
                  tone={p.type === 'development' ? 'info' : 'neutral'}
                />
                {selected && <Ionicons name="checkmark-circle" size={24} color={colors.primary} />}
              </Pressable>
            );
          })}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  siteRow: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  section: { gap: space(3) },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: TOUCH_TARGET * 2,
    padding: space(4),
    gap: space(1),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors['surface-muted'],
  },
  tileLabel: { color: colors.foreground },
  sheet: { flex: 1, backgroundColor: colors.background },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: space(4),
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  sheetList: { padding: space(4), gap: space(3) },
  siteOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space(3),
    minHeight: TOUCH_TARGET + 16,
    padding: space(4),
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  siteOptionSelected: {
    borderColor: colors.primary,
    borderWidth: 2,
    backgroundColor: colors.accent,
  },
});
