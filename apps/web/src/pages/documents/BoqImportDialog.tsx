import {
  BOQ_MAX_ROWS,
  type BoqImportResult,
  type BoqRowStatus,
  type BoqSummary,
  type Paise,
  boqHeaderProblems,
  boqRevisionLabel,
  boqRowsFromSheet,
  fromPaiseString,
} from '@erp/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { saveBlob } from '@/api/download';
import { Money } from '@/components/format';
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
import { Input, NativeSelect } from '@/components/ui/input';
import { toast } from '@/components/ui/toaster';
import { boqClient, invalidateBoqs } from '@/data/documents';
import {
  type BoqSheet,
  boqImportTemplateCsv,
  firstBoqSheet,
  readBoqFile,
} from '@/lib/boq-import-file';
import { ImportFileError } from '@/lib/party-import-file';
import { ErrorList, ProblemList, errorText } from '../settings/shared';
import { quantityShown } from './common';

const STATUS: Record<BoqRowStatus, { label: string; tone: BadgeTone }> = {
  item: { label: 'Item', tone: 'success' },
  heading: { label: 'Heading', tone: 'info' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  error: { label: 'Error', tone: 'danger' },
};

type ImportRows = Parameters<ReturnType<typeof boqClient>['importRows']>[0]['rows'];

/**
 * Import a BOQ from Excel or CSV: choose the file (and the sheet), check it (nothing is saved),
 * read the report, then import. Any error blocks the import. The lines go into a new draft
 * revision, or replace the lines of the project's open draft.
 */
export function BoqImportDialog({
  projectId,
  boqs,
  canImportRates,
  onClose,
  onImported,
}: {
  projectId: string;
  boqs: BoqSummary[];
  /** tender_pricing CREATE: the file may carry Rate and Amount columns. */
  canImportRates: boolean;
  onClose: () => void;
  onImported: (boq: BoqSummary) => void;
}) {
  const queryClient = useQueryClient();
  const draft = boqs.find((b) => b.status === 'draft') ?? null;
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<BoqSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [replace, setReplace] = useState(true);
  const [fileProblems, setFileProblems] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [rows, setRows] = useState<ImportRows>([]);
  const [report, setReport] = useState<BoqImportResult | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const request = (r: ImportRows, replaceDraft: boolean, dryRun: boolean, name: string) => ({
    projectId,
    rows: r,
    dryRun,
    sourceFileName: name,
    ...(draft && replaceDraft ? { boqId: draft.id, expectedUpdatedAt: draft.updatedAt } : {}),
  });

  const check = useMutation({
    mutationFn: (v: { rows: ImportRows; replace: boolean; name: string }) =>
      boqClient().importRows(request(v.rows, v.replace, true, v.name)),
    onSuccess: setReport,
  });
  const run = useMutation({
    mutationFn: () => boqClient().importRows(request(rows, replace, false, fileName)),
    onSuccess: async (result) => {
      await invalidateBoqs(queryClient);
      if (result.boq) {
        toast.success(
          `${boqRevisionLabel(result.boq.revision)} saved as a draft with ${result.items} items and ${result.headings} headings.`,
        );
        onImported(result.boq);
      }
      onClose();
    },
  });

  /** Reads one sheet, shows what is wrong with it, or sends it for the dry run. */
  const prepare = (
    all: readonly BoqSheet[],
    index: number,
    replaceDraft: boolean,
    name: string = fileName,
  ) => {
    check.reset();
    run.reset();
    setReport(null);
    setRows([]);
    const sheet = all[index];
    if (!sheet) return;
    const parsed = boqRowsFromSheet(sheet.cells);
    const problems = boqHeaderProblems(parsed.header);
    if (problems.length === 0 && parsed.rows.length === 0) {
      problems.push('The sheet has no lines to import.');
    }
    if (parsed.rows.length > BOQ_MAX_ROWS) {
      problems.push(`Import at most ${BOQ_MAX_ROWS} lines at a time; split the file.`);
    }
    setFileProblems(problems);
    if (problems.length > 0) return;
    setRows(parsed.rows);
    check.mutate({ rows: parsed.rows, replace: replaceDraft, name });
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setSheets([]);
    setFileProblems([]);
    setReport(null);
    setRows([]);
    check.reset();
    run.reset();
    setFileName(file.name);
    setReading(true);
    try {
      const all = await readBoqFile(file);
      const index = firstBoqSheet(all);
      setSheets(all);
      setSheetIndex(index);
      prepare(all, index, replace, file.name);
    } catch (e) {
      setFileProblems([e instanceof ImportFileError ? e.message : errorText(e)]);
    } finally {
      setReading(false);
    }
  };

  const reset = () => {
    setSheets([]);
    setFileName('');
    setFileProblems([]);
    setReport(null);
    setRows([]);
    check.reset();
    run.reset();
    setInputKey((k) => k + 1);
  };

  const downloadTemplate = () =>
    saveBlob(
      new Blob([boqImportTemplateCsv()], { type: 'text/csv;charset=utf-8' }),
      'boq-import-template.csv',
    );

  const busy = reading || check.isPending;
  const hasErrors = report !== null && report.errors > 0;
  const lineCount = report ? report.items + report.headings : 0;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogTitle>Import BOQ from Excel</DialogTitle>
        <DialogDescription>
          Choose an Excel (.xlsx) or CSV file. It is checked first and nothing is saved until you
          confirm. Use the template for the right columns.
        </DialogDescription>

        {!canImportRates && (
          <p className="rounded-md border border-border bg-surface-muted p-3 text-sm">
            You may not import tender pricing, so the file must not have Rate or Amount columns.
            Lines with a rate are refused.
          </p>
        )}

        <div className="space-y-3">
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
            <FormField
              label="BOQ file"
              hint={`Needs Description, Unit and Quantity columns. Up to ${BOQ_MAX_ROWS} lines.`}
            >
              <Input
                key={inputKey}
                type="file"
                accept=".xlsx,.csv"
                disabled={busy || run.isPending}
                onChange={(e) => void choose(e.target.files?.[0])}
              />
            </FormField>
            <Button variant="outline" onClick={downloadTemplate}>
              <Download aria-hidden />
              Download template
            </Button>
          </div>

          {sheets.length > 1 && (
            <FormField label="Sheet" hint="The first sheet with a header row is chosen for you.">
              <NativeSelect
                value={String(sheetIndex)}
                disabled={busy || run.isPending}
                onChange={(e) => {
                  const index = Number(e.target.value);
                  setSheetIndex(index);
                  prepare(sheets, index, replace);
                }}
              >
                {sheets.map((s, i) => (
                  <option key={`${s.name}-${i}`} value={i}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          )}

          {draft && sheets.length > 0 && (
            <div className="flex items-center gap-2">
              <Checkbox
                id="boq-replace-draft"
                checked={replace}
                disabled={busy || run.isPending}
                onCheckedChange={(c) => {
                  const next = c === true;
                  setReplace(next);
                  prepare(sheets, sheetIndex, next);
                }}
              />
              <label htmlFor="boq-replace-draft" className="text-sm">
                Replace the lines of draft {boqRevisionLabel(draft.revision)}
              </label>
            </div>
          )}
          {draft && sheets.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Draft {boqRevisionLabel(draft.revision)} is open. You can replace its lines with this
              file.
            </p>
          )}

          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              Checking {fileName}…
            </p>
          )}
          <ProblemList problems={fileProblems} />
          <ErrorList error={check.error} />
        </div>

        {report && (
          <div className="space-y-3">
            <p className="text-sm" role="status">
              {fileName}: {report.rows.length} {report.rows.length === 1 ? 'line' : 'lines'}{' '}
              checked. {report.items} {report.items === 1 ? 'item' : 'items'}, {report.headings}{' '}
              {report.headings === 1 ? 'heading' : 'headings'}, {report.skipped} skipped,{' '}
              {report.errors} {report.errors === 1 ? 'error' : 'errors'}, {report.warnings}{' '}
              {report.warnings === 1 ? 'warning' : 'warnings'}.
              {report.total !== null && (
                <>
                  {' '}
                  Total in the file: <Money value={fromPaiseString(report.total) as Paise} />.
                </>
              )}
            </p>
            <ReportTable report={report} />
            {hasErrors && (
              <p role="alert" className="text-sm text-danger">
                Fix the errors in the file and choose it again.
              </p>
            )}
            <ErrorList error={run.error} />
          </div>
        )}

        <DialogFooter>
          {(report || fileProblems.length > 0) && (
            <Button variant="outline" onClick={reset}>
              Choose another file
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {report && !hasErrors && (
            <Button disabled={lineCount === 0} loading={run.isPending} onClick={() => run.mutate()}>
              {draft && replace
                ? `Replace draft ${boqRevisionLabel(draft.revision)}`
                : `Import ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReportTable({ report }: { report: BoqImportResult }) {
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
            {['Line', 'Status', 'Item no', 'Description', 'Unit', 'Quantity', 'Notes'].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {report.rows.map((r) => {
            const s = STATUS[r.status];
            return (
              <tr key={r.line} className="align-top">
                <td className="tabular px-3 py-2">{r.line}</td>
                <td className="px-3 py-2">
                  <Badge tone={s.tone}>{s.label}</Badge>
                </td>
                <td className="px-3 py-2">{r.itemRef ?? ''}</td>
                <td className="px-3 py-2">{r.description || '—'}</td>
                <td className="px-3 py-2">{r.unit ?? ''}</td>
                <td className="tabular px-3 py-2">{quantityShown(r.quantity)}</td>
                <td className="px-3 py-2">
                  {(r.errors.length > 0 || r.warnings.length > 0) && (
                    <ul className="list-disc space-y-0.5 pl-4">
                      {r.errors.map((n) => (
                        <li key={n} className="text-danger">
                          {n}
                        </li>
                      ))}
                      {r.warnings.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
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
