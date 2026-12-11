import { useState } from 'react';
import { toPaiseString, rupees, formatINR, fromPaiseString, toIsoDateInIndia } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { ErrorState } from '@/components/states';
import { ErrorList } from './shared';
import { useTdsSettings, useTdsSettingsMutation } from '@/data/tds';

export function TdsSettingsTab({ canEdit }: { canEdit: boolean }) {
  const q = useTdsSettings();
  const save = useTdsSettingsMutation();
  const [category, setCategory] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(() => toIsoDateInIndia(new Date()));
  const [sectionRef, setSectionRef] = useState('Demo rule');
  const [rate, setRate] = useState('');
  const [noPanRate, setNoPanRate] = useState('');
  const [threshold, setThreshold] = useState('');
  const [singleThreshold, setSingleThreshold] = useState('');
  const [note, setNote] = useState('');
  const [categoryEdits, setCategoryEdits] = useState<
    Record<string, { name: string; description: string; sortOrder: number }>
  >({});
  const categories = q.data ?? [];
  const chosen = categories.find((x) => x.key === category) ?? categories[0];
  const add = () => {
    if (!chosen) return;
    save.mutate({
      op: 'rate',
      value: {
        categoryKey: chosen.key,
        effectiveFrom,
        sectionRef,
        rateBp: Math.round(Number(rate) * 100),
        noPanRateBp: Math.round(Number(noPanRate) * 100),
        thresholdPaise: toPaiseString(rupees(threshold || '0')),
        singleTransactionThresholdPaise: toPaiseString(rupees(singleThreshold || '0')),
        note,
      },
    });
  };
  if (q.isError)
    return (
      <ErrorState
        title="Could not load TDS settings"
        description={q.error.message}
        onRetry={() => void q.refetch()}
      />
    );
  if (q.isPending) return <p className="text-sm text-muted-foreground">Loading TDS settings…</p>;
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Dated demo rules. Section references, rates and thresholds must be reviewed with the company
        CA before go-live. Historical settings stay fixed; add a future effective date to change
        them.
      </p>
      <div className="space-y-4">
        {categories.map((item) => (
          <section key={item.key} className="rounded-lg border border-border p-4">
            {(() => {
              const draft = categoryEdits[item.key] ?? {
                name: item.name,
                description: item.description ?? '',
                sortOrder: item.sortOrder,
              };
              return (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="font-medium">{draft.name}</h3>
                      <p className="text-xs text-muted-foreground">Key: {item.key}</p>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={item.active}
                        disabled={!canEdit || save.isPending}
                        onChange={(e) =>
                          save.mutate({
                            op: 'category',
                            key: item.key,
                            value: {
                              name: item.name,
                              description: item.description,
                              active: e.target.checked,
                              sortOrder: item.sortOrder,
                            },
                          })
                        }
                      />{' '}
                      Active for party assignment
                    </label>
                  </div>
                  {canEdit && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <FormField label="Category name">
                        <Input
                          value={draft.name}
                          maxLength={100}
                          onChange={(e) =>
                            setCategoryEdits((all) => ({
                              ...all,
                              [item.key]: { ...draft, name: e.target.value },
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="Description">
                        <Input
                          value={draft.description}
                          maxLength={500}
                          onChange={(e) =>
                            setCategoryEdits((all) => ({
                              ...all,
                              [item.key]: {
                                ...draft,
                                description: e.target.value,
                                name: draft.name,
                                sortOrder: draft.sortOrder,
                              },
                            }))
                          }
                        />
                      </FormField>
                      <FormField label="Display order">
                        <Input
                          type="number"
                          min="0"
                          max="10000"
                          value={draft.sortOrder}
                          onChange={(e) =>
                            setCategoryEdits((all) => ({
                              ...all,
                              [item.key]: { ...draft, sortOrder: Number(e.target.value) },
                            }))
                          }
                        />
                      </FormField>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={save.isPending || !draft.name.trim()}
                        onClick={() =>
                          save.mutate({
                            op: 'category',
                            key: item.key,
                            value: {
                              ...draft,
                              active: item.active,
                              description: draft.description || undefined,
                            },
                          })
                        }
                      >
                        Save category
                      </Button>
                    </div>
                  )}
                  <div className="mt-3 divide-y divide-border">
                    {item.rateVersions.map((r) => (
                      <div key={r.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                        <span>
                          {r.effectiveFrom} · {r.sectionRef}
                        </span>
                        <span>
                          {(r.rateBp / 100).toFixed(2)}% · threshold ₹
                          {formatINR(fromPaiseString(r.thresholdPaise))} · one payment{' '}
                          {formatINR(fromPaiseString(r.singleTransactionThresholdPaise))} · no PAN{' '}
                          {(r.noPanRateBp / 100).toFixed(2)}%
                        </span>
                        {r.future && canEdit && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={save.isPending}
                            onClick={() => save.mutate({ op: 'remove', id: r.id })}
                          >
                            Remove future
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </section>
        ))}
      </div>
      {canEdit && (
        <section className="space-y-4 rounded-lg border border-border p-4">
          <h3 className="font-medium">Add dated TDS rule</h3>
          <FormField label="Category">
            <select
              className="form-input"
              value={chosen?.key ?? ''}
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label="Effective from">
              <input
                className="form-input"
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
              />
            </FormField>
            <FormField label="Section or table reference">
              <input
                className="form-input"
                value={sectionRef}
                onChange={(e) => setSectionRef(e.target.value)}
              />
            </FormField>
            <FormField label="Rate (%)">
              <input
                className="form-input"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </FormField>
            <FormField label="No PAN rate (%)">
              <input
                className="form-input"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={noPanRate}
                onChange={(e) => setNoPanRate(e.target.value)}
              />
            </FormField>
            <FormField label="Annual threshold (₹)">
              <input
                className="form-input"
                type="number"
                min="0"
                step="0.01"
                required
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </FormField>
            <FormField label="Single transaction threshold (₹)">
              <input
                className="form-input"
                type="number"
                min="0"
                step="0.01"
                required
                value={singleThreshold}
                onChange={(e) => setSingleThreshold(e.target.value)}
              />
            </FormField>
          </div>
          <FormField label="Admin note">
            <input className="form-input" value={note} onChange={(e) => setNote(e.target.value)} />
          </FormField>
          {save.isError && <ErrorList error={save.error} />}
          <Button
            disabled={
              save.isPending || !chosen || !sectionRef.trim() || rate === '' || noPanRate === ''
            }
            onClick={add}
          >
            Add dated rule
          </Button>
        </section>
      )}
    </div>
  );
}
