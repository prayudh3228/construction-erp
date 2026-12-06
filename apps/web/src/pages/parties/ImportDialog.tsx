import { type PartyImportResult, type PartyImportStatus } from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { saveBlob } from '@/api/download';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { invalidatePartyData, partiesClient } from '@/data/parties';
import {
  ImportFileError,
  partyImportTemplateCsv,
  prepareImport,
  readSheetFromFile,
} from '@/lib/party-import-file';
import { ErrorList, ProblemList, errorText } from '../settings/shared';

type ImportRows = Parameters<ReturnType<typeof partiesClient>['importParties']>[0]['rows'];

const STATUS: Record<PartyImportStatus, { label: string; tone: BadgeTone }> = {
  ready: { label: 'Ready', tone: 'success' },
  error: { label: 'Error', tone: 'danger' },
  duplicate: { label: 'Possible duplicate', tone: 'warning' },
  created: { label: 'Created', tone: 'success' },
  skipped: { label: 'Skipped', tone: 'neutral' },
};

/**
 * Import parties from Excel or CSV: choose the file, check it (nothing is saved), look at the
 * report, tick the possible duplicates that are really new parties, then import. Any error in
 * the file blocks the import: fix the file and choose it again.
 */
/** A little under the API's 2 MB limit for /api/parties/import, leaving room for the rest. */
const IMPORT_MAX_BYTES = 1_900_000;

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<ImportRows>([]);
  const [fileName, setFileName] = useState('');
  const [fileProblems, setFileProblems] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [report, setReport] = useState<PartyImportResult | null>(null);
  const [accepted, setAccepted] = useState<ReadonlySet<number>>(new Set());
  // Lets a person choose the same file again after fixing it (the input's value is cleared).
  const [inputKey, setInputKey] = useState(0);

  const check = useMutation({
    mutationFn: (r: ImportRows) => partiesClient().importParties({ rows: r, dryRun: true }),
    onSuccess: (result) => {
      setReport(result);
      setAccepted(new Set());
    },
  });
  const run = useMutation({
    mutationFn: () =>
      partiesClient().importParties({
        rows,
        dryRun: false,
        acceptDuplicateLines: [...accepted],
      }),
    onSuccess: async (result) => {
      setReport(result);
      await invalidatePartyData(queryClient);
      toast.success(`${result.created} ${result.created === 1 ? 'party' : 'parties'} imported.`);
    },
  });

  const clear = () => {
    setRows([]);
    setFileName('');
    setFileProblems([]);
    setReport(null);
    setAccepted(new Set());
    check.reset();
    run.reset();
  };
  const reset = () => {
    clear();
    setInputKey((k) => k + 1);
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    clear();
    setFileName(file.name);
    setReading(true);
    try {
      const prepared = prepareImport(await readSheetFromFile(file));
      if (!prepared.ok) {
        setFileProblems(prepared.problems);
        return;
      }
      // The server takes at most 2 MB per import; say so before sending a bigger file.
      if (new Blob([JSON.stringify({ rows: prepared.rows })]).size > IMPORT_MAX_BYTES) {
        setFileProblems([
          'This file is too large to import in one go. Split it into smaller files.',
        ]);
        return;
      }
      setRows(prepared.rows);
      check.mutate(prepared.rows);
    } catch (e) {
      setFileProblems([e instanceof ImportFileError ? e.message : errorText(e)]);
    } finally {
      setReading(false);
    }
  };

  const downloadTemplate = () =>
    saveBlob(
      new Blob([partyImportTemplateCsv()], { type: 'text/csv;charset=utf-8' }),
      'party-import-template.csv',
    );

  const finished = report !== null && !report.dryRun;
  const checking = report !== null && report.dryRun;
  const importCount = checking ? report.ready + accepted.size : 0;
  const hasErrors = checking && report.errors > 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogTitle>Import parties</DialogTitle>
        <DialogDescription>
          Choose an Excel (.xlsx) or CSV file. It is checked first and nothing is saved until you
          confirm. Use the template for the right columns.
        </DialogDescription>

        {!finished && (
          <div className="space-y-3">
            <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
              <FormField
                label="Party file"
                hint="Needs the columns Tally ledger name, Legal name and Group. Up to 500 rows."
              >
                <Input
                  key={inputKey}
                  type="file"
                  accept=".xlsx,.csv"
                  // One file at a time: a second choice while the first is checked would mix reports.
                  disabled={run.isPending || check.isPending || reading}
                  onChange={(e) => void choose(e.target.files?.[0])}
                />
              </FormField>
              <Button variant="outline" onClick={downloadTemplate}>
                <Download aria-hidden />
                Download template
              </Button>
            </div>
            {reading || check.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">
                Checking {fileName}…
              </p>
            ) : null}
            <ProblemList problems={fileProblems} />
            <ErrorList error={check.error} />
          </div>
        )}

        {checking && (
          <div className="space-y-3">
            <p className="text-sm" role="status">
              {fileName}: {report.rows.length} {report.rows.length === 1 ? 'row' : 'rows'} checked.{' '}
              {report.ready} ready, {report.duplicates} possible{' '}
              {report.duplicates === 1 ? 'duplicate' : 'duplicates'}, {report.errors}{' '}
              {report.errors === 1 ? 'error' : 'errors'}.
            </p>
            <ReportTable
              report={report}
              accepted={accepted}
              onAccept={(line, on) =>
                setAccepted((s) => {
                  const next = new Set(s);
                  if (on) next.add(line);
                  else next.delete(line);
                  return next;
                })
              }
            />
            {hasErrors && (
              <p role="alert" className="text-sm text-danger">
                Fix the errors in the file and choose it again.
              </p>
            )}
            <ErrorList error={run.error} />
          </div>
        )}

        {finished && (
          <div className="space-y-3">
            <p className="text-sm" role="status">
              {report.created} {report.created === 1 ? 'party' : 'parties'} created,{' '}
              {report.skipped} skipped.
            </p>
            <ReportTable report={report} />
          </div>
        )}

        <DialogFooter>
          {finished ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              {(checking || fileProblems.length > 0) && (
                <Button variant="outline" onClick={reset}>
                  Choose another file
                </Button>
              )}
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              {checking && (
                <Button
                  disabled={hasErrors || importCount === 0}
                  loading={run.isPending}
                  onClick={() => run.mutate()}
                >
                  {`Import ${importCount} ${importCount === 1 ? 'party' : 'parties'}`}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReportTable({
  report,
  accepted,
  onAccept,
}: {
  report: PartyImportResult;
  accepted?: ReadonlySet<number>;
  onAccept?: (line: number, on: boolean) => void;
}) {
  return (
    <div
      className="max-h-96 overflow-auto rounded-lg border border-border"
      tabIndex={0}
      role="region"
      aria-label="Import report"
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Import report, one row per line of the file</caption>
        <thead className="sticky top-0 bg-surface-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Line
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Tally name
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Notes
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {report.rows.map((r) => {
            const s = STATUS[r.status];
            const notes = [...r.errors, ...r.duplicates];
            return (
              <tr key={r.line} className="align-top">
                <td className="tabular px-3 py-2">{r.line}</td>
                <td className="px-3 py-2">{r.tallyName || '—'}</td>
                <td className="px-3 py-2">
                  <Badge tone={s.tone}>{s.label}</Badge>
                </td>
                <td className="px-3 py-2">
                  {notes.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4">
                      {r.errors.map((n) => (
                        <li key={n} className="text-danger">
                          {n}
                        </li>
                      ))}
                      {r.duplicates.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  )}
                  {r.status === 'duplicate' && onAccept && (
                    <div className="mt-1 flex items-center gap-2">
                      <Checkbox
                        id={`accept-${r.line}`}
                        checked={accepted?.has(r.line) ?? false}
                        onCheckedChange={(c) => onAccept(r.line, c === true)}
                      />
                      <label htmlFor={`accept-${r.line}`} className="text-sm">
                        Import anyway
                        <span className="sr-only"> (line {r.line})</span>
                      </label>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
