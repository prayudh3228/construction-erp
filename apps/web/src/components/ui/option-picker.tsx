import { Check, ChevronsUpDown } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from './command';
import { Popover, PopoverContent, PopoverTrigger } from './popover';

export interface PickerOption {
  value: string;
  /** Main line, also read out when chosen. */
  label: string;
  /** Smaller second line. */
  description?: string | undefined;
  /** Extra words the search matches (GSTIN, city and so on). */
  keywords?: readonly (string | null | undefined)[];
}

/**
 * A searchable single choice for long lists (parties, groups). A button opens a list with a
 * search box; arrow keys move, Enter chooses, Esc closes. Works inside a form field: the field's
 * label is linked to the button through the `id` it passes.
 */
export function OptionPicker({
  options,
  value,
  onChange,
  placeholder = 'Choose…',
  searchPlaceholder = 'Search…',
  emptyText = 'Nothing matches that search.',
  clearLabel,
  disabled,
  loading,
  id,
  ...aria
}: {
  options: readonly PickerOption[];
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  /** When given, the list starts with this entry, which clears the choice. */
  clearLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.value === value);

  const choose = (next: string | null) => {
    setOpen(false);
    if (next !== value) onChange(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          disabled={disabled}
          aria-haspopup="listbox"
          className={cn(
            'h-9 w-full justify-between px-3 font-normal aria-invalid:border-danger',
            !selected && 'text-muted-foreground',
          )}
          {...aria}
        >
          <span className="truncate">
            {loading ? 'Loading…' : (selected?.label ?? placeholder)}
          </span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(26rem,calc(100vw-2rem))] p-0">
        <Command
          label={searchPlaceholder}
          filter={(itemValue, search, keywords) => {
            const hay = [itemValue, ...(keywords ?? [])].join(' ').toLowerCase();
            return search
              .toLowerCase()
              .split(/\s+/)
              .filter(Boolean)
              .every((w) => hay.includes(w))
              ? 1
              : 0;
          }}
        >
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            {clearLabel && (
              <PickerItem
                value="__none__"
                keywords={[]}
                selected={value === null}
                onSelect={() => choose(null)}
              >
                {clearLabel}
              </PickerItem>
            )}
            {options.map((o) => (
              <PickerItem
                key={o.value}
                value={`option:${o.value}`}
                keywords={[o.label, ...(o.keywords ?? [])].filter((k): k is string => !!k)}
                selected={o.value === value}
                onSelect={() => choose(o.value)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.description && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {o.description}
                    </span>
                  )}
                </span>
              </PickerItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function PickerItem({
  selected,
  children,
  ...props
}: {
  value: string;
  keywords: string[];
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <CommandItem {...props} aria-current={selected || undefined}>
      {children}
      {selected && <Check className="ml-auto size-4 shrink-0" aria-hidden />}
    </CommandItem>
  );
}
