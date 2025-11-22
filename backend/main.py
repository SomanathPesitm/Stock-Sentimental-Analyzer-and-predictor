import os
from typing import Optional
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
import httpx
from dotenv import load_dotenv
from pathlib import Path
import time
from datetime import datetime
from urllib.parse import quote_plus
import xml.etree.ElementTree as ET

# Explicitly load .env from the backend directory to avoid CWD issues
ENV_PATH = Path(__file__).parent / ".env"
print("[startup] Loading .env from:", str(ENV_PATH))
print("[startup] .env exists:", ENV_PATH.exists())
load_dotenv(dotenv_path=ENV_PATH)

FINNHUB_API_KEY = os.getenv("FINNHUB_API_KEY")
if not FINNHUB_API_KEY:
    # Allow starting the server without key, but fail at request-time
    pass

app = FastAPI(title="Stock Analyzer Backend Proxy", version="0.1.0")

# Log whether the key is present (without printing it)
print("[startup] FINNHUB_API_KEY loaded:", bool(FINNHUB_API_KEY))

# CORS: allow all origins in local development to avoid port mismatches
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/debug/env")
async def debug_env():
    # For local debugging only; do not expose in production
    return {"FINNHUB_API_KEY_present": bool(FINNHUB_API_KEY)}


@app.get("/api/candles")
async def get_candles(
    symbol: str,
    from_ts: int = Query(..., alias="from"),
    to_ts: int = Query(..., alias="to"),
    resolution: str = "D",
):
    async def stooq_fallback(sym: str):
        # Map US symbol to stooq format (e.g., aapl.us)
        stooq_sym = f"{sym.lower()}.us"
        stooq_url = "https://stooq.com/q/d/l/"
        params = {"s": stooq_sym, "i": "d"}
        async with httpx.AsyncClient(timeout=30) as client:
            rs = await client.get(stooq_url, params=params)
            if rs.status_code != 200:
                print("[stooq] error:", rs.status_code, rs.text)
                raise HTTPException(status_code=rs.status_code, detail=rs.text)
            csv = rs.text.strip().splitlines()
        if len(csv) <= 1:
            return {"s": "no_data", "t": [], "c": []}
        ts, closes = [], []
        for line in csv[1:]:
            parts = line.split(',')
            if len(parts) < 5:
                continue
            date, _o, _h, _l, c = parts[:5]
            if not c or c == '0':
                continue
            try:
                t = int(__import__('datetime').datetime.strptime(date, "%Y-%m-%d").timestamp())
                ts.append(t)
                closes.append(float(c))
            except Exception:
                continue
        if not ts or not closes:
            return {"s": "no_data", "t": [], "c": []}
        return {"s": "ok", "t": ts, "c": closes}

    async def yahoo_fallback(sym: str):
        # Try Yahoo Finance v8 chart API for broader coverage (e.g., NSE/BSE)
        # Candidates: as-is, .NS, .BO (NSE, BSE)
        candidates = []
        s_up = sym.upper()
        if '.' in s_up:
            candidates.append(s_up)
        else:
            candidates.extend([s_up, f"{s_up}.NS", f"{s_up}.BO"])  # try raw, NSE, then BSE
        headers = {"User-Agent": "Mozilla/5.0"}
        async with httpx.AsyncClient(timeout=30, headers=headers) as client:
            for cand in candidates:
                url = f"https://query1.finance.yahoo.com/v8/finance/chart/{cand}"
                params = {"interval": "1d", "range": "10y"}
                try:
                    r = await client.get(url, params=params)
                    if r.status_code != 200:
                        continue
                    data = r.json()
                    res = (data or {}).get("chart", {}).get("result") or []
                    if not res:
                        continue
                    result0 = res[0]
                    timestamps = result0.get("timestamp") or []
                    indicators = result0.get("indicators", {}).get("quote") or []
                    closes = (indicators[0].get("close") if indicators else []) or []
                    # Filter out None values keeping alignment
                    t_out, c_out = [], []
                    for t, c in zip(timestamps, closes):
                        if c is None:
                            continue
                        t_out.append(int(t))
                        c_out.append(float(c))
                    if t_out and c_out:
                        return {"s": "ok", "t": t_out, "c": c_out}
                except Exception as e:
                    print("[yahoo] error for", cand, e)
                    continue
        return {"s": "no_data", "t": [], "c": []}

    # Try Finnhub first; on error, fall back to Stooq for US and Yahoo for others
    params = {
        "symbol": symbol,
        "resolution": resolution,
        "from": from_ts,
        "to": to_ts,
        "token": FINNHUB_API_KEY,
    }
    fh_url = "https://finnhub.io/api/v1/stock/candle"
    async with httpx.AsyncClient(timeout=30) as client:
        try:
            r = await client.get(fh_url, params=params)
            if r.status_code == 200:
                return r.json()
            print("[candles] upstream error:", r.status_code, r.text)
            # fall through to stooq
        except Exception as e:
            print("[candles] finnhub request failed:", e)
    # Heuristic: if symbol looks US (no dot), try Stooq .us first
    if '.' not in symbol:
        stq = await stooq_fallback(symbol)
        if stq.get('s') == 'ok':
            return stq
        # else try Yahoo
        yah = await yahoo_fallback(symbol)
        return yah
    else:
        # Non-US or explicitly qualified symbol -> try Yahoo directly
        yah = await yahoo_fallback(symbol)
        if yah.get('s') == 'ok':
            return yah
        # As a last resort, try Stooq US if someone passed e.g. MSFT.US
        stq = await stooq_fallback(symbol.split('.')[0])
        return stq


@app.get("/api/news")
async def get_news(
    symbol: str,
    from_date: str = Query(..., alias="from"),
    to_date: str = Query(..., alias="to"),
):
    async def normalize(items):
        out = []
        for it in items or []:
            dt = it.get("datetime")
            try:
                if isinstance(dt, (int, float)):
                    ts = int(dt)
                elif isinstance(dt, str):
                    ts = int(datetime.fromisoformat(dt.replace("Z", "+00:00")).timestamp())
                else:
                    ts = int(time.time())
            except Exception:
                ts = int(time.time())
            out.append({
                "datetime": ts,
                "source": it.get("source") or it.get("site") or "News",
                "headline": it.get("headline") or it.get("title") or "Article",
                "url": it.get("url") or it.get("link") or "#",
            })
        return out

    async def google_news_fallback(sym: str):
        q = f"{sym} stock"
        rss_url = f"https://news.google.com/rss/search?q={quote_plus(q)}&hl=en-IN&gl=IN&ceid=IN:en"
        try:
            async with httpx.AsyncClient(timeout=30, headers={"User-Agent": "Mozilla/5.0"}) as client:
                r = await client.get(rss_url)
                if r.status_code != 200:
                    return []
                root = ET.fromstring(r.text)
                items = []
                for item in root.findall(".//item"):
                    title = (item.findtext("title") or "").strip()
                    link = (item.findtext("link") or "").strip()
                    pub = (item.findtext("pubDate") or "").strip()
                    try:
                        ts = int(datetime.strptime(pub, "%a, %d %b %Y %H:%M:%S %Z").timestamp())
                    except Exception:
                        ts = int(time.time())
                    items.append({"headline": title, "url": link, "datetime": ts, "source": "Google News"})
                return items[:20]
        except Exception as e:
            print("[news/google] error:", e)
            return []

    async def yahoo_news_fallback(sym: str):
        # Try Yahoo legacy RSS (may not always work). We'll attempt NSE/BSE forms first.
        candidates = []
        s_up = sym.upper()
        if '.' in s_up:
            candidates.append(s_up)
        else:
            candidates.extend([f"{s_up}.NS", f"{s_up}.BO", s_up])
        items_all = []
        async with httpx.AsyncClient(timeout=30, headers={"User-Agent": "Mozilla/5.0"}) as client:
            for cand in candidates:
                rss = f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={quote_plus(cand)}&region=IN&lang=en-US"
                try:
                    r = await client.get(rss)
                    if r.status_code != 200:
                        continue
                    root = ET.fromstring(r.text)
                    for item in root.findall(".//item"):
                        title = (item.findtext("title") or "").strip()
                        link = (item.findtext("link") or "").strip()
                        pub = (item.findtext("pubDate") or "").strip()
                        try:
                            ts = int(datetime.strptime(pub, "%a, %d %b %Y %H:%M:%S %z").timestamp())
                        except Exception:
                            ts = int(time.time())
                        items_all.append({"headline": title, "url": link, "datetime": ts, "source": "Yahoo Finance"})
                    if items_all:
                        break
                except Exception as e:
                    print("[news/yahoo] error for", cand, e)
                    continue
        return items_all[:20]

    # 1) Try Finnhub if key available
    if FINNHUB_API_KEY:
        params = {"symbol": symbol, "from": from_date, "to": to_date, "token": FINNHUB_API_KEY}
        url = "https://finnhub.io/api/v1/company-news"
        async with httpx.AsyncClient(timeout=30) as client:
            r = await client.get(url, params=params)
            if r.status_code == 200:
                data = r.json()
                norm = await normalize(data)
                if norm:
                    return norm
            else:
                print("[news] upstream error:", r.status_code, r.text)

    # 2) Fallbacks for non-US: Yahoo RSS then Google News RSS
    y_items = await yahoo_news_fallback(symbol)
    if y_items:
        return await normalize(y_items)
    g_items = await google_news_fallback(symbol)
    if g_items:
        return await normalize(g_items)

    # 3) No data
    return []


@app.get("/api/predict")
async def predict(symbol: str):
    """Simple next-day prediction based on recent candles.
    Pipeline: fetch candles via our own endpoint -> compute SMA20 slope, daily change, volatility -> combine.
    Returns: {symbol, prediction_pct, label, confidence, reasons}
    """
    now = int(time.time())
    from_ts = now - 10 * 365 * 24 * 3600
    params = {"symbol": symbol, "from": from_ts, "to": now, "resolution": "D"}
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.get("http://127.0.0.1:8000/api/candles", params=params)
        if r.status_code != 200:
            raise HTTPException(status_code=r.status_code, detail=r.text)
        candles = r.json()
    if not candles or candles.get("s") != "ok" or not candles.get("c"):
        return {
            "symbol": symbol,
            "prediction_pct": 0.0,
            "label": "Hold",
            "confidence": 0.3,
            "reasons": ["Insufficient data"],
        }
    closes = candles["c"]
    if len(closes) < 5:
        return {
            "symbol": symbol,
            "prediction_pct": 0.0,
            "label": "Hold",
            "confidence": 0.3,
            "reasons": ["Not enough history"],
        }

    def pct(a, b):
        try:
            return (a - b) / b * 100.0
        except Exception:
            return 0.0

    n = len(closes)
    last = closes[-1]
    prev = closes[-2]
    chg = pct(last, prev)
    w = min(20, n)
    s20 = sum(closes[-w:]) / w
    s20_prev = sum(closes[-w-1:-1]) / w if n > w else s20
    slope = pct(s20, s20_prev)

    rets = []
    for i in range(1, n):
        if closes[i-1] != 0:
            rets.append((closes[i] - closes[i-1]) / closes[i-1] * 100.0)
    import math
    window = rets[-30:] if len(rets) >= 30 else rets
    if window:
        mean = sum(window) / len(window)
        var = sum((x - mean) ** 2 for x in window) / len(window)
        vol = math.sqrt(var)
    else:
        vol = 0.0

    pred = 0.6 * slope + 0.4 * chg
    if pred > 0.5:
        label = "Buy"
    elif pred < -0.5:
        label = "Sell"
    else:
        label = "Hold"
    confidence = max(0.1, min(0.95, 1.0 - min(vol, 10) / 12.0))

    reasons = [
        f"SMA20 slope: {slope:.2f}%",
        f"Last daily change: {chg:.2f}%",
        f"Volatility (30d): {vol:.2f}%",
    ]

    return {
        "symbol": symbol,
        "prediction_pct": round(pred, 2),
        "label": label,
        "confidence": round(confidence, 2),
        "reasons": reasons,
    }
