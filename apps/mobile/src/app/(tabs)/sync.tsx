import { formatDate } from '@erp/shared';
import { StyleSheet, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { AppText, Badge, Button, Card } from '@/components/ui';
import { useConnectivity } from '@/state/network';
import { describeSync, useSyncStatus } from '@/state/sync';
import { colors, space } from '@/theme';
import { syncPendingAttendance } from '@/data/offline-sync';

const CONNECTION_LABEL = { online: 'Online', offline: 'Offline', unknown: 'Checking…' } as const;

/** What is waiting to be sent, and the connection. */
export default function SyncScreen() {
  const connectivity = useConnectivity();
  const status = useSyncStatus();
  const summary = describeSync(status, connectivity);

  const reason =
    connectivity === 'offline'
      ? 'You are offline. Sync starts by itself when you are back online.'
      : status.state === 'syncing'
        ? 'Sending now…'
        : status.pending === 0 && status.state !== 'error'
          ? 'Nothing is waiting to be sent.'
          : 'Entries sync automatically when there is a connection.';

  return (
    <Screen title="Sync">
      <Card>
        <Badge label={summary.label} tone={summary.tone} />
        <AppText variant="body" accessibilityLiveRegion="polite">
          {summary.description}
        </AppText>
      </Card>

      <Card>
        <Row label="Connection" value={CONNECTION_LABEL[connectivity]} />
        <Row label="Waiting to send" value={String(status.pending)} />
        <Row
          label="Last synced"
          value={status.lastSyncedAt ? formatDate(new Date(status.lastSyncedAt)) : 'Never'}
        />
      </Card>

      <View style={styles.action}>
        <Button
          label="Sync now"
          icon="sync-outline"
          size="lg"
          disabled={connectivity !== 'online' || status.state === 'syncing' || status.pending === 0}
          loading={status.state === 'syncing'}
          onPress={() => void syncPendingAttendance()}
          accessibilityHint={reason}
        />
        <AppText variant="small" style={styles.center}>
          {reason}
        </AppText>
      </View>

      <AppText variant="caption" style={styles.center}>
        Attendance and site photos are saved on the phone first, then sent in order when online.
        Attendance retries use a server idempotency key; uploaded photos are saved as project
        documents.
      </AppText>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
      <AppText variant="small">{label}</AppText>
      <AppText variant="bodyStrong">{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: space(1),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  action: { gap: space(2) },
  center: { textAlign: 'center' },
});
