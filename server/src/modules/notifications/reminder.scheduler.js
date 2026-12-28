const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MIN_INTERVAL_MS = 1000;

/**
 * Lightweight interval-based scheduler for membership renewal reminders.
 * Disabled by default in tests and local dev; enable with
 * REMINDER_SCHEDULER_ENABLED=true and a staff JWT in REMINDER_SERVICE_TOKEN.
 */
export function createRenewalReminderScheduler({
  runCheck,
  intervalMs = DEFAULT_INTERVAL_MS,
  daysAhead = 7,
  channel = "in_app",
  logger = console,
} = {}) {
  if (typeof runCheck !== "function") {
    throw new TypeError("runCheck must be a function.");
  }

  const safeIntervalMs = Math.max(MIN_INTERVAL_MS, Number(intervalMs) || DEFAULT_INTERVAL_MS);
  let timer = null;
  let running = false;
  let lastRunAt = null;
  let lastResult = null;
  let lastError = null;
  let runs = 0;

  async function runNow() {
    if (running) {
      return { skipped: true, reason: "already_running" };
    }
    running = true;
    try {
      const result = await runCheck({ daysAhead, channel });
      lastRunAt = new Date().toISOString();
      lastResult = result;
      lastError = null;
      runs += 1;
      return { skipped: false, result };
    } catch (error) {
      lastRunAt = new Date().toISOString();
      lastError = error?.message || String(error);
      runs += 1;
      logger.error("Scheduled renewal reminder run failed:", lastError);
      return { skipped: false, error: lastError };
    } finally {
      running = false;
    }
  }

  function start({ runImmediately = false } = {}) {
    if (timer) {
      return false;
    }
    if (runImmediately) {
      void runNow();
    }
    timer = setInterval(() => {
      void runNow();
    }, safeIntervalMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    return true;
  }

  function stop() {
    if (!timer) {
      return false;
    }
    clearInterval(timer);
    timer = null;
    return true;
  }

  function getStatus() {
    return {
      active: Boolean(timer),
      running,
      intervalMs: safeIntervalMs,
      daysAhead,
      channel,
      runs,
      lastRunAt,
      lastResult,
      lastError,
    };
  }

  return { start, stop, runNow, getStatus };
}
