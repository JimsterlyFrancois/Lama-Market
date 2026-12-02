import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_GPS_ACCURACY_METERS,
  formatPositionAccuracy,
  getPositionAccuracy,
  isPrecisePosition,
} from "../src/lib/geolocation.js";

test("accepts only measured and sufficiently precise positions", () => {
  assert.equal(MAX_GPS_ACCURACY_METERS, 1000);
  assert.equal(isPrecisePosition({ coords: { accuracy: 85 } }), true);
  assert.equal(isPrecisePosition({ coords: { accuracy: 1000 } }), true);
  assert.equal(isPrecisePosition({ coords: { accuracy: 1200 } }), false);
  assert.equal(isPrecisePosition({ coords: {} }), false);
  assert.equal(isPrecisePosition(null), false);
});

test("formats GPS accuracy for clear user feedback", () => {
  assert.equal(getPositionAccuracy({ coords: { accuracy: 72.4 } }), 72.4);
  assert.equal(getPositionAccuracy({ coords: { accuracy: 0 } }), null);
  assert.equal(formatPositionAccuracy(72.4), "±72 m");
  assert.equal(formatPositionAccuracy(12500), "±12.5 km");
});
