import assert from "node:assert/strict";
import test from "node:test";
import { createRenewalReminderScheduler } from "../src/modules/notifications/reminder.scheduler.js";

test("createRenewalReminderScheduler runs checks, reports status, and guards against bad args", async () => {
  assert.throws(() => createRenewalReminderScheduler({}), TypeError);

  const calls = [];
  const scheduler = createRenewalReminderScheduler({
    intervalMs: 60_000,
    daysAhead: 10,
    channel: "email",
    runCheck: async (args) => {
      calls.push(args);
      return { checked: 3, dueCount: 1, remindersSent: 1 };
    },
  });

  assert.equal(scheduler.getStatus().active, false);
  const runResult = await scheduler.runNow();
  assert.equal(runResult.skipped, false);
  assert.equal(runResult.result.remindersSent, 1);
  assert.deepEqual(calls, [{ daysAhead: 10, channel: "email" }]);

  assert.equal(scheduler.start(), true);
  assert.equal(scheduler.start(), false); // Already started
  assert.equal(scheduler.getStatus().active, true);
  assert.equal(scheduler.getStatus().runs, 1);
  assert.equal(scheduler.getStatus().lastError, null);
  assert.equal(scheduler.stop(), true);
  assert.equal(scheduler.stop(), false);
});

test("createRenewalReminderScheduler isolates errors and skips overlapping runs", async () => {
  let resolveRun;
  const slowScheduler = createRenewalReminderScheduler({
    runCheck: () => new Promise((resolve) => {
      resolveRun = resolve;
    }),
  });

  const first = slowScheduler.runNow();
  const second = await slowScheduler.runNow();
  assert.equal(second.skipped, true);
  assert.equal(second.reason, "already_running");
  resolveRun({ remindersSent: 0 });
  await first;

  const failingScheduler = createRenewalReminderScheduler({
    logger: { error() {} },
    runCheck: async () => {
      throw new Error("Simulated DB outage");
    },
  });

  const failed = await failingScheduler.runNow();
  assert.equal(failed.skipped, false);
  assert.equal(failed.error, "Simulated DB outage");
  assert.equal(failingScheduler.getStatus().lastError, "Simulated DB outage");
});
