// assets/js/portfolio.js
const PROXY_BASE = 'http://127.0.0.1:8000';
const form = document.getElementById('position-form');
const symIn = document.getElementById('pos-symbol');
const qtyIn = document.getElementById('pos-qty');
const priceIn = document.getElementById('pos-price');
const notesIn = document.getElementById('pos-notes');
const err = document.getElementById('pos-error');
const tbody = document.getElementById('pos-tbody');
const groupTbody = document.getElementById('group-tbody');
const groupToggle = document.getElementById('group-toggle');
const positionsView = document.getElementById('positions-view');
const groupedView = document.getElementById('grouped-view');
const totalCostEl = document.getElementById('total-cost');
const totalValueEl = document.getElementById('total-value');
const totalPlEl = document.getElementById('total-pl');
const exportBtn = document.getElementById('export-btn');
const importBtn = document.getElementById('import-btn');
const importFile = document.getElementById('import-file');

function loadPositions() {
  try {
    const raw = localStorage.getItem('PORTFOLIO');
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
function savePositions(list) {
  localStorage.setItem('PORTFOLIO', JSON.stringify(list));
}

async function lastClose(symbol) {
  const to = Math.floor(Date.now()/1000);
  const from = to - 365*24*3600*2; // 2 years window
  const url = `${PROXY_BASE}/api/candles?symbol=${encodeURIComponent(symbol)}&from=${from}&to=${to}&resolution=D`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const data = await res.json();
  if (!data || data.s !== 'ok' || !Array.isArray(data.c) || !data.c.length) return null;
  return data.c[data.c.length-1];
}

async function render() {
  const list = loadPositions();
  tbody.innerHTML = '';
  let totalCost = 0;
  let totalValue = 0;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const last = await lastClose(p.symbol).catch(()=>null);
    const pl = (last!=null) ? (last - p.price) * p.qty : null;
    const plText = (pl==null) ? '--' : `${pl>=0?'+':''}${pl.toFixed(2)}`;
    const priceText = (last==null) ? '--' : last.toFixed(2);
    if (last!=null) {
      totalCost += p.price * p.qty;
      totalValue += last * p.qty;
    }
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="py-2 pr-4">${p.symbol}</td>
      <td class="py-2 pr-4">${p.qty}</td>
      <td class="py-2 pr-4">${p.price.toFixed(2)}</td>
      <td class="py-2 pr-4">${priceText}</td>
      <td class="py-2 pr-4 ${pl>0?'text-green-400':(pl<0?'text-red-400':'')} ">${plText}</td>
      <td class="py-2 pr-4">${p.notes||''}</td>
      <td class="py-2 pr-4">
        <button data-idx="${i}" class="px-3 py-1 bg-gray-700 hover:bg-gray-600 rounded delete-pos">Delete</button>
      </td>
    `;
    tbody.appendChild(tr);
  }
  // Totals
  const totalPl = totalValue - totalCost;
  if (totalCostEl) totalCostEl.textContent = totalCost ? totalCost.toFixed(2) : '--';
  if (totalValueEl) totalValueEl.textContent = totalValue ? totalValue.toFixed(2) : '--';
  if (totalPlEl) {
    totalPlEl.textContent = totalValue ? `${totalPl>=0?'+':''}${totalPl.toFixed(2)}` : '--';
    totalPlEl.classList.toggle('text-green-400', totalPl>0);
    totalPlEl.classList.toggle('text-red-400', totalPl<0);
  }
  tbody.querySelectorAll('.delete-pos').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.getAttribute('data-idx'));
      const list = loadPositions();
      list.splice(idx,1);
      savePositions(list);
      render();
    });
  });
}

function groupBySymbol(list) {
  const map = new Map();
  for (const p of list) {
    const key = p.symbol.toUpperCase();
    const row = map.get(key) || { symbol: key, qty: 0, cost: 0 };
    row.qty += Number(p.qty)||0;
    row.cost += (Number(p.price)||0) * (Number(p.qty)||0);
    map.set(key, row);
  }
  return Array.from(map.values());
}

async function renderGrouped() {
  const list = loadPositions();
  const groups = groupBySymbol(list);
  groupTbody.innerHTML = '';
  // cache closes per symbol for this render
  const cache = new Map();
  async function getClose(sym) {
    if (cache.has(sym)) return cache.get(sym);
    const val = await lastClose(sym).catch(()=>null);
    cache.set(sym, val);
    return val;
  }
  let totalCost = 0, totalValue = 0;
  for (const g of groups) {
    const last = await getClose(g.symbol);
    const avgCost = g.qty ? (g.cost / g.qty) : 0;
    const pl = (last!=null) ? (last - avgCost) * g.qty : null;
    const priceText = (last==null) ? '--' : last.toFixed(2);
    const plText = (pl==null) ? '--' : `${pl>=0?'+':''}${pl.toFixed(2)}`;
    if (last!=null) {
      totalCost += g.cost;
      totalValue += last * g.qty;
    }
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="py-2 pr-4">${g.symbol}</td>
      <td class="py-2 pr-4">${g.qty}</td>
      <td class="py-2 pr-4">${avgCost.toFixed(2)}</td>
      <td class="py-2 pr-4">${priceText}</td>
      <td class="py-2 pr-4 ${pl>0?'text-green-400':(pl<0?'text-red-400':'')}">${plText}</td>
    `;
    groupTbody.appendChild(tr);
  }
  const totalPl = totalValue - totalCost;
  if (totalCostEl) totalCostEl.textContent = totalCost ? totalCost.toFixed(2) : '--';
  if (totalValueEl) totalValueEl.textContent = totalValue ? totalValue.toFixed(2) : '--';
  if (totalPlEl) {
    totalPlEl.textContent = totalValue ? `${totalPl>=0?'+':''}${totalPl.toFixed(2)}` : '--';
    totalPlEl.classList.toggle('text-green-400', totalPl>0);
    totalPlEl.classList.toggle('text-red-400', totalPl<0);
  }
}

form?.addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    err.classList.add('hidden');
    const symbol = (symIn.value||'').trim().toUpperCase();
    const qty = parseInt(qtyIn.value, 10);
    const price = parseFloat(priceIn.value);
    const notes = (notesIn.value||'').trim();
    if (!symbol || !(qty>0) || !(price>=0)) throw new Error('Invalid input');
    const list = loadPositions();
    list.push({ symbol, qty, price, notes });
    savePositions(list);
    symIn.value=''; qtyIn.value=''; priceIn.value=''; notesIn.value='';
    render();
  } catch (e) {
    err.textContent = e.message || 'Failed to add position';
    err.classList.remove('hidden');
  }
});

window.addEventListener('DOMContentLoaded', () => {
  render();
  exportBtn?.addEventListener('click', ()=>{
    const list = loadPositions();
    const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'portfolio.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
  importBtn?.addEventListener('click', ()=> importFile?.click());
  importFile?.addEventListener('change', async () => {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('Invalid JSON');
      // minimal validation
      data.forEach(p=>{ if(!p.symbol||!p.qty||p.price==null) throw new Error('Invalid row'); });
      savePositions(data);
      await render();
      importFile.value = '';
    } catch (e) {
      err.textContent = e.message || 'Import failed';
      err.classList.remove('hidden');
    }
  });
  // group toggle behavior
  groupToggle?.addEventListener('change', async ()=>{
    const grouped = groupToggle.checked;
    positionsView.classList.toggle('hidden', grouped);
    groupedView.classList.toggle('hidden', !grouped);
    if (grouped) await renderGrouped(); else await render();
  });
});
