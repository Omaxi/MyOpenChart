import { describe, expect, it } from 'vitest';
import { parseHistoricalCsv, formatInterval } from '../website/lib/historical/csv.mjs';

describe('historical CSV import', () => {
  it('reads headered CSV with Date and Time columns and preserves UTC+3 wall time', () => {
    const result = parseHistoricalCsv([
      'Date,Time,Open,High,Low,Close,Volume',
      '2026-01-02,02:00:00,4323.698,4332.848,4323.698,4328.198,236',
      '2026-01-02,02:01:00,4328.198,4335.000,4325.000,4330.000,180',
    ].join('\n'));
    expect(result.bars).toHaveLength(2);
    expect(result.bars[0].time).toBe(Date.UTC(2026, 0, 1, 23, 0, 0) / 1000);
    expect(result.intervalSeconds).toBe(60);
    expect(result.hasHeader).toBe(true);
  });

  it('accepts a single timestamp column without a separate date column', () => {
    const result = parseHistoricalCsv([
      'time,open,high,low,close',
      '1767312000,100,102,99,101',
      '1767312060,101,103,100,102',
    ].join('\\n'));
    expect(result.bars).toHaveLength(2);
    expect(result.intervalSeconds).toBe(60);
  });

  it('reads MT-style headerless date-time rows separated by spaces', () => {
    const result = parseHistoricalCsv([
      '20260102 2:00:00 4323.698 4332.848 4323.698 4328.198 236',
      '20260102 2:01:00 4328.198 4335.000 4325.000 4330.000 180',
    ].join('\n'));
    expect(result.bars).toHaveLength(2);
    expect(result.bars[0].open).toBe(4323.698);
    expect(result.hasHeader).toBe(false);
    expect(result.intervalSeconds).toBe(60);
  });

  it('reports exact duplicates, malformed rows, ordering and candle gaps', () => {
    const result = parseHistoricalCsv([
      'timestamp,open,high,low,close,volume',
      '2026-01-02T00:00:00Z,100,102,99,101,10',
      '2026-01-02T00:00:00Z,100,102,99,101,10',
      '2026-01-02T00:01:00Z,101,103,100,102,11',
      '2026-01-02T00:03:00Z,102,104,101,103,12',
      'bad-time,101,103,100,102,11',
      '2026-01-02T00:02:30Z,103,105,102,104,13',
      '2026-01-02T00:04:00Z,104,106,103,105,14',
    ].join('\n'));
    expect(result.bars).toHaveLength(5);
    expect(result.duplicateRows).toHaveLength(1);
    expect(result.rejected).toHaveLength(1);
    expect(result.outOfOrder).toBe(1);
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0].missing).toBe(1);
  });

  it('rejects invalid OHLC relationships', () => {
    const result = parseHistoricalCsv([
      'datetime,open,high,low,close',
      '2026-01-02T00:00:00Z,100,99,98,101',
      '2026-01-02T00:01:00Z,100,102,98,101',
    ].join('\n'));
    expect(result.bars).toHaveLength(1);
    expect(result.rejected[0].reason).toContain('OHLC');
  });

  it('accepts headerless OHLC-only rows and dotted date/time values', () => {
    const result = parseHistoricalCsv([
      '2026.01.02 02:00:00 100.5 102.0 99.5 101.0',
      '2026.01.02 02:01:00 101.0 103.0 100.0 102.0',
    ].join('\\n'));
    expect(result.bars).toHaveLength(2);
    expect(result.bars[0].volume).toBeUndefined();
  });

  it('parses semicolon-delimited decimal-comma values and detects interval mismatches', () => {
    const result = parseHistoricalCsv([
      'Date;Time;Open;High;Low;Close;Volume',
      '2026-01-02;02:00:00;100,5;102,0;99,5;101,0;10',
      '2026-01-02;02:01:00;101,0;103,0;100,0;102,0;11',
      '2026-01-02;02:02:30;102,0;104,0;101,0;103,0;12',
      '2026-01-02;02:03:30;103,0;105,0;102,0;104,0;13',
    ].join('\\n'));
    expect(result.bars[0].open).toBe(100.5);
    expect(result.mismatchedIntervals).toHaveLength(1);
  });

  it('formats detected intervals', () => {
    expect(formatInterval(60)).toBe('1m');
    expect(formatInterval(3600)).toBe('1h');
    expect(formatInterval(86400)).toBe('1D');
  });
});
