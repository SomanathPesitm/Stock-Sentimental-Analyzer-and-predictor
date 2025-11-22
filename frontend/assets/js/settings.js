// assets/js/settings.js
const msg = document.getElementById('settings-msg');
const themeBtn = document.getElementById('theme-toggle');
const defSymIn = document.getElementById('default-symbol');
const saveDefBtn = document.getElementById('save-default-symbol');
const fhIn = document.getElementById('finnhub-key');
const saveFhBtn = document.getElementById('save-finnhub-key');
const clearFhBtn = document.getElementById('clear-finnhub-key');

function showMsg(text) {
  msg.textContent = text;
  msg.classList.remove('hidden');
  setTimeout(()=> msg.classList.add('hidden'), 2000);
}

// Theme toggle
themeBtn?.addEventListener('click', ()=>{
  document.documentElement.classList.toggle('dark');
  showMsg('Theme toggled');
});

// Default symbol
saveDefBtn?.addEventListener('click', ()=>{
  const val = (defSymIn.value||'').trim().toUpperCase();
  if (!val) { showMsg('Enter a symbol'); return; }
  localStorage.setItem('DEFAULT_SYMBOL', val);
  showMsg('Default symbol saved');
});

// Finnhub key
saveFhBtn?.addEventListener('click', ()=>{
  const val = (fhIn.value||'').trim();
  if (!val) { showMsg('Paste a key first'); return; }
  localStorage.setItem('FINNHUB_KEY', val);
  showMsg('Finnhub key saved (browser only)');
});
clearFhBtn?.addEventListener('click', ()=>{
  localStorage.removeItem('FINNHUB_KEY');
  showMsg('Finnhub key cleared');
});

// Prefill on load
window.addEventListener('DOMContentLoaded', ()=>{
  defSymIn.value = localStorage.getItem('DEFAULT_SYMBOL') || '';
  fhIn.value = localStorage.getItem('FINNHUB_KEY') || '';
});
