import assert from "node:assert/strict";
import test from "node:test";

import { formatHoursClock, readDailyHours, toQuotaResponse } from "../src/usage.mjs";

test("a daily Freebuff allowance reads as hours left and hours granted", () => {
  const balance = readDailyHours({
    freebucks: { daily: { limit: 30, remaining: 24.25, resetAt: "2026-12-08T08:00:00.000Z" } },
  });
  assert.deepEqual(balance, {
    label: "Daily hours",
    limitHours: 30,
    remainingHours: 24.25,
    resetsAt: "2026-12-08T08:00:00.000Z",
  });
});

test("older session shapes still resolve a daily window", () => {
  const balance = readDailyHours({ freeWindows: { dayLimit: 5, dayUsed: 1 }, dayResetAt: "2026-12-08T00:00:00.000Z" });
  assert.equal(balance.limitHours, 5);
  assert.equal(balance.remainingHours, 5);
});

test("a response without a daily allowance is unavailable rather than zero", () => {
  assert.equal(readDailyHours({ status: "none" }), null);
  assert.equal(readDailyHours(null), null);
  assert.equal(readDailyHours({ freebucks: { daily: { limit: 0, remaining: 0 } } }), null);
});

test("the quota source reports hours, not only a percentage", () => {
  const response = toQuotaResponse({ label: "Daily hours", limitHours: 30, remainingHours: 24.25 });
  const window = response.accounts[0].windows[0];
  assert.equal(response.version, 1);
  assert.equal(window.unit, "hours");
  assert.equal(window.limitUnits, 30);
  assert.equal(window.usedUnits, 5.75);
  assert.equal(window.usedPercent, 19);
  assert.equal(window.kind, "session");
});

test("the remainder rounds down so a balance never reads as more than it buys", () => {
  assert.equal(formatHoursClock(24.25), "24:15");
  assert.equal(formatHoursClock(0.999), "0:59");
  assert.equal(formatHoursClock(30), "30:00");
  assert.equal(formatHoursClock(-2), "0:00");
});
