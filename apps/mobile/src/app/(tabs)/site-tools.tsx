import { useEffect, useMemo, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import type { OrderableStockLineView, StockBalanceView, StockLocationView } from '@erp/shared';
import { createGoodsReceiptRequestSchema } from '@erp/shared';
import { apiFetch, errorMessage } from '@/lib/api';
import { sessionToken, useSession } from '@/state/session';
import { useCurrentSiteId } from '@/state/site';
import { Screen } from '@/components/Screen';
import { AppText, Badge, Button, Card, EmptyState } from '@/components/ui';
import { colors, radii, space } from '@/theme';

type Task = 'receive' | 'issue' | 'voucher';
const labels: Record<Task, string> = {
  receive: 'Receive goods',
  issue: 'Issue material',
  voucher: 'Site voucher',
};
const arrayParser = <T,>() => ({
  parse(value: unknown): T[] {
    if (!Array.isArray(value)) throw new Error('The server returned an invalid list.');
    return value as T[];
  },
});
const objectParser = <T,>() => ({
  parse(value: unknown): T {
    if (!value || typeof value !== 'object')
      throw new Error('The server returned an invalid record.');
    return value as T;
  },
});

export default function SiteToolsScreen() {
  const params = useLocalSearchParams<{ task?: string }>();
  const task: Task =
    params.task === 'receive' || params.task === 'issue' || params.task === 'voucher'
      ? params.task
      : 'receive';
  const session = useSession();
  const projectId = useCurrentSiteId();
  const token = sessionToken();
  const [locations, setLocations] = useState<StockLocationView[]>([]);
  const [orderLines, setOrderLines] = useState<OrderableStockLineView[]>([]);
  const [balances, setBalances] = useState<StockBalanceView[]>([]);
  const [locationId, setLocationId] = useState('');
  const [lineId, setLineId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [issuedTo, setIssuedTo] = useState('');
  const [purpose, setPurpose] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!projectId || !token || task === 'voucher') return;
      try {
        const [places, orders] = await Promise.all([
          apiFetch(`/stock/locations?projectId=${projectId}`, {
            token,
            schema: arrayParser<StockLocationView>(),
          }),
          apiFetch(`/stock/order-lines?projectId=${projectId}`, {
            token,
            schema: arrayParser<OrderableStockLineView>(),
          }),
        ]);
        if (!alive) return;
        setLocations(places);
        setOrderLines(orders);
        const selectedLocation = places[0];
        if (selectedLocation) {
          setLocationId(selectedLocation.id);
        }
      } catch (error) {
        if (alive) setLoadError(errorMessage(error));
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId, task, token]);

  useEffect(() => {
    let alive = true;
    if (task === 'issue' && projectId && locationId && token) {
      void apiFetch(`/stock/balances?projectId=${projectId}&locationId=${locationId}`, {
        token,
        schema: arrayParser<StockBalanceView>(),
      })
        .then((stock) => {
          if (alive) setBalances(stock);
        })
        .catch((error: unknown) => {
          if (alive) setLoadError(errorMessage(error));
        });
    }
    return () => {
      alive = false;
    };
  }, [locationId, projectId, task, token]);

  const selectedLine = useMemo(
    () =>
      task === 'receive'
        ? orderLines.find((line) => line.lineId === lineId)
        : balances.find((line) => line.purchaseOrderLineId === lineId),
    [balances, lineId, orderLines, task],
  );

  const chooseLine = (id: string, defaultQty: string) => {
    setLineId(id);
    setQuantity(defaultQty);
  };
  const submit = async () => {
    if (!projectId || !token) return setMessage('Sign in and choose a site before continuing.');
    setBusy(true);
    setMessage(null);
    try {
      if (task === 'receive') {
        const orderLine = orderLines.find((line) => line.lineId === lineId);
        if (!orderLine || !locationId)
          throw new Error('Choose a purchase order item and site store.');
        const body = createGoodsReceiptRequestSchema.parse({
          purchaseOrderId: orderLine.purchaseOrderId,
          locationId,
          receivedOn: new Date().toISOString().slice(0, 10),
          lines: [
            {
              purchaseOrderLineId: orderLine.lineId,
              receivedQty: quantity,
              acceptedQty: quantity,
              rejectedQty: '0',
            },
          ],
        });
        await apiFetch('/stock/receipts', {
          method: 'POST',
          token,
          body,
          schema: objectParser<unknown>(),
        });
        setMessage('Goods receipt saved as a draft. Stores can review and post it.');
      } else if (task === 'issue') {
        if (!selectedLine || !locationId || !issuedTo.trim() || !purpose.trim())
          throw new Error('Choose an item, enter who receives it and why.');
        await apiFetch('/stock/issues', {
          method: 'POST',
          token,
          body: {
            projectId,
            locationId,
            issuedOn: new Date().toISOString().slice(0, 10),
            issuedTo: issuedTo.trim(),
            purpose: purpose.trim(),
            lines: [{ purchaseOrderLineId: lineId, quantity }],
          },
          schema: objectParser<unknown>(),
        });
        setMessage('Material issue saved as a draft. Stores can review and post it.');
      } else {
        const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(amount.trim());
        if (!match || BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) <= 0n)
          throw new Error('Enter a positive amount in rupees, with up to 2 decimals.');
        if (!purpose.trim()) throw new Error('Enter what the site funds are for.');
        const amountPaise = (
          BigInt(match[1]!) * 100n +
          BigInt((match[2] ?? '').padEnd(2, '0'))
        ).toString();
        await apiFetch('/site-funds', {
          method: 'POST',
          token,
          body: {
            projectId,
            date: new Date().toISOString().slice(0, 10),
            custodian: session?.user.name ?? 'Site team',
            purpose: purpose.trim(),
            amountPaise,
          },
          schema: objectParser<unknown>(),
        });
        setMessage('Site fund request saved as a draft for office review.');
      }
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  if (!projectId)
    return (
      <Screen title={labels[task]}>
        <EmptyState
          icon="location-outline"
          title="Choose your site first"
          description="Select a project from the Today tab, then open this tool again."
        />
      </Screen>
    );
  return (
    <Screen title={labels[task]}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card>
          <AppText variant="small">
            Site actions save draft records for the office to review. Posting still follows the
            normal approval rules.
          </AppText>
        </Card>
        {loadError ? (
          <Card>
            <AppText variant="small" accessibilityRole="alert">
              {loadError}
            </AppText>
            <Button label="Retry" variant="outline" onPress={() => setLoadError(null)} />
          </Card>
        ) : null}
        {task !== 'voucher' && locations.length > 1 ? (
          <Card>
            <AppText variant="subheading">Choose a store</AppText>
            {locations.map((place) => (
              <Button
                key={place.id}
                label={place.name}
                variant={locationId === place.id ? 'primary' : 'outline'}
                onPress={() => setLocationId(place.id)}
              />
            ))}
          </Card>
        ) : null}
        {task !== 'voucher' && (
          <Card>
            <AppText variant="subheading">Choose an item</AppText>
            {task === 'receive'
              ? orderLines
                  .filter((line) => line.remainingQty !== '0')
                  .map((line) => (
                    <Button
                      key={line.lineId}
                      label={`${line.description} · ${line.remainingQty} ${line.unit} remaining · ${line.purchaseOrderNumber}`}
                      variant={lineId === line.lineId ? 'primary' : 'outline'}
                      onPress={() => chooseLine(line.lineId, line.remainingQty)}
                    />
                  ))
              : balances
                  .filter((line) => line.purchaseOrderLineId && Number(line.quantity) > 0)
                  .map((line) => (
                    <Button
                      key={line.purchaseOrderLineId!}
                      label={`${line.description} · ${line.quantity} ${line.unit} on hand`}
                      variant={lineId === line.purchaseOrderLineId ? 'primary' : 'outline'}
                      onPress={() => chooseLine(line.purchaseOrderLineId!, line.quantity)}
                    />
                  ))}
            {(task === 'receive' ? orderLines.length : balances.length) === 0 ? (
              <AppText variant="small">No available items were found for this site.</AppText>
            ) : null}
          </Card>
        )}
        {task !== 'voucher' && selectedLine && (
          <Card>
            <AppText variant="subheading">Quantity ({selectedLine.unit})</AppText>
            <TextInput
              value={quantity}
              onChangeText={setQuantity}
              keyboardType="decimal-pad"
              accessibilityLabel="Quantity"
              style={styles.input}
            />
          </Card>
        )}
        {task === 'issue' && (
          <Card>
            <Field label="Issued to" value={issuedTo} onChangeText={setIssuedTo} />
            <Field label="Purpose" value={purpose} onChangeText={setPurpose} />
          </Card>
        )}
        {task === 'voucher' && (
          <Card>
            <Field
              label="Amount (₹)"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
            />
            <Field label="Purpose" value={purpose} onChangeText={setPurpose} />
          </Card>
        )}
        <Button
          label={
            task === 'voucher'
              ? 'Save fund request'
              : task === 'receive'
                ? 'Save goods receipt'
                : 'Save material issue'
          }
          loading={busy}
          onPress={() => void submit()}
        />
        {message && (
          <AppText variant="small" accessibilityLiveRegion="polite">
            {message}
          </AppText>
        )}
      </ScrollView>
    </Screen>
  );
}

function Field({
  label,
  value,
  onChangeText,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  keyboardType?: 'default' | 'decimal-pad';
}) {
  return (
    <View style={styles.field}>
      <AppText variant="small">{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        style={styles.input}
        placeholder={label}
        placeholderTextColor={colors['muted-foreground']}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: space(3), paddingBottom: space(5) },
  field: { gap: space(2) },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    paddingHorizontal: space(3),
    color: colors.foreground,
    backgroundColor: colors.surface,
  },
});
