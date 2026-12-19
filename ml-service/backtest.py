"""
Backtest of the registration forecaster (time-respecting, no look-ahead).

For every finished event with at least MIN_FINAL registrations, it pretends
"now" is 25%, 50% and 75% of the way through the event's promotion window,
asks the forecaster for a prediction using only data that existed at that
moment (past events that had already finished, and registrations so far), and
compares the prediction with the real final count.

It also scores a naive baseline (current / progress, i.e. "linear pace") so
the model's value can be judged, not just its error.

    python backtest.py --organizer 1
    python backtest.py --email demo@eventflow.dev
"""
import argparse
import json
import os
import statistics

import psycopg2
from psycopg2.extras import RealDictCursor
from dotenv import load_dotenv

from forecasting import RegistrationForecaster

CUTS = [0.25, 0.5, 0.75]
MIN_FINAL = 5


def load_events(db_url, organizer_id):
    conn = psycopg2.connect(db_url)
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                """
                SELECT e.id, e.title, e.created_at, e.start_date, COUNT(p.id) AS final
                FROM events e LEFT JOIN participants p ON p.event_id = e.id AND p.registered_at <= e.start_date
                WHERE e.organizer_id = %s AND e.start_date < NOW()
                GROUP BY e.id ORDER BY e.start_date
                """,
                (organizer_id,),
            )
            return cur.fetchall()
    finally:
        conn.close()


def organizer_id_for(db_url, email):
    conn = psycopg2.connect(db_url)
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", (email,))
            row = cur.fetchone()
            return row[0] if row else None
    finally:
        conn.close()


def run(db_url, organizer_id):
    forecaster = RegistrationForecaster(db_url)
    events = [e for e in load_events(db_url, organizer_id) if e["final"] >= MIN_FINAL]
    rows = []
    for e in events:
        window = e["start_date"] - e["created_at"]
        for cut in CUTS:
            now = e["created_at"] + window * cut
            body, status = forecaster.forecast(e["id"], now=now)
            if status != 200 or body.get("current", 0) == 0:
                continue  # nothing registered yet: no ratio-based forecast possible
            actual = int(e["final"])
            pred = body["predicted_final"]
            naive = body["current"] / cut
            rows.append({
                "event": e["title"], "cut": cut, "current": body["current"], "actual": actual,
                "predicted": pred, "low": body["interval"]["low"], "high": body["interval"]["high"],
                "method": body["method"], "naive": round(naive, 1),
                "ape": abs(pred - actual) / actual, "naive_ape": abs(naive - actual) / actual,
                "covered": body["interval"]["low"] <= actual <= body["interval"]["high"],
            })
    return events, rows


def summarise(rows):
    out = {}
    for cut in CUTS + ["all"]:
        sel = [r for r in rows if cut == "all" or r["cut"] == cut]
        if not sel:
            continue
        out[str(cut)] = {
            "forecasts": len(sel),
            "model_mape": round(100 * statistics.mean(r["ape"] for r in sel), 1),
            "model_median_ape": round(100 * statistics.median(r["ape"] for r in sel), 1),
            "naive_mape": round(100 * statistics.mean(r["naive_ape"] for r in sel), 1),
            "interval_coverage": round(100 * sum(r["covered"] for r in sel) / len(sel), 1),
            "methods": sorted({r["method"] for r in sel}),
        }
    return out


if __name__ == "__main__":
    load_dotenv()
    ap = argparse.ArgumentParser()
    ap.add_argument("--organizer", type=int)
    ap.add_argument("--email", default="demo@eventflow.dev")
    args = ap.parse_args()
    db_url = os.getenv("DATABASE_URL")
    oid = args.organizer or organizer_id_for(db_url, args.email)
    if not oid:
        raise SystemExit("Organizer not found. Run `npm run seed` in backend/ or pass --organizer.")
    events, rows = run(db_url, oid)
    summary = summarise(rows)
    print(f"Backtested {len(events)} finished events, {len(rows)} forecasts (organizer {oid})\n")
    print(f"{'point in window':<16}{'n':>4}{'model MAPE':>12}{'median APE':>12}{'naive MAPE':>12}{'range hit':>11}")
    for k, v in summary.items():
        label = "overall" if k == "all" else f"{int(float(k) * 100)}%"
        print(f"{label:<16}{v['forecasts']:>4}{v['model_mape']:>11}%{v['model_median_ape']:>11}%{v['naive_mape']:>11}%{v['interval_coverage']:>10}%")
    with open("backtest_results.json", "w") as f:
        json.dump({"organizer": oid, "summary": summary, "forecasts": rows}, f, indent=2, default=str)
    print("\nDetails saved to backtest_results.json")
