// assets/js/analytics.js
const PROXY_BASE = 'http://127.0.0.1:8000';
const form = document.getElementById('analytics-form');
const input = document.getElementById('analytics-input');
const err = document.getElementById('analytics-error');
const rsiEl = document.getElementById('rsi-value');
const emaEl = document.getElementById('ema-value');
const macdEl = document.getElementById('macd-value');
const detailsEl = document.getElementById('analytics-details');

function ema(values, period) {
  const k = 2 / (period + 1);
  const out = [];
  let prev;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (i === 0) prev = v; else prev = v * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function rsi(values, period = 14) {
  if (values.length < period + 1) return [];
  const gains = [], losses = [];
  for (let i = 1; i < values.length; i++) {
    const diff = values[i] - values[i-1];
    gains.push(Math.max(0, diff));
    losses.push(Math.max(0, -diff));
  }
  let avgGain = gains.slice(0, period).reduce((a,b)=>a+b,0)/period;
  let avgLoss = losses.slice(0, period).reduce((a,b)=>a+b,0)/period;
  const out = new Array(values.length).fill(null);
  out[period] = 100 - (100 / (1 + (avgGain/(avgLoss||1e-9))));
  for (let i = period+1; i < values.length; i++) {
    avgGain = (avgGain*(period-1) + gains[i-1]) / period;
    avgLoss = (avgLoss*(period-1) + losses[i-1]) / period;
    const rs = avgGain/(avgLoss||1e-9);
    out[i] = 100 - (100/(1+rs));
  }
  return out;
}

function macd(values, fast=12, slow=26, signal=9) {
  const emaFast = ema(values, fast);
  const emaSlow = ema(values, slow);
  const macdLine = values.map((_, i) => (emaFast[i] - emaSlow[i]));
  const signalLine = ema(macdLine, signal);
  const hist = macdLine.map((v, i) => v - signalLine[i]);
  return { macdLine, signalLine, hist };
}

async function fetchCandles(symbol) {
  const to = Math.floor(Date.now()/1000);
  const from = Math.floor((Date.now() - 10*365*24*3600*1000)/1000);
  const url = `${PROXY_BASE}/api/candles?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&resolution=D`;
  const res = await fetch(url);
  if (!res.ok) {
    const t = await res.text().catch(()=> '');
    throw new Error(`Candles error ${res.status}: ${t}`);
  }
  return res.json();
}

async function analyze(symbol) {
  try {
    err.classList.add('hidden');
    rsiEl.textContent = '--';
    emaEl.textContent = '--';
    macdEl.textContent = '--';
    detailsEl.innerHTML = '';

    const candles = await fetchCandles(symbol);
    if (!candles || candles.s !== 'ok') throw new Error('No candle data');
    const closes = candles.c || [];
    if (closes.length < 30) throw new Error('Not enough data');

    const rsiArr = rsi(closes, 14);
    const ema20 = ema(closes, 20);
    const { macdLine, signalLine, hist } = macd(closes);

    const last = closes.length - 1;
    const rsiVal = rsiArr[last] ?? rsiArr[last-1];
    const emaVal = ema20[last];
    const macdVal = macdLine[last] - signalLine[last];

    rsiEl.textContent = (rsiVal!=null) ? rsiVal.toFixed(2) : '--';
    emaEl.textContent = (emaVal!=null) ? emaVal.toFixed(2) : '--';
    macdEl.textContent = (macdVal!=null) ? macdVal.toFixed(4) : '--';

    detailsEl.innerHTML = `
      <div>Close: ${closes[last].toFixed(2)}</div>
      <div>EMA20: ${emaVal!=null ? emaVal.toFixed(2) : '--'}</div>
      <div>RSI14: ${rsiVal!=null ? rsiVal.toFixed(2) : '--'} (30=oversold, 70=overbought)</div>
      <div>MACD hist: ${hist[last].toFixed(4)}</div>
    `;
  } catch (e) {
    err.textContent = e.message || 'Analyze failed';
    err.classList.remove('hidden');
  }
}

form?.addEventListener('submit', (e)=>{
  e.preventDefault();
  const sym = (input.value||'').trim().toUpperCase();
  if (!sym) return;
  analyze(sym);
});

window.addEventListener('DOMContentLoaded', ()=>{
  analyze('AAPL');
});
