"""Unit tests for the forecasting add-on (no database needed: queries are faked).
Run from ml-service/:  python -m unittest discover tests
"""
import random
import unittest
from datetime import datetime, timedelta

from forecasting import RegistrationForecaster

NOW = datetime(2026, 12, 19, 12, 0)


def fake_db(target_event_regs, past_events=8, final_regs=40, seed=1):
    """Builds fake rows: past events whose registrations follow a late-skewed
    curve, plus one upcoming event (id 999) at 50% of its promotion window."""
    rng = random.Random(seed)
    past_rows = []
    for i in range(past_events):
        created = NOW - timedelta(days=100 + i * 10)
        start = created + timedelta(days=30)
        for _ in range(final_regs):
            u = rng.random() ** 0.55  # most people register late
            past_rows.append({"id": i, "created_at": created, "start_date": start, "registered_at": created + (start - created) * u})
    created = NOW - timedelta(days=15)
    event = {"id": 999, "title": "Upcoming", "organizer_id": 1, "start_date": NOW + timedelta(days=15), "created_at": created}
    regs = [{"registered_at": created + timedelta(days=15 * (k + 1) / (target_event_regs + 1))} for k in range(target_event_regs)]

    def query(sql, params):
        if "FROM events WHERE id" in sql:
            return [event]
        if "FROM participants WHERE event_id" in sql:
            return regs
        if "JOIN participants p ON p.event_id = e.id" in sql:
            return past_rows
        return []
    return query


class ForecastTests(unittest.TestCase):
    def make(self, regs, **kw):
        f = RegistrationForecaster("postgresql://unused")
        f._query = fake_db(regs, **kw)
        return f

    def test_booking_curve_scales_up_current_registrations(self):
        body, status = self.make(8).forecast(999, now=NOW)
        self.assertEqual(status, 200)
        self.assertEqual(body["method"], "booking_curve_isotonic")
        # At 50% of the window, a late-skewed curve has ~28% of final registrations
        self.assertGreater(body["predicted_final"], 8 * 2)
        self.assertLessEqual(body["interval"]["low"], body["predicted_final"])
        self.assertGreaterEqual(body["interval"]["high"], body["predicted_final"])

    def test_projection_never_decreases(self):
        body, _ = self.make(8).forecast(999, now=NOW)
        values = [p["predicted"] for p in body["projection"]]
        self.assertEqual(values, sorted(values))
        self.assertGreaterEqual(values[0], body["current"])

    def test_falls_back_without_history(self):
        body, _ = self.make(8, past_events=0).forecast(999, now=NOW)
        self.assertNotEqual(body["method"], "booking_curve_isotonic")
        self.assertGreaterEqual(body["predicted_final"], 8)

    def test_unknown_event(self):
        f = RegistrationForecaster("postgresql://unused")
        f._query = lambda sql, params: []
        body, status = f.forecast(1, now=NOW)
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
