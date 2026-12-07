import { type FolderNode } from '@erp/shared';
import { Folder, FolderOpen } from 'lucide-react';
import { cn } from '@/lib/cn';

/** The project's folders as an indented list; each shows how many files it holds. */
export function FolderTree({
  nodes,
  selectedId,
  onSelect,
}: {
  nodes: FolderNode[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul className="space-y-0.5">
      {nodes.map((n) => {
        const selected = n.id === selectedId;
        return (
          <li key={n.id}>
            <button
              type="button"
              aria-current={selected ? 'true' : undefined}
              onClick={() => onSelect(n.id)}
              style={{ paddingLeft: `${0.5 + (n.depth - 1) * 1}rem` }}
              className={cn(
                'flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm hover:bg-surface-muted [&_svg]:size-4 [&_svg]:shrink-0',
                selected && 'bg-accent font-medium text-accent-foreground',
              )}
            >
              {selected ? <FolderOpen aria-hidden /> : <Folder aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{n.name}</span>
              <span className="tabular text-xs text-muted-foreground">
                <span className="sr-only">Files: </span>
                {n.documentCount}
              </span>
            </button>
            {n.children.length > 0 && (
              <FolderTree nodes={n.children} selectedId={selectedId} onSelect={onSelect} />
            )}
          </li>
        );
      })}
    </ul>
  );
}
