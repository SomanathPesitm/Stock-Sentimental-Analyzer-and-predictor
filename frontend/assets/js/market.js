// assets/js/market.js
// Frontend market logic: client-side Finnhub (via localStorage FINNHUB_KEY) with backend proxy fallback.

const PROXY_BASE = "http://127.0.0.1:8000"; // FastAPI proxy base URL (fallback)
const FINNHUB_KEY = typeof localStorage !== 'undefined' ? localStorage.getItem('FINNHUB_KEY') : null;
let createChartFn = null;

const form = document.getElementById("stock-search-form");
const input = document.getElementById("stock-input");
const errorEl = document.getElementById("search-error");
const indicatorsEl = document.getElementById("indicators");
const newsListEl = document.getElementById("news-list");

let chart, series;
let ema20Series = null, ema50Series = null;

function createFallbackChart(container) {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const initW = Math.max(1, container.clientWidth || 800);
  const initH = Math.max(1, container.clientHeight || 400);
  canvas.width = Math.floor(initW * dpr);
  canvas.height = Math.floor(initH * dpr);
  container.innerHTML = '';
  container.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const state = { series: [] };

  function draw() {
    const width = container.clientWidth || canvas.clientWidth || initW;
    const height = container.clientHeight || canvas.clientHeight || initH;
    ctx.clearRect(0, 0, width, height);
    if (!state.series.length) return;
    // derive global bounds from first series with data
    let xs = [], ys = [];
    state.series.forEach(s => {
      if (s.data && s.data.length) {
        xs = xs.concat(s.data.map(d=>d.time));
        ys = ys.concat(s.data.map(d=>d.value));
      }
    });
    if (!xs.length || !ys.length) return;
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const pad = 20;
    const scaleX = (x) => pad + (width - 2 * pad) * (x - minX) / (maxX - minX || 1);
    const scaleY = (y) => height - pad - (height - 2 * pad) * (y - minY) / (maxY - minY || 1);
    state.series.forEach(s => {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.lineWidth || 2;
      const data = s.data || [];
      if (!data.length) return;
      ctx.beginPath();
      data.forEach((pt, i) => {
        const x = scaleX(pt.time);
        const y = scaleY(pt.value);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
    });
  }

  function makeSeries(options={}){
    const s = { data: [], color: options.color || 'rgba(99,102,241,1)', lineWidth: options.lineWidth || 2 };
    state.series.push(s);
    return {
      setData(arr) { s.data = Array.isArray(arr) ? arr : []; draw(); },
      remove() { state.series = state.series.filter(x=>x!==s); draw(); }
    };
  }

  // Resize handling
  const ro = new ResizeObserver(entries => {
    for (const entry of entries) {
      const cr = entry.contentRect;
      const w = Math.max(1, Math.floor(cr.width));
      const h = Math.max(1, Math.floor(cr.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(dpr, dpr);
      draw();
    }
  });
  ro.observe(container);

  return {
    addLineSeries(opts) { return makeSeries(opts||{}); },
  };
}

async function ensureChart() {
  const container = document.getElementById("chart-container");
  if (!container) {
    throw new Error('Chart container not found');
  }
  if (!createChartFn) {
    if (typeof LightweightCharts !== 'undefined' && typeof LightweightCharts.createChart === 'function') {
      createChartFn = LightweightCharts.createChart;
    } else {
      createChartFn = createFallbackChart;
    }
  }
  if (!chart) {
    chart = createChartFn(container, {
      layout: { background: { color: '#1f2937' }, textColor: '#e5e7eb' },
      grid: { vertLines: { color: '#374151' }, horzLines: { color: '#374151' } },
      timeScale: { borderColor: '#475569' },
      rightPriceScale: { borderColor: '#475569' },
      crosshair: { mode: 1 },
      autoSize: true,
    });
  }
  if (chart && typeof chart.addLineSeries !== 'function') {
    chart = createChartFn(container, {
      layout: { background: { color: '#1f2937' }, textColor: '#e5e7eb' },
      grid: { vertLines: { color: '#374151' }, horzLines: { color: '#374151' } },
      timeScale: { borderColor: '#475569' },
      rightPriceScale: { borderColor: '#475569' },
      crosshair: { mode: 1 },
      autoSize: true,
    });
    series = null;
  }
  if (!series) {
    series = chart.addLineSeries({
      color: 'rgba(99, 102, 241, 1)',
      lineWidth: 2,
    });
  }
  return true;
}

function unixNow() { return Math.floor(Date.now() / 1000); }
function unixYearsAgo(n) { return Math.floor((Date.now() - n * 365 * 24 * 3600 * 1000) / 1000); }

function mapToStooqSymbol(symbol) {
  // Basic mapping for US tickers: aapl.us, tsla.us, msft.us
  return `${symbol.toLowerCase()}.us`;
}

function tfToFrom(tsNow, tf) {
  const day = 24 * 3600;
  switch ((tf || 'MAX').toUpperCase()) {
    case '1M': return tsNow - 30 * day;
    case '6M': return tsNow - 182 * day;
    case '1Y': return tsNow - 365 * day;
    case '5Y': return tsNow - 5 * 365 * day;
    default: return unixYearsAgo(10);
  }
}

async function fetchCandles(symbol, timeframe = 'MAX') {
  const to = unixNow();
  const from = tfToFrom(to, timeframe);
  const url = `${PROXY_BASE}/api/candles?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&resolution=D`;
  const res = await fetch(url);
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Candles error ${res.status}: ${txt}`);
  }
  return res.json();
}

async function fetchNews(symbol) {
  // last 7 days news
  const toDate = new Date();
  const fromDate = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const fmt = (d) => d.toISOString().slice(0, 10);
  const url = `${PROXY_BASE}/api/news?symbol=${encodeURIComponent(symbol)}&from=${fmt(fromDate)}&to=${fmt(toDate)}`;
  const res = await fetch(url);
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`News error ${res.status}: ${txt}`);
  }
  return res.json();
}

function toSeriesData(candles) {
  // candles: { t:[], c:[], s:'ok' }
  if (candles.s !== 'ok' || !candles.t || !candles.c) return [];
  const out = [];
  for (let i = 0; i < candles.t.length; i++) {
    out.push({ time: candles.t[i], value: candles.c[i] });
  }
  return out;
}

function sma(values, period) {
  if (values.length < period) return [];
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function ema(values, period) {
  if (!Array.isArray(values) || !values.length) return [];
  const k = 2 / (period + 1);
  const out = [];
  let prev;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (i === 0 || prev == null) prev = v; else prev = v * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function pctChange(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return 0;
  return ((a - b) / b) * 100;
}

function stdev(arr) {
  const n = arr.length;
  if (!n) return 0;
  const mean = arr.reduce((s, v) => s + v, 0) / n;
  const variance = arr.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  return Math.sqrt(variance);
}

// RSI(14)
function rsi(values, period = 14) {
  if (!Array.isArray(values) || values.length < period + 1) return [];
  const gains = [], losses = [];
  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    gains.push(Math.max(0, diff));
    losses.push(Math.max(0, -diff));
  }
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const out = new Array(values.length).fill(null);
  out[period] = 100 - (100 / (1 + (avgGain / (avgLoss || 1e-9))));
  for (let i = period + 1; i < values.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i - 1]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i - 1]) / period;
    const rs = avgGain / (avgLoss || 1e-9);
    out[i] = 100 - (100 / (1 + rs));
  }
  return out;
}

function basicRecommendation(prices) {
  if (prices.length < 50) return { signal: 'Hold', reason: 'Not enough data' };
  const sma20 = sma(prices, 20);
  const sma50 = sma(prices, 50);
  const last = prices.length - 1;
  const s20 = sma20[last];
  const s50 = sma50[last];
  if (s20 && s50) {
    if (s20 > s50) return { signal: 'Buy', reason: 'SMA20 > SMA50 (upward momentum)' };
    if (s20 < s50) return { signal: 'Sell', reason: 'SMA20 < SMA50 (downward momentum)' };
  }
  return { signal: 'Hold', reason: 'Neutral trend' };
}

function renderIndicators(prices, symbol) {
  const rec = basicRecommendation(prices);
  indicatorsEl.innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div class="p-4 rounded-lg bg-gray-800 border border-gray-700">
        <div class="text-gray-400 text-sm">Symbol</div>
        <div class="text-xl font-semibold">${symbol}</div>
      </div>
      <div class="p-4 rounded-lg bg-gray-800 border border-gray-700">
        <div class="text-gray-400 text-sm">Recommendation</div>
        <div class="text-xl font-semibold">${rec.signal}</div>
      </div>
      <div class="p-4 rounded-lg bg-gray-800 border border-gray-700">
        <div class="text-gray-400 text-sm">Reason</div>
        <div class="text-sm">${rec.reason}</div>
      </div>
    </div>
  `;
}

function updateTopCards(prices, symbol) {
  const predEl = document.getElementById('pred-value');
  const volEl = document.getElementById('volatility-text');
  const topSymEl = document.getElementById('topgainer-symbol');
  const topChgEl = document.getElementById('topgainer-change');

  if (!Array.isArray(prices) || prices.length < 3) return;
  const last = prices[prices.length - 1];
  const prev = prices[prices.length - 2];
  const chg = pctChange(last, prev);

  // Prediction: slope of SMA20 as % of last close
  const s20 = sma(prices, 20);
  let predPct = 0;
  if (s20.length && s20[s20.length - 1] && s20[s20.length - 2]) {
    predPct = pctChange(s20[s20.length - 1], s20[s20.length - 2]) * 5; // scale factor for visibility
  } else {
    predPct = chg; // fallback to last daily change
  }

  // Volatility: stddev of daily returns (last 30)
  const returns = [];
  for (let i = 1; i < prices.length; i++) {
    returns.push(pctChange(prices[i], prices[i - 1]));
  }
  const rv = stdev(returns.slice(-30));
  const volLabel = rv < 1 ? 'Low' : rv < 2 ? 'Moderate' : 'High';

  if (predEl) predEl.textContent = `${predPct >= 0 ? '+' : ''}${predPct.toFixed(2)}%`;
  if (volEl) volEl.textContent = volLabel;
  if (topSymEl) topSymEl.textContent = symbol;
  if (topChgEl) topChgEl.textContent = `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% Today`;
}

function renderNews(items) {
  if (!Array.isArray(items)) items = [];
  if (!items.length) {
    newsListEl.innerHTML = '<p class="text-gray-400">No news found for the selected period.</p>';
    return;
  }
  newsListEl.innerHTML = items.slice(0, 8).map(n => {
    const date = new Date((n.datetime ? n.datetime * 1000 : Date.now())).toLocaleString();
    const source = n.source || 'News';
    const headline = n.headline || n.title || 'Article';
    const url = n.url || '#';
    return `
      <a href="${url}" target="_blank" class="block p-4 rounded-lg bg-gray-800 border border-gray-700 hover:bg-gray-700 transition">
        <div class="text-sm text-gray-400">${source} • ${date}</div>
        <div class="font-medium">${headline}</div>
      </a>
    `;
  }).join('');
}

let lastSymbol = null;
let lastCloses = [];
let currentTf = 'MAX';
let rsiCanvas = null, rsiCtx = null, rsiRO = null;

function ensureRsiCanvas() {
  const cont = document.getElementById('rsi-container');
  if (!cont) return null;
  if (!rsiCanvas) {
    rsiCanvas = document.createElement('canvas');
    rsiCanvas.style.width = '100%';
    rsiCanvas.style.height = '100%';
    cont.innerHTML = '';
    cont.appendChild(rsiCanvas);
    rsiCtx = rsiCanvas.getContext('2d');
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    rsiRO = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        rsiCanvas.width = Math.max(1, Math.floor(width * dpr));
        rsiCanvas.height = Math.max(1, Math.floor(height * dpr));
        rsiCtx.setTransform(1, 0, 0, 1, 0, 0);
        rsiCtx.scale(dpr, dpr);
        drawRsi(lastCloses);
      }
    });
    rsiRO.observe(cont);
  }
  return { cont, ctx: rsiCtx };
}

function clearRsi() {
  const ref = ensureRsiCanvas();
  if (!ref) return;
  const { cont, ctx } = ref;
  const w = cont.clientWidth || 300;
  const h = cont.clientHeight || 80;
  ctx.clearRect(0, 0, w, h);
}

function drawRsi(prices) {
  const toggle = document.getElementById('rsi-toggle');
  if (toggle && !toggle.checked) { clearRsi(); return; }
  const ref = ensureRsiCanvas();
  if (!ref) return;
  const { cont, ctx } = ref;
  const width = cont.clientWidth || 300;
  const height = cont.clientHeight || 80;
  ctx.clearRect(0, 0, width, height);
  if (!Array.isArray(prices) || prices.length < 20) return;
  const arr = rsi(prices, 14);
  const start = arr.findIndex(v => v != null);
  if (start < 0) return;
  const pad = 6;
  const scaleX = (i) => pad + (width - 2 * pad) * (i - start) / (arr.length - start - 1 || 1);
  const scaleY = (v) => height - pad - (height - 2 * pad) * (v / 100);
  // reference lines 30/70/50
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1;
  [30, 50, 70].forEach(v => {
    ctx.beginPath();
    ctx.moveTo(pad, scaleY(v));
    ctx.lineTo(width - pad, scaleY(v));
    ctx.stroke();
  });
  // RSI line
  ctx.strokeStyle = 'rgba(34,197,94,1)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = start; i < arr.length; i++) {
    const val = arr[i];
    if (val == null) continue;
    const x = scaleX(i);
    const y = scaleY(val);
    if (i === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

async function analyze(symbol) {
  try {
    errorEl.classList.add('hidden');
    await ensureChart();

    const [candles, news] = await Promise.all([
      fetchCandles(symbol, currentTf),
      fetchNews(symbol),
    ]);

    if (candles && candles.s === 'no_data') {
      errorEl.textContent = `No data found for ${symbol}. Try US tickers like AAPL, TSLA, MSFT.`;
      errorEl.classList.remove('hidden');
      return;
    }
    const seriesData = toSeriesData(candles);
    console.log('candles status:', candles && candles.s, 'points:', seriesData.length);
    if (!seriesData.length) throw new Error('No candle data returned');
    if (!series) {
      await ensureChart();
      if (!series) throw new Error('Chart series not initialized');
    }
    series.setData(seriesData);
    console.log('series setData applied');

    const closes = candles.c || [];
    renderIndicators(closes, symbol);
    renderNews(news);
    updateTopCards(closes, symbol);
    lastCloses = closes;
    drawRsi(lastCloses);
    // EMA overlays
    const ema20On = document.getElementById('ema20-toggle');
    const ema50On = document.getElementById('ema50-toggle');
    const e20 = ema(closes, 20);
    const e50 = ema(closes, 50);
    // helper to convert close array to seriesData using same timestamps from candles
    const toOverlay = (vals) => (candles.t || []).map((t, i) => ({ time: t, value: vals[i] })).filter(d=>Number.isFinite(d.value));
    if (ema20On && ema20On.checked) {
      if (!ema20Series) ema20Series = chart.addLineSeries({ color: 'rgba(34,197,94,0.9)', lineWidth: 1.5 });
      ema20Series.setData(toOverlay(e20));
    } else if (ema20Series) {
      // hide by clearing data
      ema20Series.setData([]);
    }
    if (ema50On && ema50On.checked) {
      if (!ema50Series) ema50Series = chart.addLineSeries({ color: 'rgba(234,179,8,0.9)', lineWidth: 1.5 });
      ema50Series.setData(toOverlay(e50));
    } else if (ema50Series) {
      ema50Series.setData([]);
    }
    lastSymbol = symbol;
  } catch (err) {
    errorEl.textContent = (err && err.message) ? err.message : 'Failed to analyze symbol';
    errorEl.classList.remove('hidden');
  }
}

// Default load example
function setActiveTfButton(tf) {
  const group = document.getElementById('timeframe-group');
  if (!group) return;
  group.querySelectorAll('.tf-btn').forEach(btn => {
    const active = (btn.getAttribute('data-tf') || '').toUpperCase() === tf.toUpperCase();
    btn.classList.toggle('bg-indigo-600', active);
    btn.classList.toggle('text-white', active);
  });
}

window.addEventListener('DOMContentLoaded', () => {
  const defaultSymbol = (typeof localStorage!=='undefined' && localStorage.getItem('DEFAULT_SYMBOL')) || 'AAPL';
  analyze(defaultSymbol);
  // timeframe events
  const group = document.getElementById('timeframe-group');
  if (group) {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('.tf-btn');
      if (!btn) return;
      const tf = (btn.getAttribute('data-tf') || 'MAX').toUpperCase();
      currentTf = tf;
      setActiveTfButton(tf);
      if (lastSymbol) analyze(lastSymbol);
    });
    setActiveTfButton(currentTf);
  }
  const rsiToggle = document.getElementById('rsi-toggle');
  if (rsiToggle) {
    rsiToggle.addEventListener('change', () => drawRsi(lastCloses));
  }
  const ema20Toggle = document.getElementById('ema20-toggle');
  const ema50Toggle = document.getElementById('ema50-toggle');
  const onEmaToggle = () => { if (lastSymbol) analyze(lastSymbol); };
  ema20Toggle?.addEventListener('change', onEmaToggle);
  ema50Toggle?.addEventListener('change', onEmaToggle);
});

form?.addEventListener('submit', (e) => {
  e.preventDefault();
  const symbol = (input.value || '').trim().toUpperCase();
  if (!symbol) return;
  analyze(symbol);
});
