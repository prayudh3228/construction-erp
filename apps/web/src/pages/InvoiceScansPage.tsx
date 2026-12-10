import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createWorker } from 'tesseract.js';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  OCR_LANGUAGES,
  formatINR,
  fromPaiseString,
  toIsoDateInIndia,
  rupees,
  type InvoiceScanView,
} from '@erp/shared';
import { useSession } from '@/app/auth';
import { usePageTitle } from '@/app/page-title';
import { useProjectScope } from '@/app/shell/use-project-scope';
import { PageHeader } from '@/components/page-header';
import { EmptyState, ErrorState, LoadingState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { useProjects } from '@/data/projects';
import { documentsClient } from '@/data/documents';
import { invoiceScansClient } from '@/data/invoice-scans';
import { useBillMatchOptions } from '@/data/accounts';
import { useGstRates } from '@/data/purchase-orders';
import { gstRatesOn } from '@erp/shared';
import {
  useCreateInvoiceScan,
  useInvoiceScanLanguage,
  useInvoiceScans,
  useMakeScanBillDraft,
  useReviewInvoiceScan,
  useUploadInvoiceFile,
} from '@/data/invoice-scans';

const today = () => toIsoDateInIndia(new Date());
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const money = (value: string) => formatINR(fromPaiseString(value));
function parseDate(text: string): string | undefined {
  const found = text.match(
    /(?:invoice\s*)?date\s*[:#-]?\s*(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/i,
  );
  if (!found) return undefined;
  const day = Number(found[1]),
    month = Number(found[2]),
    raw = Number(found[3]),
    year = raw < 100 ? 2000 + raw : raw;
  if (year < 2000 || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : undefined;
}
function parseInvoiceNumber(text: string): string | undefined {
  return text
    .match(/(?:invoice\s*(?:no\.?|number|#)|inv\.?\s*#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\/-]{2,})/i)?.[1]
    ?.slice(0, 80);
}
function parseTotal(text: string): string | undefined {
  const found = text.match(
    /(?:grand\s*total|invoice\s*total|total\s*amount|net\s*payable)\s*[:#-]?\s*(?:₹|rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)/i,
  );
  if (!found) return undefined;
  try {
    return rupees(found[1]!.replaceAll(',', '')).toString();
  } catch {
    return undefined;
  }
}
async function recognizeInvoice(
  file: File,
  language: string,
  onProgress: (message: string) => void,
): Promise<string> {
  const worker = await createWorker(language, 1, {
    logger: (m) => {
      if (m.status) onProgress(m.status);
    },
  });
  try {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) return (await worker.recognize(file)).data.text;
    onProgress('Reading scanned PDF…');
    const loadingTask = pdfjsLib.getDocument({ data: await file.arrayBuffer() });
    try {
      const pdf = await loadingTask.promise;
      if (pdf.numPages > 20)
        throw new Error('The invoice PDF has more than 20 pages. Split it into smaller scans.');
      const chunks: string[] = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        onProgress(`Reading PDF page ${pageNumber} of ${pdf.numPages}…`);
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.7 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport }).promise;
        chunks.push((await worker.recognize(canvas)).data.text);
        page.cleanup();
        canvas.width = 0;
        canvas.height = 0;
      }
      return chunks.join('\n\n');
    } finally {
      await loadingTask.destroy();
    }
  } finally {
    await worker.terminate();
  }
}

export function InvoiceScansPage() {
  usePageTitle('Invoice scan');
  const session = useSession();
  const { scope } = useProjectScope();
  const canView = session?.can('bills_payments', 'view') ?? false;
  const canCreate = session?.can('bills_payments', 'create') ?? false;
  const canEdit = session?.can('bills_payments', 'edit') ?? false;
  const projects = useProjects();
  const projectId = scope.kind === 'project' ? scope.projectId : undefined;
  const scans = useInvoiceScans(projectId, canView);
  const settings = useInvoiceScanLanguage(canCreate);
  const createScan = useCreateInvoiceScan();
  const upload = useUploadInvoiceFile();
  const reviewScan = useReviewInvoiceScan();
  const toBill = useMakeScanBillDraft();
  const [captureProject, setCaptureProject] = useState(projectId ?? '');
  const [folderId, setFolderId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState('');
  const [captureError, setCaptureError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const selected = scans.data?.find((s) => s.id === selectedId);
  const [vendorId, setVendorId] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today());
  const [dueDate, setDueDate] = useState(today());
  const [description, setDescription] = useState('Scanned supplier invoice');
  const [taxableRupees, setTaxableRupees] = useState('');
  const [gstRate, setGstRate] = useState(0);
  const [reason, setReason] = useState('');
  const folders = useQuery({
    queryKey: ['invoice-scans', 'folders', captureProject],
    queryFn: () => invoiceScansClient.folders(captureProject),
    enabled: !!captureProject,
  });
  const options = useBillMatchOptions(selected?.projectId, !!selected && canEdit);
  const rates = useGstRates(canCreate);
  const rateChoices = useMemo(
    () => (rates.data ? (gstRatesOn(rates.data, invoiceDate) ?? []) : []),
    [rates.data, invoiceDate],
  );
  const activeFolders = folders.data ?? [];
  const startReview = (scan: InvoiceScanView) => {
    setSelectedId(scan.id);
    setVendorId(scan.review?.vendorId ?? '');
    setInvoiceNo(scan.review?.supplierInvoiceNumber ?? scan.suggestedInvoiceNumber ?? '');
    const d = scan.review?.invoiceDate ?? scan.suggestedInvoiceDate ?? today();
    setInvoiceDate(d);
    setDueDate(scan.review?.dueDate ?? d);
    setDescription(scan.review?.description ?? 'Scanned supplier invoice');
    setTaxableRupees(
      scan.review?.taxablePaise
        ? `${BigInt(scan.review.taxablePaise) / 100n}.${(BigInt(scan.review.taxablePaise) % 100n).toString().padStart(2, '0')}`
        : '',
    );
    setGstRate(scan.review?.gstRateBp ?? 0);
    setReason(scan.review?.nonPoReason ?? '');
  };
  const capture = async () => {
    if (!file || !captureProject || !folderId || !settings.data) return;
    setCaptureError('');
    try {
      setProgress(
        `Loading ${OCR_LANGUAGES.find((l) => l.key === settings.data.language)?.label ?? 'OCR'} language data…`,
      );
      const text = await recognizeInvoice(file, settings.data.language, setProgress);
      setProgress('Saving original invoice to project documents…');
      const document = await upload.mutateAsync({ projectId: captureProject, folderId, file });
      setProgress('Adding the extracted fields to the review queue…');
      const scan = await createScan.mutateAsync({
        projectId: captureProject,
        documentId: document.id,
        extractedText: text,
        suggestedInvoiceNumber: parseInvoiceNumber(text),
        suggestedInvoiceDate: parseDate(text),
        suggestedTotalPaise: parseTotal(text),
      });
      setFile(null);
      setProgress('');
      startReview(scan);
    } catch (error) {
      setProgress('');
      setCaptureError(
        error instanceof Error
          ? error.message
          : 'OCR or upload failed. Check your connection, then retry.',
      );
    }
  };
  if (!canView)
    return (
      <EmptyState
        title="Invoice scan is not available to your role"
        description="Ask an administrator if you need access."
      />
    );
  if (scans.isLoading || projects.isLoading) return <LoadingState label="Loading invoice scans…" />;
  if (scans.isError)
    return <ErrorState title="Could not load invoice scans" onRetry={() => void scans.refetch()} />;
  const saveReview = () => {
    if (!selected || !vendorId || !invoiceNo || !taxableRupees) return;
    try {
      reviewScan.mutate({
        id: selected.id,
        expectedUpdatedAt: selected.updatedAt,
        values: {
          vendorId,
          supplierInvoiceNumber: invoiceNo,
          invoiceDate,
          dueDate,
          description,
          unit: 'invoice',
          taxablePaise: rupees(taxableRupees).toString(),
          gstRateBp: gstRate,
          nonPoReason: reason,
        },
      });
    } catch {
      /* invalid rupee value stays in the editor for correction */
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Invoice scan"
        description="Capture a supplier invoice image, extract draft text in your browser, and review it before creating a bill draft."
      />
      {canCreate && (
        <section className="space-y-3 rounded-lg border p-4">
          <h2 className="text-lg font-semibold">Capture invoice image</h2>
          <p className="text-sm text-muted-foreground">
            OCR runs in your browser. The original image is saved in the selected project’s document
            folder. OCR output must be checked before use.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              Project
              <NativeSelect
                value={captureProject}
                disabled={scope.kind === 'project'}
                onChange={(e) => {
                  setCaptureProject(e.target.value);
                  setFolderId('');
                }}
              >
                <option value="">Choose project</option>
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Document folder
              <NativeSelect value={folderId} onChange={(e) => setFolderId(e.target.value)}>
                <option value="">Choose folder</option>
                {activeFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Invoice scan (PDF or image)
              <Input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp,image/tiff,.pdf,.png,.jpg,.jpeg,.webp,.tif,.tiff"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>
          <Button
            type="button"
            disabled={
              !file ||
              !folderId ||
              !captureProject ||
              upload.isPending ||
              createScan.isPending ||
              !!progress
            }
            onClick={() => void capture()}
          >
            {progress || 'Scan and save for review'}
          </Button>
          {(upload.isError || createScan.isError || captureError) && (
            <p role="alert" className="text-sm text-destructive">
              {captureError ||
                'The invoice could not be saved. Check file type, size and folder, then retry.'}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            The first scan may download OCR code and the selected language model from jsDelivr. The
            invoice PDF/image itself stays in the browser for OCR.
          </p>
        </section>
      )}
      {selected && canEdit && selected.status !== 'converted' && (
        <section className="space-y-3 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Review {selected.fileName}</h2>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  void documentsClient().download(
                    selected.documentId,
                    selected.fileName,
                    selected.sourceVersionNo,
                  )
                }
              >
                Download original
              </Button>
              <Button variant="outline" onClick={() => setSelectedId('')}>
                Close
              </Button>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            Fields below are unverified suggestions. Compare them with the original invoice before
            saving. Tax is recalculated when the bill draft is created.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              Vendor
              <NativeSelect value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                <option value="">Choose active vendor</option>
                {(options.data?.vendors ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm">
              Supplier invoice number
              <Input
                value={invoiceNo}
                onChange={(e) => setInvoiceNo(e.target.value)}
                maxLength={80}
              />
            </label>
            <label className="space-y-1 text-sm">
              Invoice date
              <Input
                type="date"
                value={invoiceDate}
                onChange={(e) => {
                  setInvoiceDate(e.target.value);
                  setGstRate(0);
                }}
              />
            </label>
            <label className="space-y-1 text-sm">
              Due date
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
            <label className="space-y-1 text-sm">
              Line description
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={300}
              />
            </label>
            <label className="space-y-1 text-sm">
              Taxable amount (₹)
              <Input
                inputMode="decimal"
                value={taxableRupees}
                onChange={(e) => setTaxableRupees(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-sm">
              GST rate
              <NativeSelect value={gstRate} onChange={(e) => setGstRate(Number(e.target.value))}>
                <option value={0}>0%</option>
                {rateChoices
                  .filter((bp) => bp > 0)
                  .map((bp) => (
                    <option key={bp} value={bp}>
                      {(bp / 100).toFixed(2).replace(/\.00$/, '')}%
                    </option>
                  ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-sm sm:col-span-2">
              Non-PO business reason
              <Input
                placeholder="Explain why this invoice has no purchase order"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
              />
            </label>
          </div>
          {selected.suggestedTotalPaise && (
            <p className="text-sm">
              OCR total suggestion: {money(selected.suggestedTotalPaise)} (compare to the invoice;
              taxable amount is entered separately)
            </p>
          )}
          <details>
            <summary className="cursor-pointer text-sm">Show extracted text</summary>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">
              {selected.extractedText ||
                'No text was recognized. You can still review and enter invoice details manually.'}
            </pre>
          </details>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={
                reviewScan.isPending ||
                !vendorId ||
                !invoiceNo ||
                !taxableRupees ||
                !reason.trim() ||
                invoiceDate > dueDate
              }
              onClick={saveReview}
            >
              {reviewScan.isPending ? 'Saving…' : 'Save reviewed fields'}
            </Button>
            {selected.status === 'reviewed' && (
              <Button
                type="button"
                disabled={toBill.isPending}
                onClick={() =>
                  toBill.mutate({ id: selected.id, expectedUpdatedAt: selected.updatedAt })
                }
              >
                {toBill.isPending ? 'Creating…' : 'Create vendor bill draft'}
              </Button>
            )}
          </div>
          {(reviewScan.isError || toBill.isError) && (
            <p role="alert" className="text-sm text-destructive">
              Could not save this action. Check the vendor, dated GST rate and duplicate invoice
              number.
            </p>
          )}
        </section>
      )}
      <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Review queue</h2>
        {(scans.data ?? []).length === 0 ? (
          <EmptyState
            title="No invoice scans yet"
            description="Capture an invoice image to add it to this project’s review queue."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="p-2">Project</th>
                  <th className="p-2">File</th>
                  <th className="p-2">Invoice number</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {scans.data?.map((scan) => (
                  <tr key={scan.id} className="border-t">
                    <td className="p-2">{scan.projectCode}</td>
                    <td className="p-2">{scan.fileName}</td>
                    <td className="p-2">
                      {scan.review?.supplierInvoiceNumber ?? scan.suggestedInvoiceNumber ?? '—'}
                    </td>
                    <td className="p-2">{scan.status}</td>
                    <td className="p-2">
                      {scan.status === 'converted' ? (
                        <span>Bill {scan.billNumber ?? 'draft'} created</span>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => startReview(scan)}>
                          Review
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
