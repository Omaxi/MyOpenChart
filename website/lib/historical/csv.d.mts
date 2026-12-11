export interface HistoricalBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface HistoricalCsvParseOptions {
  /** Local wall-clock offset from UTC in minutes. Defaults to +180 (UTC+3). */
  utcOffsetMinutes?: number;
}

export interface HistoricalCsvGap {
  from: number;
  to: number;
  missing: number;
  extended: boolean;
}

export interface HistoricalCsvParseResult {
  bars: HistoricalBar[];
  hasHeader: boolean;
  delimiter: string;
  header: string[] | null;
  rejected: Array<{ line: number; reason: string }>;
  duplicateRows: number[];
  outOfOrder: number;
  intervalSeconds: number | null;
  gaps: HistoricalCsvGap[];
  mismatchedIntervals: Array<{ from: number; to: number; seconds: number }>;
  firstTime: number | null;
  lastTime: number | null;
  rowCount: number;
  acceptedCount: number;
}

export function parseHistoricalCsv(text: string, options?: HistoricalCsvParseOptions): HistoricalCsvParseResult;
export function formatInterval(seconds: number | null | undefined): string;
