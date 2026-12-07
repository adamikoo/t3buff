/**
 * Freebuff grants a daily allowance in hours (30 h on the free plan) and spends
 * it per session at the rate of the chosen model. Its own clients show what is
 * left as a clock, not a percentage, so the bridge reports the same amounts and
 * T3 Code renders them as hours.
 */

/**
 * Freebucks are Freebuff's balance unit: one freebuck is one hour of balance.
 * The session response carries the daily window as `limit` and the balance as
 * `balance`/`remaining`, under a few names across server versions.
 */
export function readDailyHours(session) {
  if (!session || typeof session !== "object") return null;
  const freebucks = session.freebucks ?? null;
  const window = freebucks?.daily ?? freebucks?.window ?? session.freeWindows ?? null;
  const limit = firstNumber(window?.limit, window?.dayLimit, freebucks?.dailyLimit);
  if (limit === null || limit <= 0) return null;
  const remaining = firstNumber(
    window?.remaining,
    window?.balance,
    freebucks?.balance,
    freebucks?.remaining,
    session.balance,
  );
  const resetsAt = firstIso(window?.resetAt, window?.dayResetAt, session.dayResetAt, freebucks?.resetAt);
  return {
    label: typeof freebucks?.label === "string" && freebucks.label.trim() ? freebucks.label.trim() : "Daily hours",
    limitHours: limit,
    remainingHours: remaining === null ? limit : Math.max(0, Math.min(limit, remaining)),
    ...(resetsAt ? { resetsAt } : {}),
  };
}

/** T3 Code's HTTP quota-source response, one account, one hours window. */
export function toQuotaResponse(account) {
  return {
    version: 1,
    accounts: [
      {
        id: "freebuff",
        label: "Freebuff",
        providerInstanceId: "freebuff",
        windows: [
          {
            id: "daily-hours",
            kind: "session",
            label: account.label,
            usedPercent: percentUsed(account),
            unit: "hours",
            usedUnits: roundHours(account.limitHours - account.remainingHours),
            limitUnits: roundHours(account.limitHours),
            ...(account.resetsAt ? { resetsAt: account.resetsAt } : {}),
          },
        ],
      },
    ],
  };
}

/** `H:MM`, rounded down so the reading never buys more than it has. */
export function formatHoursClock(hours) {
  const totalMinutes = Math.max(0, Math.floor(hours * 60));
  return `${Math.floor(totalMinutes / 60)}:${String(totalMinutes % 60).padStart(2, "0")}`;
}

function percentUsed(account) {
  const used = (account.limitHours - account.remainingHours) / account.limitHours;
  return Math.max(0, Math.min(100, Math.round(used * 100)));
}

function roundHours(value) {
  return Math.round(Math.max(0, value) * 100) / 100;
}

function firstNumber(...values) {
  for (const value of values) {
    const number = typeof value === "string" ? Number(value) : value;
    if (typeof number === "number" && Number.isFinite(number)) return number;
  }
  return null;
}

function firstIso(...values) {
  for (const value of values) {
    if (typeof value === "string" && Number.isFinite(Date.parse(value))) return value;
  }
  return null;
}
