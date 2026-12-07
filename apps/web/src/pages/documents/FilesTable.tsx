import { type DocumentSummary, formatFileSize } from '@erp/shared';
import { Download, FilePlus2, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { showInstant } from './common';

export interface FileActions {
  canEdit: boolean;
  canDelete: boolean;
  onOpen: (d: DocumentSummary) => void;
  onDownload: (d: DocumentSummary) => void;
  onRename: (d: DocumentSummary) => void;
  onNewVersion: (d: DocumentSummary) => void;
  onDelete: (d: DocumentSummary) => void;
  onRestore: (d: DocumentSummary) => void;
}

/** A plain table of files. In search and Deleted views it also names each file's folder. */
export function FilesTable({
  label,
  files,
  deleted,
  showFolder,
  folderName,
  actions,
}: {
  label: string;
  files: DocumentSummary[];
  deleted: boolean;
  showFolder: boolean;
  folderName: (id: string | null) => string;
  actions: FileActions;
}) {
  return (
    <div
      className="overflow-x-auto rounded-lg border border-border"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{label}</caption>
        <thead className="bg-surface-muted text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">
              Title
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              File name
            </th>
            {showFolder && (
              <th scope="col" className="px-3 py-2 font-medium">
                Folder
              </th>
            )}
            <th scope="col" className="px-3 py-2 font-medium">
              Version
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Size
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {deleted ? 'Deleted by' : 'Uploaded by'}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {deleted ? 'Deleted on' : 'Date'}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {files.map((d) => (
            <tr key={d.id} className="align-top">
              <td className="px-3 py-2">
                <button
                  type="button"
                  className="text-left font-medium text-primary underline-offset-4 hover:underline"
                  aria-label={`Details of ${d.title}`}
                  onClick={() => actions.onOpen(d)}
                >
                  {d.title}
                </button>
              </td>
              <td className="px-3 py-2 break-all">{d.current.fileName}</td>
              {showFolder && <td className="px-3 py-2">{folderName(d.folderId)}</td>}
              <td className="tabular px-3 py-2">v{d.current.versionNo}</td>
              <td className="px-3 py-2 whitespace-nowrap">{formatFileSize(d.current.sizeBytes)}</td>
              <td className="px-3 py-2">
                {(deleted ? d.deletedByName : d.current.uploadedByName) ?? '—'}
              </td>
              <td className="tabular px-3 py-2 whitespace-nowrap">
                {showInstant(deleted ? d.deletedAt : d.current.uploadedAt)}
              </td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap justify-end gap-1">
                  {deleted ? (
                    actions.canDelete && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Restore ${d.title}`}
                        onClick={() => actions.onRestore(d)}
                      >
                        <RotateCcw aria-hidden />
                        Restore
                      </Button>
                    )
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Download ${d.title}`}
                        onClick={() => actions.onDownload(d)}
                      >
                        <Download aria-hidden />
                        Download
                      </Button>
                      {actions.canEdit && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`New version of ${d.title}`}
                            onClick={() => actions.onNewVersion(d)}
                          >
                            <FilePlus2 aria-hidden />
                            New version
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Rename or move ${d.title}`}
                            onClick={() => actions.onRename(d)}
                          >
                            <Pencil aria-hidden />
                            Rename
                          </Button>
                        </>
                      )}
                      {actions.canDelete && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${d.title}`}
                          onClick={() => actions.onDelete(d)}
                        >
                          <Trash2 aria-hidden />
                          Delete
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
