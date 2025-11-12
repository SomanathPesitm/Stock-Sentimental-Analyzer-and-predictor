import os
from typing import Optional
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
import httpx
from dotenv import load_dotenv
from pathlib import Path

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
    if not FINNHUB_API_KEY:
        raise HTTPException(status_code=500, detail="FINNHUB_API_KEY not configured in environment")

    params = {"symbol": symbol, "from": from_date, "to": to_date, "token": FINNHUB_API_KEY}
    url = "https://finnhub.io/api/v1/company-news"
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.get(url, params=params)
        if r.status_code != 200:
            print("[news] upstream error:", r.status_code, r.text)
            raise HTTPException(status_code=r.status_code, detail=r.text)
        return r.json()
