import React, { useEffect, useRef, useState } from 'react';
import { formatInterval, parseHistoricalCsv } from '../lib/historical/csv.mjs';

type Bar = { time: number; open: number; high: number; low: number; close: number; volume?: number };
type Parsed = ReturnType<typeof parseHistoricalCsv>;
type ChartWidget = {
  series: { setData: (bars: Bar[]) => void; update: (bar: Bar) => void };
  chart: { addIndicator: (name: string, options?: Record<string, unknown>) => { paneIndex: number }; setPaneWeight: (pane: number, weight: number) => void; resetScale: () => void; timeScale: { fitContent: (barCount?: number) => void } };
  root: HTMLElement;
  destroy: () => void;
};

const OFFSET_MINUTES = 180;
const dateAtOffset = (seconds: number) => new Date((seconds + OFFSET_MINUTES * 60) * 1000).toISOString().slice(0, 10);
const startOfDate = (date: string) => Math.floor(Date.parse(date + 'T00:00:00Z') / 1000) - OFFSET_MINUTES * 60;
const endOfDate = (date: string) => startOfDate(date) + 86400 - 1;
const prettyDate = (seconds: number) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Djibouti', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit',
}).format(new Date(seconds * 1000));
const intervalForChart = (seconds: number) => {
  const known: Record<number, string> = { 60: '1m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h', 14400: '4h', 86400: '1d' };
  return known[seconds] ?? formatInterval(seconds);
};

export default function HistoricalBacktest() {
  const host = useRef<HTMLDivElement>(null);
  const widget = useRef<ChartWidget | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [fileName, setFileName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [parseError, setParseError] = useState('');
  const [reading, setReading] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [session, setSession] = useState<{ bars: Bar[]; replayStart: number; replayEnd: number; contextCount: number; interval: string } | null>(null);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [chartReady, setChartReady] = useState(false);
  const [chartError, setChartError] = useState('');

  const minDate = parsed?.firstTime == null ? '' : dateAtOffset(parsed.firstTime);
  const maxDate = parsed?.lastTime == null ? '' : dateAtOffset(parsed.lastTime);
  const currentBar = session?.bars[cursor];
  const progress = session && session.replayEnd >= session.replayStart
    ? (session.replayEnd === session.replayStart ? (cursor >= session.replayEnd ? 100 : 0) : Math.max(0, Math.min(100, ((cursor - session.replayStart + 1) / (session.replayEnd - session.replayStart + 1)) * 100))) : 0;

  async function importFile(file?: File) {
    if (!file) return;
    setReading(true); setParseError(''); setParsed(null); setSession(null); setPlaying(false);
    setFileName(file.name);
    const inferredSymbol = file.name.replace(/\.[^.]+$/, '').replace(/[_-]?(1m|5m|15m|30m|1h|4h|1d).*$/i, '').replace(/[_-]?(?:19|20)\d{2}.*$/i, '').replace(/[_-]/g, ' ').trim();
    setSymbol(inferredSymbol.toUpperCase() || 'HISTORICAL');
    try {
      const result = parseHistoricalCsv(await file.text(), { utcOffsetMinutes: OFFSET_MINUTES });
      if (result.bars.length < 2) throw new Error('At least two valid candles are required. Check the file format and rejected rows.');
      setParsed(result);
      setFromDate(dateAtOffset(Math.min(result.lastTime!, result.firstTime! + 86400)));
      setToDate(dateAtOffset(result.lastTime!));
    } catch (error) {
      setParseError(error instanceof Error ? error.message : 'The CSV file could not be read.');
    } finally {
      setReading(false);
    }
  }

  function confirmRange() {
    if (!parsed || !fromDate || !toDate || fromDate > toDate) return;
    const from = startOfDate(fromDate);
    const to = endOfDate(toDate);
    const firstSelected = parsed.bars.findIndex(bar => bar.time >= from && bar.time <= to);
    const lastSelected = parsed.bars.findLastIndex(bar => bar.time >= from && bar.time <= to);
    if (firstSelected < 0 || lastSelected < firstSelected) {
      setParseError('There are no candles inside the selected date range. Choose dates that overlap the imported data.');
      return;
    }
    const contextBars = Math.max(1, Math.round(86400 / (parsed.intervalSeconds ?? 86400)));
    const visibleStart = Math.max(0, firstSelected - contextBars);
    const bars = parsed.bars.slice(visibleStart, lastSelected + 1);
    const replayStart = firstSelected - visibleStart;
    const replayEnd = lastSelected - visibleStart;
    setSession({ bars, replayStart, replayEnd, contextCount: replayStart, interval: intervalForChart(parsed.intervalSeconds ?? 60) });
    setCursor(replayStart - 1);
    setPlaying(false);
    setChartError('');
  }

  function advance() {
    if (!session) return;
    setPlaying(false);
    setCursor(current => Math.min(session.replayEnd, current + 1));
  }

  useEffect(() => {
    if (!session || !host.current) return;
    let cancelled = false;
    let instance: ChartWidget | null = null;
    setChartReady(false); setChartError('');
    (async () => {
      try {
        const [module] = await Promise.all([
          import('../lib/oac/openalgo-charts.widget.mjs'),
          import('../lib/oac/openalgo-charts.indicators.mjs'),
        ]);
        if (cancelled || !host.current) return;
        instance = module.createWidget(host.current, {
          symbol: symbol || 'HISTORICAL', interval: session.interval, intervals: [session.interval],
          theme: 'dark', timezone: 'Africa/Djibouti', persist: false, branding: false,
          rail: { tools: [
            'trend-line', 'horizontal-line', 'horizontal-ray', 'vertical-line',
            'long-position', 'short-position', 'rectangle', 'path', 'text',
            'fixed-range-volume-profile',
          ] },
          statusline: false, bottombar: false,
        }) as ChartWidget;
        instance.chart.addIndicator('supertrend', { period: 10, multiplier: 3 });
        const macd = instance.chart.addIndicator('macd', {
          fastPeriod: 12, slowPeriod: 26, signalPeriod: 9,
          macdColor: '#70a4ff', signalColor: '#f7b45d',
        });
        instance.chart.setPaneWeight(0, 3);
        instance.chart.setPaneWeight(macd.paneIndex, 1);
        const symbolInput = instance.root.querySelector('input[aria-label="Symbol"]') as HTMLInputElement | null;
        if (symbolInput) { symbolInput.readOnly = true; symbolInput.value = symbol || 'HISTORICAL'; }
        widget.current = instance;
        instance.series.setData(session.bars.slice(0, session.replayStart));
        if (session.replayStart > 0) instance.chart.timeScale.fitContent(session.replayStart);
        instance.chart.resetScale();
        setChartReady(true);
      } catch (error) {
        if (!cancelled) setChartError(error instanceof Error ? error.message : 'The chart could not be created.');
      }
    })();
    return () => {
      cancelled = true;
      widget.current = null;
      instance?.destroy();
    };
  }, [session, symbol]);

  useEffect(() => {
    if (session && widget.current && chartReady && cursor >= session.replayStart) {
      widget.current.series.update(session.bars[cursor]);
    }
  }, [cursor, session, chartReady]);

  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (!playing || !session) return;
    const delay = Math.max(25, 1000 / speed);
    timer.current = setInterval(() => {
      setCursor(current => Math.min(session.replayEnd, current + 1));
    }, delay);
    return () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [playing, speed, session]);

  useEffect(() => {
    if (session && cursor >= session.replayEnd) setPlaying(false);
  }, [cursor, session]);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  return (
    <main className="oac-historical">
      <header className="oac-historical__header">
        <div>
          <div className="oac-historical__eyebrow">OMAXCHART · HISTORICAL MODE</div>
          <h1>Historical Backtest</h1>
          <p>Import your candles, validate the data, choose a test period and replay it forward.</p>
        </div>
        {session && <button className="oac-historical__quiet" type="button" onClick={() => { setPlaying(false); setSession(null); setChartReady(false); }}>Import another CSV</button>}
      </header>

      {!session && (
        <section className="oac-historical__setup">
          <label className="oac-historical__drop">
            <input type="file" accept=".csv,.txt,text/csv,text/plain" disabled={reading} onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; void importFile(file); }} />
            <span className="oac-historical__upload-icon">↑</span>
            <strong>{reading ? 'Reading and checking your file…' : parsed ? 'Choose a different CSV file' : 'Import historical CSV'}</strong>
            <span>CSV or TXT · OHLC candles · Headered or headerless files</span>
            <span className="oac-historical__drop-button">{reading ? 'Please wait' : 'Browse files'}</span>
          </label>
          {parseError && <div className="oac-historical__alert" role="alert">{parseError}</div>}
          {parsed && (
            <>
              <section className="oac-historical__panel">
                <div className="oac-historical__panel-head">
                  <div><h2>Data integrity report</h2><p>{fileName} · timestamps interpreted as UTC+3 (Africa/Djibouti)</p></div>
                  <span className="oac-historical__status">{parsed.rejected.length || parsed.gaps.length || parsed.duplicateRows.length || parsed.mismatchedIntervals.length ? 'Review warnings' : 'Validation passed'}</span>
                </div>
                <div className="oac-historical__metrics">
                  <Metric label="Valid candles" value={parsed.acceptedCount.toLocaleString()} />
                  <Metric label="Detected interval" value={formatInterval(parsed.intervalSeconds)} />
                  <Metric label="Duplicates" value={parsed.duplicateRows.length.toString()} />
                  <Metric label="Rejected rows" value={parsed.rejected.length.toString()} />
                  <Metric label="Gaps found" value={parsed.gaps.length.toString()} />
                  <Metric label="Out of order" value={parsed.outOfOrder.toString()} />
                  <Metric label="Interval mismatches" value={parsed.mismatchedIntervals.length.toString()} />
                </div>
                <div className="oac-historical__report">
                  <div><b>Detected format</b><span>{parsed.hasHeader ? 'Column headers detected' : 'Headerless OHLC rows'} · {parsed.delimiter === ' ' ? 'Whitespace' : parsed.delimiter === '\t' ? 'Tab' : parsed.delimiter === ';' ? 'Semicolon' : 'Comma'} separated</span></div>
                  <div><b>Available history</b><span>{prettyDate(parsed.firstTime!)} — {prettyDate(parsed.lastTime!)}</span></div>
                  {parsed.mismatchedIntervals.length > 0 && <div><b>Interval mismatch</b><span>{parsed.mismatchedIntervals.length} timestamp gap(s) do not align with the detected {formatInterval(parsed.intervalSeconds)} interval.</span></div>}
                  {parsed.gaps.length > 0 && <div><b>Missing intervals</b><span>{parsed.gaps.reduce((sum, gap) => sum + gap.missing, 0).toLocaleString()} estimated missing candles across {parsed.gaps.length} gaps. Long gaps may represent weekends or market closures.</span></div>}
                  {parsed.rejected.length > 0 && <div><b>Rejected rows</b><span>{parsed.rejected.slice(0, 3).map(row => 'Line ' + row.line + ': ' + row.reason).join(' · ')}{parsed.rejected.length > 3 ? ' · and ' + (parsed.rejected.length - 3) + ' more' : ''}</span></div>}
                  {parsed.duplicateRows.length > 0 && <div><b>Duplicate timestamps</b><span>{parsed.duplicateRows.length} exact duplicate row(s) ignored.</span></div>}
                  {parsed.outOfOrder > 0 && <div><b>Row ordering</b><span>{parsed.outOfOrder} out-of-order row(s); valid candles have been sorted by timestamp.</span></div>}
                </div>
              </section>
              <section className="oac-historical__panel">
                <div className="oac-historical__panel-head"><div><h2>Choose your backtest range</h2><p>Select the period you want to replay. Up to 24 hours of earlier candles are loaded for chart context only.</p></div></div>
                <div className="oac-historical__range">
                  <label>Start date<input type="date" min={minDate} max={maxDate} value={fromDate} onChange={event => setFromDate(event.target.value)} /></label>
                  <label>End date<input type="date" min={fromDate || minDate} max={maxDate} value={toDate} onChange={event => setToDate(event.target.value)} /></label>
                  <label>Chart symbol<input type="text" value={symbol} onChange={event => setSymbol(event.target.value.toUpperCase())} maxLength={24} /></label>
                </div>
                <div className="oac-historical__range-foot">
                  <span>Context: up to one full day of earlier candles · Display timezone: UTC+3</span>
                  <button type="button" className="oac-historical__primary" onClick={confirmRange} disabled={!fromDate || !toDate || fromDate > toDate}>Confirm range and open chart →</button>
                </div>
              </section>
            </>
          )}
        </section>
      )}

      {session && (
        <section className="oac-historical__workspace">
          <div className="oac-historical__chart-head">
            <div><strong>{symbol || 'HISTORICAL'}</strong><span>{session.interval} · UTC+3 · Historical data</span></div>
            <div className="oac-historical__chart-date">{currentBar ? prettyDate(currentBar.time) : '—'}</div>
          </div>
          <div className="oac-historical__chart" ref={host}>
            {!chartReady && !chartError && <div className="oac-historical__chart-message">Preparing chart…</div>}
            {chartError && <div className="oac-historical__chart-message oac-historical__chart-error">{chartError}</div>}
            {chartReady && cursor < 0 && <div className="oac-historical__chart-message">No earlier candles are available for context. Press Play or Next candle to begin.</div>}
          </div>
          <div className="oac-historical__transport">
            <div className="oac-historical__transport-main">
              <button type="button" className="oac-historical__play" onClick={() => { if (cursor >= session.replayEnd) return; setPlaying(value => !value); }} disabled={!chartReady || cursor >= session.replayEnd} aria-label={playing ? 'Pause replay' : 'Play replay'}>{playing ? 'Ⅱ' : '▶'} <span>{playing ? 'Pause' : 'Play'}</span></button>
              <button type="button" className="oac-historical__next" onClick={() => { setPlaying(false); advance(); }} disabled={!chartReady || cursor >= session.replayEnd}>Next candle →</button>
              <label className="oac-historical__speed">Speed<select value={speed} onChange={event => setSpeed(Number(event.target.value))}><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option></select></label>
            </div>
            <div className="oac-historical__progress"><div><span>Replay progress</span><b>{Math.max(0, cursor - session.replayStart + 1).toLocaleString()} / {(session.replayEnd - session.replayStart + 1).toLocaleString()} candles</b></div><div className="oac-historical__track"><i style={{ width: progress + '%' }} /></div></div>
            <div className="oac-historical__transport-foot"><span>Context: {session.contextCount.toLocaleString()} earlier candles (up to 24h)</span><span>{cursor >= session.replayEnd ? 'End of selected range' : 'Forward-only replay · no previous-bar control'}</span></div>
          </div>
        </section>
      )}
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="oac-historical__metric"><span>{label}</span><strong>{value}</strong></div>;
}
