"""
EventFlow ML add-on: registration forecasting and activity anomaly detection.

Additive module: registered as a Flask Blueprint so the existing
recommendation endpoints in app.py stay exactly as they were.
"""
from datetime import datetime

import numpy as np
import pandas as pd
import psycopg2
from psycopg2.extras import RealDictCursor
from flask import Blueprint, jsonify
from sklearn.isotonic import IsotonicRegression


class RegistrationForecaster:
    """Predicts how many registrations an event will have by its start date.

    Primary method - booking curve (a "pickup" model, as used for airline and
    hotel bookings): from the organizer's past events, learn what fraction of
    final registrations is usually reached at each point of the promotion
    window (0% = published, 100% = event starts). An IsotonicRegression keeps
    that curve monotonic. Then:  predicted_final = current / curve(progress).
    The prediction band comes from how much past events deviated from the curve
    at a similar point in their own promotion window.

    Fallbacks, in order: linear pace (current / progress) with a wide range when
    there are fewer than 4 past events, then the organizer's average daily pace
    when nothing is registered yet. A Ridge-regression trend fallback was tried and
    removed: the backtest showed it did worse than plain linear pace.
    """


    def __init__(self, db_url):
        self.db_url = db_url

    def _query(self, sql, params):
        conn = psycopg2.connect(self.db_url)
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(sql, params)
                return cur.fetchall()
        finally:
            conn.close()

    def _organizer_pace(self, organizer_id, exclude_id):
        """Average registrations per day across the organizer's other events."""
        rows = self._query(
            """
            SELECT e.id,
                   GREATEST(EXTRACT(EPOCH FROM (LEAST(e.start_date, NOW()) - e.created_at)) / 86400, 1) AS days_live,
                   COUNT(p.id) AS regs
            FROM events e LEFT JOIN participants p ON p.event_id = e.id
            WHERE e.organizer_id = %s AND e.id <> %s
            GROUP BY e.id
            """,
            (organizer_id, exclude_id),
        )
        paces = [float(r["regs"]) / float(r["days_live"]) for r in rows if r["regs"]]
        return float(np.median(paces)) if paces else 0.5

    MIN_PAST_EVENTS = 4
    GRID = np.linspace(0.05, 1.0, 20)

    def _booking_curve(self, organizer_id, exclude_id, now):
        """Learn the organizer's booking curve from finished events with enough registrations."""
        rows = self._query(
            """
            SELECT e.id, e.created_at, e.start_date, p.registered_at
            FROM events e JOIN participants p ON p.event_id = e.id
            WHERE e.organizer_id = %s AND e.id <> %s AND e.start_date < %s
            """,
            (organizer_id, exclude_id, now),
        )
        if not rows:
            return None
        df = pd.DataFrame(rows)
        window = (df["start_date"] - df["created_at"]).dt.total_seconds()
        df["progress"] = ((df["registered_at"] - df["created_at"]).dt.total_seconds() / window).clip(0, 1)
        curves = []
        for _, g in df.groupby("id"):
            if len(g) < 5:
                continue
            final = len(g)
            curves.append([(g["progress"] <= p).sum() / final for p in self.GRID])
        if len(curves) < self.MIN_PAST_EVENTS:
            return None
        curves = np.array(curves)  # shape: events x grid
        x = np.repeat(self.GRID[None, :], len(curves), axis=0).ravel()
        iso = IsotonicRegression(y_min=0.01, y_max=1.0, increasing=True, out_of_bounds="clip").fit(x, curves.ravel())
        return {"model": iso, "curves": curves, "events": len(curves)}

    def forecast(self, event_id, now=None):
        now = now or datetime.now()
        events = self._query("SELECT id, title, organizer_id, start_date, created_at FROM events WHERE id = %s", (event_id,))
        if not events:
            return {"error": "Event not found"}, 404
        event = events[0]
        start, created = event["start_date"], event["created_at"]

        # Only registrations up to "now", so a backtest at a past moment can't see the future
        regs = self._query("SELECT registered_at FROM participants WHERE event_id = %s AND registered_at <= %s ORDER BY registered_at", (event_id, now))
        current = len(regs)
        horizon_end = start if start > now else now
        total_days = max((horizon_end - created).total_seconds() / 86400, 1)
        days_elapsed = max((min(now, start) - created).total_seconds() / 86400, 0)
        days_left = max((start - now).total_seconds() / 86400, 0)

        # Daily cumulative curve from publishing until today
        if regs:
            s = pd.Series(1, index=pd.to_datetime([r["registered_at"] for r in regs]))
            daily = s.resample("D").sum()
            idx = pd.date_range(pd.Timestamp(created).normalize(), pd.Timestamp(min(now, start)).normalize(), freq="D")
            cumulative = daily.reindex(idx, fill_value=0).cumsum()
        else:
            idx = pd.date_range(pd.Timestamp(created).normalize(), pd.Timestamp(min(now, start)).normalize(), freq="D")
            cumulative = pd.Series(0, index=idx)

        history = [{"date": d.strftime("%Y-%m-%d"), "registrations": int(v)} for d, v in cumulative.items()]

        if start <= now:
            return {
                "event_id": event_id, "title": event["title"], "status": "completed",
                "current": current, "predicted_final": current,
                "interval": {"low": current, "high": current},
                "method": "actual (event already started)", "history": history, "projection": [],
            }, 200

        progress = min(1.0, days_elapsed / max((start - created).total_seconds() / 86400, 1))
        curve = self._booking_curve(event["organizer_id"], event_id, now) if current > 0 else None
        expected_fraction = float(curve["model"].predict([progress])[0]) if curve else 0

        if curve and expected_fraction >= 0.03:
            predicted = current / expected_fraction
            # Band: how far past events were from the curve at the nearest grid point
            col = int(np.argmin(np.abs(self.GRID - progress)))
            fractions = np.clip(curve["curves"][:, col], 0.01, 1)
            lo_f, hi_f = np.percentile(fractions, [80, 20])  # 60% of past events fell in this range
            low, high = current / max(lo_f, expected_fraction), current / max(min(hi_f, expected_fraction), 0.01)
            remaining_days = int(np.ceil(days_left))
            window_days = max((start - created).total_seconds() / 86400, 1)
            future = np.array([
                predicted * float(curve["model"].predict([min(1.0, (days_elapsed + i + 1) / window_days)])[0])
                for i in range(remaining_days + 1)
            ])
            future = np.maximum.accumulate(np.maximum(future, current))
            projection = [
                {"date": (pd.Timestamp(min(now, start)).normalize() + pd.Timedelta(days=i + 1)).strftime("%Y-%m-%d"),
                 "predicted": round(float(v), 1)}
                for i, v in enumerate(future)
            ]
            return {
                "event_id": event_id, "title": event["title"], "status": "upcoming",
                "current": current, "days_left": round(days_left, 1),
                "progress": round(progress * 100, 1),
                "expected_fraction_now": round(expected_fraction * 100, 1),
                "predicted_final": int(round(predicted)),
                "interval": {"low": int(max(current, round(min(low, predicted)))), "high": int(round(max(high, predicted)))},
                "method": "booking_curve_isotonic",
                "confidence": "low" if current < 5 or progress < 0.2 else ("medium" if progress < 0.5 else "high"),
                "trained_on_events": curve["events"],
                "fit_r2": None,
                "history": history, "projection": projection,
            }, 200

        if current > 0 and progress >= 0.1:
            # Not enough past events for a booking curve. The backtest showed a
            # fitted trend (quadratic Ridge) overshoots here (54% error vs 33% for
            # simple pace), so use linear pace with a deliberately wide range.
            predicted = current / progress
            window_days = max((start - created).total_seconds() / 86400, 1)
            future = np.array([current + (predicted - current) * min(1.0, (i + 1) / max(days_left, 1)) for i in range(int(np.ceil(days_left)) + 1)])
            low, high = max(current, predicted * 0.7), predicted * 1.6
            projection = [
                {"date": (pd.Timestamp(min(now, start)).normalize() + pd.Timedelta(days=i + 1)).strftime("%Y-%m-%d"), "predicted": round(float(v), 1)}
                for i, v in enumerate(future)
            ]
            return {
                "event_id": event_id, "title": event["title"], "status": "upcoming",
                "current": current, "days_left": round(days_left, 1), "progress": round(progress * 100, 1),
                "predicted_final": int(round(predicted)),
                "interval": {"low": int(round(low)), "high": int(round(high))},
                "method": "linear_pace", "confidence": "low", "fit_r2": None,
                "history": history, "projection": projection,
            }, 200
        else:
            pace = self._organizer_pace(event["organizer_id"], event_id)
            future = np.array([current + pace * (i + 1) for i in range(int(np.ceil(days_left)) + 1)])
            predicted = float(future[-1]) if len(future) else float(current)
            residual_std = max(1.0, pace * 2)
            method = "historical_average_pace"
            r2 = None

        spread = residual_std * np.sqrt(max(days_left, 1)) * 1.28  # ~80% band
        projection = [
            {"date": (pd.Timestamp(min(now, start)).normalize() + pd.Timedelta(days=i + 1)).strftime("%Y-%m-%d"),
             "predicted": round(float(v), 1)}
            for i, v in enumerate(future)
        ]
        return {
            "event_id": event_id,
            "title": event["title"],
            "status": "upcoming",
            "current": current,
            "days_left": round(days_left, 1),
            "predicted_final": int(round(predicted)),
            "interval": {"low": int(max(current, round(predicted - spread))), "high": int(round(predicted + spread))},
            "method": method,
            "confidence": "low" if method == "historical_average_pace" or current < 5 else "medium",
            "fit_r2": round(r2, 3) if r2 is not None else None,
            "history": history,
            "projection": projection,
        }, 200


class ActivityAnomalyDetector:
    """Flags unusual days in an organizer's activity (views + registrations)
    using a robust z-score (median and MAD), which isn't thrown off by the
    spikes it is trying to find."""

    def __init__(self, db_url):
        self.db_url = db_url

    def detect(self, organizer_id, days=60, threshold=3.0):
        conn = psycopg2.connect(self.db_url)
        try:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    SELECT DATE(a.timestamp) AS day, COUNT(*) AS activity
                    FROM activity_logs a JOIN events e ON e.id = a.event_id
                    WHERE e.organizer_id = %s AND a.timestamp > NOW() - (%s || ' days')::interval
                    GROUP BY DATE(a.timestamp) ORDER BY day
                    """,
                    (organizer_id, str(days)),
                )
                rows = cur.fetchall()
        finally:
            conn.close()

        if len(rows) < 7:
            return {"anomalies": [], "message": "Need at least 7 days of activity to detect anomalies", "series": []}

        s = pd.Series({pd.Timestamp(r["day"]): int(r["activity"]) for r in rows})
        s = s.reindex(pd.date_range(s.index.min(), s.index.max(), freq="D"), fill_value=0)
        median = float(s.median())
        mad = float((s - median).abs().median()) or 1.0
        z = 0.6745 * (s - median) / mad
        anomalies = [
            {"date": d.strftime("%Y-%m-%d"), "activity": int(s[d]), "score": round(float(z[d]), 2),
             "type": "spike" if z[d] > 0 else "drop"}
            for d in s.index if abs(z[d]) >= threshold
        ]
        return {
            "baseline_daily_activity": median,
            "anomalies": anomalies[-10:],
            "series": [{"date": d.strftime("%Y-%m-%d"), "activity": int(v)} for d, v in s.items()],
        }


def create_blueprint(db_url):
    bp = Blueprint("forecasting", __name__)
    forecaster = RegistrationForecaster(db_url)
    detector = ActivityAnomalyDetector(db_url)

    @bp.route("/forecast/<int:event_id>", methods=["GET"])
    def forecast(event_id):
        try:
            body, status = forecaster.forecast(event_id)
            return jsonify(body), status
        except Exception as e:  # keep the service alive on bad data
            return jsonify({"error": str(e)}), 500

    @bp.route("/anomalies/<int:organizer_id>", methods=["GET"])
    def anomalies(organizer_id):
        try:
            return jsonify(detector.detect(organizer_id)), 200
        except Exception as e:
            return jsonify({"error": str(e)}), 500

    return bp
