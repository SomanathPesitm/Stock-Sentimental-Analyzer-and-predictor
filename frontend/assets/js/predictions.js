// assets/js/predictions.js
const form = document.getElementById('predict-form');
const input = document.getElementById('predict-input');
const err = document.getElementById('predict-error');
const pctEl = document.getElementById('pred-pct');
const labelEl = document.getElementById('pred-label');
const confEl = document.getElementById('pred-conf');
const reasonsEl = document.getElementById('pred-reasons');

const PROXY_BASE = 'http://127.0.0.1:8000';

async function doPredict(symbol) {
  try {
    err.classList.add('hidden');
    pctEl.textContent = '--';
    labelEl.textContent = '--';
    confEl.textContent = '--';
    reasonsEl.innerHTML = '';

    const url = `${PROXY_BASE}/api/predict?symbol=${encodeURIComponent(symbol)}`;
    const res = await fetch(url);
    if (!res.ok) {
      const t = await res.text().catch(()=>'');
      throw new Error(`Prediction error ${res.status}: ${t}`);
    }
    const data = await res.json();
    const pct = data.prediction_pct ?? 0;
    const label = data.label ?? 'Hold';
    const conf = data.confidence ?? 0;
    const reasons = Array.isArray(data.reasons) ? data.reasons : [];

    pctEl.textContent = `${pct>=0?'+':''}${pct.toFixed(2)}%`;
    labelEl.textContent = label;
    confEl.textContent = conf.toFixed(2);
    reasonsEl.innerHTML = reasons.map(r=>`<li>${r}</li>`).join('');
  } catch (e) {
    err.textContent = e.message || 'Prediction failed';
    err.classList.remove('hidden');
  }
}

form?.addEventListener('submit', (e)=>{
  e.preventDefault();
  const sym = (input.value||'').trim().toUpperCase();
  if (!sym) return;
  doPredict(sym);
});

window.addEventListener('DOMContentLoaded', ()=>{
  doPredict('AAPL');
});
