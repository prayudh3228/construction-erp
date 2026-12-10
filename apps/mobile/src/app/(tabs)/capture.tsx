import { useCallback, useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Screen } from '@/components/Screen';
import { AppText, Badge, Button, Card, EmptyState } from '@/components/ui';
import {
  enqueueCapture,
  listRecentCaptures,
  syncPendingAttendance,
  type CaptureKind,
} from '@/data/offline-sync';
import { useCurrentSiteId } from '@/state/site';
import { useConnectivity } from '@/state/network';
import { useSession } from '@/state/session';
import { colors, radii, space } from '@/theme';

const KINDS: { id: CaptureKind; label: string; hint: string }[] = [
  { id: 'voucher', label: 'Site voucher', hint: 'Expense receipt or voucher' },
  { id: 'delivery', label: 'Delivery challan', hint: 'Goods received at site' },
  { id: 'progress', label: 'Progress photo', hint: 'Work completed today' },
];
type CaptureItem = Awaited<ReturnType<typeof listRecentCaptures>>[number];

/** Camera-first records are saved on the phone before an upload is attempted. */
export default function CaptureScreen() {
  const siteId = useCurrentSiteId();
  const connectivity = useConnectivity();
  const session = useSession();
  const canUpload =
    session?.demo || (session?.me?.user.access.permissions.documents?.includes('create') ?? false);
  const [kind, setKind] = useState<CaptureKind>('progress');
  const [caption, setCaption] = useState('');
  const [items, setItems] = useState<CaptureItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const refresh = useCallback(
    async () => setItems(await listRecentCaptures(siteId ?? undefined)),
    [siteId],
  );
  useEffect(() => {
    void listRecentCaptures(siteId ?? undefined).then(setItems);
  }, [siteId]);
  useEffect(() => {
    if (connectivity === 'online') void syncPendingAttendance().then(refresh);
  }, [connectivity, refresh]);

  const takePhoto = async () => {
    if (!siteId) return setMessage('Choose your site on the Today tab first.');
    if (!canUpload)
      return setMessage(
        'Your role cannot add project documents. Ask an administrator to update it.',
      );
    setBusy(true);
    setMessage(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) throw new Error('Camera access is needed to take a site photo.');
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.72,
        allowsEditing: false,
      });
      if (result.canceled || !result.assets[0]) return;
      await enqueueCapture(siteId, kind, caption, result.assets[0].uri);
      setCaption('');
      await refresh();
      setMessage(
        session?.demo
          ? 'Demo photo saved on this phone. Sign in to a connected company server to upload it.'
          : connectivity === 'online'
            ? 'Photo saved. Upload will finish in the background.'
            : 'Photo saved on this phone. It will upload when you are online.',
      );
      if (connectivity === 'online' && !session?.demo) void syncPendingAttendance().then(refresh);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the photo. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Capture">
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card>
          <AppText variant="subheading">Take a site photo</AppText>
          <AppText variant="small">
            The photo is stored on this phone first. It can be uploaded later when the signal
            returns.
          </AppText>
          <View style={styles.kindList}>
            {KINDS.map((option) => (
              <Button
                key={option.id}
                label={option.label}
                variant={kind === option.id ? 'primary' : 'outline'}
                onPress={() => setKind(option.id)}
                accessibilityHint={option.hint}
              />
            ))}
          </View>
          <TextInput
            accessibilityLabel="Photo caption"
            placeholder="Short caption (optional)"
            placeholderTextColor={colors['muted-foreground']}
            value={caption}
            onChangeText={setCaption}
            maxLength={240}
            style={styles.input}
          />
          <Button
            label="Open camera"
            icon="camera-outline"
            size="lg"
            loading={busy}
            onPress={() => void takePhoto()}
          />
          {message && (
            <AppText variant="small" accessibilityLiveRegion="polite">
              {message}
            </AppText>
          )}
        </Card>

        <AppText variant="subheading" accessibilityRole="header">
          Recent captures
        </AppText>
        {items.length === 0 ? (
          <EmptyState
            icon="images-outline"
            title="No photos captured yet"
            description="Your saved site photos will appear here."
          />
        ) : (
          items.map((item) => (
            <Card key={item.id} style={styles.item}>
              <Image
                source={{ uri: item.file_uri }}
                style={styles.preview}
                accessibilityLabel={`${item.kind} photo`}
              />
              <View style={styles.itemDetails}>
                <AppText variant="bodyStrong">
                  {KINDS.find((x) => x.id === item.kind)?.label ?? 'Site photo'}
                </AppText>
                {item.caption ? <AppText variant="small">{item.caption}</AppText> : null}
                <Badge
                  label={
                    item.state === 'done'
                      ? 'Uploaded'
                      : session?.demo
                        ? 'Demo · on this phone'
                        : 'Waiting to sync'
                  }
                  tone={item.state === 'done' ? 'success' : 'warning'}
                />
              </View>
            </Card>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: space(4), paddingBottom: space(5) },
  kindList: { gap: space(2) },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    paddingHorizontal: space(3),
    color: colors.foreground,
    backgroundColor: colors.surface,
  },
  item: { flexDirection: 'row', alignItems: 'center' },
  preview: {
    width: 72,
    height: 72,
    borderRadius: radii.md,
    backgroundColor: colors['surface-muted'],
  },
  itemDetails: { flex: 1, gap: space(1) },
});
