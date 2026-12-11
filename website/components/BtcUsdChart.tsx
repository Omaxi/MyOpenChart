import React, { useEffect, useRef, useState } from 'react';
import { BTC_USD_INTERVALS, createBtcUsdFeed } from '../lib/market-data/btc-usd.mjs';

type MarketStatus = {
  state: 'loading' | 'connected' | 'error' | 'stale';
  interval: string;
  updatedAt?: number;
  barTime?: number;
  close?: number;
  message?: string;
};

type Widget = ReturnType<(typeof import('../lib/oac/openalgo-charts.widget.mjs'))['createWidget']>;

export default function BtcUsdChart() {
  const host = useRef<HTMLDivElement>(null);
  const retry = useRef<(() => Promise<void>) | null>(null);
  const [market, setMarket] = useState<MarketStatus>({ state: 'loading', interval: '1h' });
  const [ready, setReady] = useState(false);
  const [hasBars, setHasBars] = useState(false);
  // Keep the chart dark, independently of the documentation theme.
  const dark = true;

  useEffect(() => {
    let cancelled = false;
    let widget: Widget | undefined;
    let feed: ReturnType<typeof createBtcUsdFeed> | undefined;
    let lastInterval: string | undefined;
    const unsubscribers: Array<() => void> = [];
    setReady(false);
    setHasBars(false);
    setMarket({ state: 'loading', interval: '1h' });
    (async () => {
      try {
        const [module] = await Promise.all([
          import('../lib/oac/openalgo-charts.widget.mjs'),
          import('../lib/oac/openalgo-charts.indicators.mjs'),
        ]);
        if (cancelled || !host.current) return;
        widget = module.createWidget(host.current, {
          symbol: 'BTCUSD', interval: '1h', intervals: BTC_USD_INTERVALS,
          theme: dark ? 'dark' : 'light', timezone: 'UTC', persist: false,
          branding: false,
          rail: { tools: [
            'trend-line', 'horizontal-line', 'horizontal-ray', 'vertical-line',
            'long-position', 'short-position', 'rectangle', 'path', 'text',
            'fixed-range-volume-profile',
          ] },
          statusline: false, bottombar: false,
        });
        widget.chart.addIndicator('supertrend', { period: 10, multiplier: 3 });
        const momentum = widget.chart.addIndicator('macd', {
          fastPeriod: 12, slowPeriod: 26, signalPeriod: 9,
          macdColor: '#70a4ff', signalColor: '#f7b45d',
        });
        widget.chart.setPaneWeight(0, 3);
        widget.chart.setPaneWeight(momentum.paneIndex, 1);
        const symbolInput = widget.root.querySelector('input[aria-label="Symbol"]') as HTMLInputElement | null;
        if (symbolInput) {
          symbolInput.readOnly = true;
          symbolInput.setAttribute('aria-label', 'Symbol: BTC/USD');
          symbolInput.title = 'This chart follows Bitcoin / US Dollar.';
        }
        feed = createBtcUsdFeed({
          onBars: (bars, interval) => {
            if (cancelled || !widget) return;
            widget.series.setData(bars);
            if (lastInterval !== interval) widget.chart.resetScale();
            lastInterval = interval;
            setHasBars(true);
          },
          onStatus: (status: MarketStatus) => { if (!cancelled) setMarket(status); },
        });
        retry.current = () => feed!.refresh();
        unsubscribers.push(widget.on('interval', ({ interval }) => {
          // Keep the previous candles visible while the newly selected interval loads.
          void feed!.selectInterval(interval);
        }));
        unsubscribers.push(widget.on('symbol', ({ symbol }) => {
          if (symbol !== 'BTCUSD') widget!.setSymbol('BTCUSD');
        }));
        setReady(true);
        await feed.selectInterval('1h');
      } catch (error) {
        if (!cancelled) setMarket({ state: 'error', interval: '1h', message: error instanceof Error ? error.message : 'The chart could not be loaded.' });
      }
    })();
    return () => {
      cancelled = true;
      retry.current = null;
      unsubscribers.forEach(unsubscribe => unsubscribe());
      feed?.destroy();
      widget?.destroy();
    };
  }, [dark]);

  const unavailable = market.state === 'error' || market.state === 'stale';

  return (
    <div id="playground" className="oac-playground oac-btc-chart" role="region" aria-label="OmaxChart">
      <div className="oac-example">
        <div className="oac-example__stage">
          <div className="oac-example__chart" ref={host} style={{ height: '100%', minHeight: 0 }} />
          {(!ready || (!hasBars && market.state === 'loading')) && !unavailable && <div className="oac-example__loading">Loading chart…</div>}
          {ready && hasBars && market.state === 'loading' && <div className="oac-example__updating" role="status">Updating {market.interval}…</div>}
          {market.state === 'error' && <div className="oac-btc-unavailable" role="alert"><strong>Market data is unavailable.</strong><span>Check your connection and try again.</span>{ready && <button type="button" onClick={() => void retry.current?.()}>Retry connection</button>}</div>}
          {market.state === 'stale' && <div className="oac-btc-unavailable" role="alert"><strong>Connection interrupted.</strong><span>Showing the last received candles.</span><button type="button" onClick={() => void retry.current?.()}>Retry</button></div>}
        </div>
      </div>
    </div>
  );
}
