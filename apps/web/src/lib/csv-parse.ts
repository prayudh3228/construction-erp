/**
 * A small CSV reader (RFC 4180): comma separated, double quotes around cells that hold commas,
 * quotes or line breaks, "" for a quote inside quotes, CRLF, LF or CR line ends, and an optional
 * byte-order mark at the start (Excel adds one). Returns rows of cells as text. A final line
 * break does not make an extra empty row. A quote that is never closed takes the rest of the
 * text as that cell, so a damaged file still shows what it has.
 */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let started = false; // anything seen on this line, so a blank final line adds no row

  const endCell = () => {
    row.push(cell);
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
    started = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
      started = true;
    } else if (ch === ',') {
      started = true;
      endCell();
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      started = true;
      cell += ch;
    }
  }
  if (started || cell !== '' || row.length > 0) endRow();
  return rows;
}
