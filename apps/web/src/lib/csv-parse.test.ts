import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv-parse';

describe('parseCsv', () => {
  it('reads plain rows and cells', () => {
    expect(parseCsv('a,b,c\n1,2,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('keeps commas, line breaks and escaped quotes inside quoted cells', () => {
    expect(parseCsv('name,note\n"Sharma, Sons","He said ""hi""\nthen left"')).toEqual([
      ['name', 'note'],
      ['Sharma, Sons', 'He said "hi"\nthen left'],
    ]);
  });

  it('accepts CRLF, LF and CR line ends and ignores a final line break', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a\n1\n')).toEqual([['a'], ['1']]);
    expect(parseCsv('a\r1\r')).toEqual([['a'], ['1']]);
  });

  it('drops a byte-order mark', () => {
    expect(parseCsv('\uFEFFTally ledger name,Group\nX,Y')).toEqual([
      ['Tally ledger name', 'Group'],
      ['X', 'Y'],
    ]);
  });

  it('keeps empty cells and empty lines in the middle', () => {
    expect(parseCsv('a,,c\n\n,,\n')).toEqual([['a', '', 'c'], [''], ['', '', '']]);
  });

  it('gives no rows for empty text and takes an unclosed quote to the end', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('a,"b\nc')).toEqual([['a', 'b\nc']]);
  });

  it('reads an empty quoted cell as empty text', () => {
    expect(parseCsv('a,"",c')).toEqual([['a', '', 'c']]);
  });
});
