const HEADER_ALIASES = {
  datetime: ['datetime', 'timestamp', 'date time', 'date/time', 'time stamp', 'date_time', 'gmt time', 'time utc'],
  date: ['date', 'day'],
  time: ['time', 'hour'],
  open: ['open', 'open price', 'o'],
  high: ['high', 'high price', 'h'],
  low: ['low', 'low price', 'l'],
  close: ['close', 'close price', 'c', 'last'],
  volume: ['volume', 'vol', 'tickvol', 'tick volume', 'tick_volume', 'real volume'],
};

const clean = value => String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
const number = (value, decimalComma = false) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  let text = String(value ?? '').trim();
  if (decimalComma && text.includes(',') && !text.includes('.')) text = text.replace(',', '.');
  else text = text.replace(/[\s,](?=\d{3}(?:\D|$))/g, '');
  if (!text) return NaN;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : NaN;
};

function delimiterFor(line) {
  const candidates = [',', ';', '\t'];
  return candidates.sort((a, b) => line.split(b).length - line.split(a).length)[0];
}

function splitLine(line, delimiter) {
  if (delimiter === ' ') return line.trim().split(/\s+/);
  const cells = [];
  let value = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      cells.push(value.trim()); value = '';
    } else value += char;
  }
  cells.push(value.trim());
  return cells;
}

function parseDateTime(rawDate, rawTime, utcOffsetMinutes) {
  const raw = String(rawDate ?? '').trim();
  if (/^\d{10,13}$/.test(raw) && !rawTime) return Math.floor(Number(raw) / (raw.length === 13 ? 1000 : 1));
  const timePart = String(rawTime ?? '').trim();
  const combined = timePart ? raw + ' ' + timePart : raw;
  const iso = combined.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i);
  const compact = combined.match(/^(\d{4})(\d{2})(\d{2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  const dotted = combined.match(/^(\d{4})[./](\d{1,2})[./](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  let parts;
  if (iso) parts = iso.slice(1, 7).map((v, i) => v === undefined ? (i === 0 ? 0 : 0) : Number(v));
  else if (compact || dotted) parts = (compact || dotted).slice(1, 7).map(v => v === undefined ? 0 : Number(v));
  else {
    const parsed = Date.parse(combined);
    if (!Number.isFinite(parsed)) return NaN;
    return Math.floor(parsed / 1000);
  }
  const [year, month, day, hour = 0, minute = 0, second = 0] = parts;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || hour > 23 || minute > 59 || second > 59) return NaN;
  if (iso?.[8]) {
    const zone = iso[8];
    if (zone.toUpperCase() === 'Z') return Math.floor(date.getTime() / 1000);
    const match = zone.match(/^([+-])(\d{2}):?(\d{2})$/);
    const offset = (Number(match[2]) * 60 + Number(match[3])) * (match[1] === '+' ? 1 : -1);
    return Math.floor(date.getTime() / 1000) - offset * 60;
  }
  return Math.floor(date.getTime() / 1000) - utcOffsetMinutes * 60;
}

function parseRows(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line, i) => ({ line: i + 1, raw: line.trim() })).filter(row => row.raw && !row.raw.startsWith('#'));
  if (lines.length < 2) throw new Error('The file must contain a header and at least one candle, or at least two headerless candle rows.');
  const delimiter = /[,;\t]/.test(lines[0].raw) ? delimiterFor(lines[0].raw) : ' ';
  const rows = lines.map(row => ({ ...row, cells: splitLine(row.raw, delimiter) }));
  const first = rows[0].cells.map(clean);
  const aliases = Object.entries(HEADER_ALIASES);
  const findColumn = key => first.findIndex(cell => aliases.find(([name, values]) => name === key && values.includes(cell)));
  const hasHeader = ['open', 'high', 'low', 'close'].every(key => findColumn(key) >= 0)
    && (findColumn('datetime') >= 0 || findColumn('date') >= 0 || findColumn('time') >= 0);
  const header = hasHeader ? rows.shift().cells.map(clean) : null;
  const columns = {};
  if (header) {
    for (const [key, names] of aliases) columns[key] = header.findIndex(cell => names.includes(cell));
    if (columns.datetime < 0 && columns.date < 0 && columns.time < 0) throw new Error('Date, Time or DateTime column is missing.');
    if (columns.datetime < 0 && columns.date < 0 && columns.time >= 0) { columns.datetime = columns.time; columns.time = -1; }
    for (const key of ['open', 'high', 'low', 'close']) if (columns[key] < 0) throw new Error('Required OHLC column is missing: ' + key.toUpperCase() + '.');
  }
  return { rows, delimiter, header, columns, hasHeader };
}

export function parseHistoricalCsv(text, options = {}) {
  const utcOffsetMinutes = Number.isFinite(options.utcOffsetMinutes) ? options.utcOffsetMinutes : 180;
  const parsed = parseRows(text);
  const valid = [];
  const rejected = [];
  const duplicateRows = [];
  const byTime = new Map();
  let outOfOrder = 0;
  let previousTime = -Infinity;
  for (const row of parsed.rows) {
    const cells = row.cells;
    let time, open, high, low, close, volume;
    if (parsed.header) {
      const get = key => parsed.columns[key] >= 0 ? cells[parsed.columns[key]] : undefined;
      time = parseDateTime(get('datetime') ?? get('date'), get('datetime') === undefined ? get('time') : undefined, utcOffsetMinutes);
      if (parsed.columns.datetime < 0) time = parseDateTime(get('date'), get('time'), utcOffsetMinutes);
      open = number(get('open'), parsed.delimiter === ';'); high = number(get('high'), parsed.delimiter === ';'); low = number(get('low'), parsed.delimiter === ';'); close = number(get('close'), parsed.delimiter === ';');
      volume = parsed.columns.volume >= 0 && get('volume') !== '' ? number(get('volume'), parsed.delimiter === ';') : undefined;
    } else {
      const hasSeparateTime = /^(?:\d{8}|\d{4}[-./]\d{2}[-./]\d{2})$/.test(cells[0]) && /^\d{1,2}:\d{2}/.test(cells[1] ?? '');
      const offset = hasSeparateTime ? 2 : 1;
      if (cells.length < offset + 4) { rejected.push({ line: row.line, reason: 'Expected date/time and four OHLC values.' }); continue; }
      time = hasSeparateTime ? parseDateTime(cells[0], cells[1], utcOffsetMinutes) : parseDateTime(cells[0], undefined, utcOffsetMinutes);
      open = number(cells[offset], parsed.delimiter === ';'); high = number(cells[offset + 1], parsed.delimiter === ';'); low = number(cells[offset + 2], parsed.delimiter === ';'); close = number(cells[offset + 3], parsed.delimiter === ';');
      volume = cells[offset + 4] !== undefined ? number(cells[offset + 4], parsed.delimiter === ';') : undefined;
    }
    if (!Number.isFinite(time) || ![open, high, low, close].every(Number.isFinite)) {
      rejected.push({ line: row.line, reason: 'Invalid date/time or non-numeric OHLC value.' }); continue;
    }
    if (Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close, high)
      || (volume !== undefined && (!Number.isFinite(volume) || volume < 0))) {
      rejected.push({ line: row.line, reason: 'OHLC relationship or volume is invalid.' }); continue;
    }
    const bar = { time, open, high, low, close, ...(Number.isFinite(volume) ? { volume } : {}) };
    if (byTime.has(time)) {
      const prior = byTime.get(time);
      if (prior.open === open && prior.high === high && prior.low === low && prior.close === close && prior.volume === volume) {
        duplicateRows.push(row.line);
      } else {
        rejected.push({ line: row.line, reason: 'Conflicting duplicate timestamp.' });
      }
      continue;
    }
    if (time < previousTime) outOfOrder++;
    previousTime = time;
    byTime.set(time, bar);
    valid.push(bar);
  }
  valid.sort((a, b) => a.time - b.time);
  const diffs = [];
  for (let i = 1; i < valid.length; i++) {
    const diff = valid[i].time - valid[i - 1].time;
    if (diff > 0) diffs.push(diff);
  }
  const frequencies = new Map();
  for (const diff of diffs) frequencies.set(diff, (frequencies.get(diff) ?? 0) + 1);
  const intervalSeconds = [...frequencies.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  const gaps = [];
  const mismatchedIntervals = [];
  if (intervalSeconds) {
    for (let i = 1; i < valid.length; i++) {
      const diff = valid[i].time - valid[i - 1].time;
      if (diff < intervalSeconds || diff % intervalSeconds !== 0) mismatchedIntervals.push({ from: valid[i - 1].time, to: valid[i].time, seconds: diff });
      const missing = Math.max(0, Math.round(diff / intervalSeconds) - 1);
      if (missing > 0) gaps.push({ from: valid[i - 1].time, to: valid[i].time, missing, extended: diff > intervalSeconds * 3 });
    }
  }
  return {
    bars: valid, hasHeader: parsed.hasHeader, delimiter: parsed.delimiter,
    header: parsed.header, rejected, duplicateRows, outOfOrder,
    intervalSeconds, gaps, mismatchedIntervals,
    firstTime: valid[0]?.time ?? null, lastTime: valid.at(-1)?.time ?? null,
    rowCount: parsed.rows.length, acceptedCount: valid.length,
  };
}

export function formatInterval(seconds) {
  if (!seconds) return 'Unknown';
  if (seconds < 60) return seconds + 's';
  if (seconds % 86400 === 0) return (seconds / 86400) + 'D';
  if (seconds % 3600 === 0) return (seconds / 3600) + 'h';
  if (seconds % 60 === 0) return (seconds / 60) + 'm';
  return seconds + 's';
}
