import { createApp } from "./app.js";
import { createSupabaseClient } from "./config/supabase.js";
import { defaultNotificationService } from "./modules/notifications/notification.service.js";
import { createRenewalReminderScheduler } from "./modules/notifications/reminder.scheduler.js";

const port = Number(process.env.PORT || 4000);
const app = createApp();

let scheduler = null;
if (process.env.REMINDER_SCHEDULER_ENABLED === "true") {
  const serviceToken = process.env.REMINDER_SERVICE_TOKEN;
  if (!serviceToken) {
    console.warn(
      "REMINDER_SCHEDULER_ENABLED=true requires REMINDER_SERVICE_TOKEN (a staff JWT) because this API does not use a service-role key. Automatic reminders are paused.",
    );
  } else {
    const intervalMs = Number(process.env.REMINDER_INTERVAL_MS || 24 * 60 * 60 * 1000);
    const daysAhead = Number(process.env.REMINDER_DAYS_AHEAD || 7);
    const channel = process.env.REMINDER_CHANNEL || "in_app";
    scheduler = createRenewalReminderScheduler({
      intervalMs,
      daysAhead,
      channel,
      runCheck: ({ daysAhead: days, channel: ch }) => {
        const supabase = createSupabaseClient(serviceToken);
        return defaultNotificationService.sendRenewalReminders({
          supabase,
          daysAhead: days,
          channel: ch,
        });
      },
    });
    scheduler.start();
    console.log(`Renewal reminder scheduler active (every ${intervalMs} ms, ${daysAhead}d window).`);
  }
}

const server = app.listen(port, () => {
  console.log(`P6 API listening on port ${port}`);
});

function shutdown() {
  if (scheduler) {
    scheduler.stop();
  }
  server.close(() => process.exit(0));
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

