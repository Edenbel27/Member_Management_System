import { useCallback, useEffect, useState } from "react";
import {
  createPlan,
  downloadMembershipReport,
  getApplicationHistory,
  getApplicationsForReview,
  getMembershipHistory,
  getMembershipReportData,
  getMemberships,
  getNotificationEventLog,
  getNotifications,
  getPayments,
  getPlans,
  getReportSummary,
  markNotificationRead,
  refundPayment,
  reviewApplication,
  runRenewalReminders,
  sendCustomNotification,
  updateMembership,
  updatePlan,
} from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.jsx";

const tabs = ["Overview", "Applications", "Memberships", "Plans & fees", "Payments", "Reports", "Notifications"];

function dateOnly(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function displayDate(value) {
  return value ? new Date(value).toLocaleDateString() : "—";
}

function Stat({ label, value }) {
  return (
    <article className="stat">
      <span>{label}</span>
      <strong>{value ?? "—"}</strong>
    </article>
  );
}

function HistoryList({ items }) {
  if (!items) return null;
  if (items.length === 0) return <p className="notice">No history entries recorded yet.</p>;
  return (
    <ul className="history-list">
      {items.map((entry) => (
        <li key={entry.id}>
          <strong>{entry.action.replace("_", " ")}</strong>
          <span> {entry.previous_status || "new"} → {entry.new_status}</span>
          {entry.reason && <span className="notice"> · {entry.reason}</span>}
          <small> · {new Date(entry.created_at).toLocaleString()}</small>
        </li>
      ))}
    </ul>
  );
}

function ApplicationCard({ application, plans, token, onComplete }) {
  const [decision, setDecision] = useState("approved");
  const [planCode, setPlanCode] = useState(application.requested_plan);
  const [notes, setNotes] = useState("");
  const [startDate, setStartDate] = useState(dateOnly());
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submitReview(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await reviewApplication(token, application.id, decision, {
        planCode,
        notes,
        startDate,
      });
      await onComplete();
    } catch (reviewError) {
      setError(reviewError.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleHistory() {
    if (history !== null) {
      setHistory(null);
      return;
    }
    try {
      setHistory(await getApplicationHistory(token, application.id));
    } catch (historyError) {
      setError(historyError.message);
    }
  }

  return (
    <article className="record-card">
      <div className="record-heading">
        <div>
          <h4>{application.profile?.full_name || "Gym applicant"}</h4>
          <p>{application.profile?.phone || "No phone provided"} · Requested: {application.requested_plan}</p>
        </div>
        <span className="status">{application.status.replace("_", " ")}</span>
      </div>
      <p>Submitted {displayDate(application.created_at)}</p>
      <form className="form-grid compact" onSubmit={submitReview}>
        <label>
          Decision
          <select onChange={(event) => setDecision(event.target.value)} value={decision}>
            <option value="approved">Approve</option>
            <option value="rejected">Reject</option>
            <option value="changes_requested">Request changes</option>
          </select>
        </label>
        {decision === "approved" && (
          <>
            <label>
              Membership plan
              <select onChange={(event) => setPlanCode(event.target.value)} value={planCode}>
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.code}>
                    {plan.name} · {plan.fee_amount} {plan.currency}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Membership starts
              <input onChange={(event) => setStartDate(event.target.value)} required type="date" value={startDate} />
            </label>
          </>
        )}
        {decision !== "approved" && (
          <label>
            {decision === "rejected" ? "Reason" : "Requested changes"}
            <input maxLength={1000} onChange={(event) => setNotes(event.target.value)} required value={notes} />
          </label>
        )}
        <div className="inline-form">
          <button className="button" disabled={busy} type="submit">
            {busy ? "Saving…" : "Save decision"}
          </button>
          <button className="button secondary" onClick={toggleHistory} type="button">
            {history === null ? "View history" : "Hide history"}
          </button>
        </div>
      </form>
      <HistoryList items={history} />
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  );
}

function PlanForm({ token, onCreated }) {
  const [form, setForm] = useState({
    code: "",
    name: "",
    description: "",
    durationDays: "30",
    feeAmount: "",
    currency: "ETB",
    gracePeriodDays: "7",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function update(field, value) {
    setForm((previous) => ({ ...previous, [field]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createPlan(token, {
        ...form,
        durationDays: Number(form.durationDays),
        feeAmount: Number(form.feeAmount),
        gracePeriodDays: Number(form.gracePeriodDays),
      });
      setForm({
        code: "",
        name: "",
        description: "",
        durationDays: "30",
        feeAmount: "",
        currency: "ETB",
        gracePeriodDays: "7",
      });
      await onCreated();
    } catch (createError) {
      setError(createError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-grid plan-form" onSubmit={submit}>
      <h3>Create a membership plan</h3>
      <label>Code<input maxLength={40} onChange={(event) => update("code", event.target.value)} required value={form.code} /></label>
      <label>Name<input maxLength={80} onChange={(event) => update("name", event.target.value)} required value={form.name} /></label>
      <label>Description<input maxLength={500} onChange={(event) => update("description", event.target.value)} value={form.description} /></label>
      <label>Duration (days)<input min="1" onChange={(event) => update("durationDays", event.target.value)} required type="number" value={form.durationDays} /></label>
      <label>Fee<input min="0" onChange={(event) => update("feeAmount", event.target.value)} required step="0.01" type="number" value={form.feeAmount} /></label>
      <label>Currency<input maxLength={3} onChange={(event) => update("currency", event.target.value)} required value={form.currency} /></label>
      <label>Grace period (days)<input min="0" onChange={(event) => update("gracePeriodDays", event.target.value)} required type="number" value={form.gracePeriodDays} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button" disabled={busy} type="submit">{busy ? "Saving…" : "Create plan"}</button>
    </form>
  );
}

function PlanCard({ plan, token, onUpdated }) {
  const [editing, setEditing] = useState(false);
  const [feeAmount, setFeeAmount] = useState(String(plan.fee_amount));
  const [durationDays, setDurationDays] = useState(String(plan.duration_days));
  const [gracePeriodDays, setGracePeriodDays] = useState(String(plan.grace_period_days ?? 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function saveEdit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await updatePlan(token, plan.id, {
        feeAmount: Number(feeAmount),
        durationDays: Number(durationDays),
        gracePeriodDays: Number(gracePeriodDays),
      });
      setEditing(false);
      await onUpdated();
    } catch (updateError) {
      setError(updateError.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive() {
    setBusy(true);
    setError("");
    try {
      await updatePlan(token, plan.id, { isActive: !plan.is_active });
      await onUpdated();
    } catch (updateError) {
      setError(updateError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="record-card">
      <div className="record-heading">
        <div>
          <h4>{plan.name}</h4>
          <p>{plan.code} · {plan.duration_days} days · {plan.fee_amount} {plan.currency} · grace {plan.grace_period_days ?? 0}d</p>
          {plan.description && <p className="notice">{plan.description}</p>}
        </div>
        <span className="status">{plan.is_active ? "active" : "inactive"}</span>
      </div>
      {editing ? (
        <form className="inline-form" onSubmit={saveEdit}>
          <label>Fee <input min="0" onChange={(e) => setFeeAmount(e.target.value)} required step="0.01" type="number" value={feeAmount} /></label>
          <label>Days <input min="1" onChange={(e) => setDurationDays(e.target.value)} required type="number" value={durationDays} /></label>
          <label>Grace <input min="0" onChange={(e) => setGracePeriodDays(e.target.value)} required type="number" value={gracePeriodDays} /></label>
          <button className="button" disabled={busy} type="submit">Save</button>
          <button className="button secondary" onClick={() => setEditing(false)} type="button">Cancel</button>
        </form>
      ) : (
        <div className="inline-form">
          <button className="button secondary" onClick={() => setEditing(true)} type="button">
            Edit fee &amp; duration
          </button>
          <button className="button secondary" disabled={busy} onClick={toggleActive} type="button">
            {plan.is_active ? "Deactivate plan" : "Reactivate plan"}
          </button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  );
}

function MembershipCard({ membership, plans, token, onComplete }) {
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [planCode, setPlanCode] = useState(membership.plan?.code || "");
  const [history, setHistory] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const allowedActions = {
    active: ["renew", "suspend", "exit"],
    expired: ["renew", "exit"],
    suspended: ["reactivate", "exit"],
    exited: [],
  }[membership.status] || [];

  async function submitAction(event) {
    event.preventDefault();
    if (!action) return;
    setBusy(true);
    setError("");
    try {
      const body = action === "renew"
        ? { planCode: planCode || membership.plan?.code, notes: reason }
        : action === "suspend" || action === "exit"
          ? { reason }
          : { notes: reason };
      await updateMembership(token, membership.id, action, body);
      setAction("");
      setReason("");
      await onComplete();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleHistory() {
    if (history !== null) {
      setHistory(null);
      return;
    }
    try {
      setHistory(await getMembershipHistory(token, membership.id));
    } catch (historyError) {
      setError(historyError.message);
    }
  }

  return (
    <article className="record-card">
      <div className="record-heading">
        <div>
          <h4>{membership.profile?.full_name || membership.plan?.name || "Membership"}</h4>
          <p>{membership.plan?.name || membership.plan?.code} · {membership.fee_amount} {membership.currency}</p>
        </div>
        <span className="status">{membership.status}</span>
      </div>
      <p>From {displayDate(membership.start_date)} to {displayDate(membership.end_date)} · renewal due {displayDate(membership.renewal_due_date)}</p>
      <div className="inline-form">
        {allowedActions.length > 0 && (
          <form className="inline-form" onSubmit={submitAction}>
            <select aria-label="Membership action" onChange={(event) => setAction(event.target.value)} value={action}>
              <option value="">Choose action</option>
              {allowedActions.map((item) => <option key={item} value={item}>{item.replace("_", " ")}</option>)}
            </select>
            {action === "renew" && (
              <select aria-label="Renewal plan" onChange={(event) => setPlanCode(event.target.value)} value={planCode}>
                {plans.filter((plan) => plan.is_active).map((plan) => <option key={plan.id} value={plan.code}>{plan.name}</option>)}
              </select>
            )}
            {["suspend", "exit"].includes(action) && (
              <input aria-label="Reason" maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="Reason (required)" required value={reason} />
            )}
            {action && <button className="button" disabled={busy} type="submit">{busy ? "Saving…" : "Apply"}</button>}
          </form>
        )}
        <button className="button secondary" onClick={toggleHistory} type="button">
          {history === null ? "View history" : "Hide history"}
        </button>
      </div>
      <HistoryList items={history} />
      {error && <p className="error" role="alert">{error}</p>}
    </article>
  );
}

export default function StaffDashboard() {
  const { profile, session } = useAuth();
  const token = session.access_token;
  const [tab, setTab] = useState(tabs[0]);
  const [applications, setApplications] = useState([]);
  const [plans, setPlans] = useState([]);
  const [memberships, setMemberships] = useState([]);
  const [payments, setPayments] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [eventLog, setEventLog] = useState([]);
  const [summary, setSummary] = useState(null);
  const [reportData, setReportData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reportFilters, setReportFilters] = useState({ status: "", planCode: "", from: "", to: "", dueWithinDays: "7" });
  const [remindersBusy, setRemindersBusy] = useState(false);
  const [customNotice, setCustomNotice] = useState({ recipientId: "", channel: "in_app", title: "", message: "" });
  const [sendingNotice, setSendingNotice] = useState(false);

  const loadTabData = useCallback(async (selectedTab = tab) => {
    setLoading(true);
    setError("");
    try {
      if (selectedTab === "Overview") {
        const result = await getReportSummary(token, {});
        setSummary(result.summary);
      }
      if (selectedTab === "Reports") {
        const [fullReport, nextPlans] = await Promise.all([
          getMembershipReportData(token, reportFilters),
          getPlans(token, true),
        ]);
        setReportData(fullReport);
        setSummary(fullReport.summary);
        setPlans(nextPlans);
      }
      if (selectedTab === "Applications") {
        const [nextApplications, nextPlans] = await Promise.all([
          getApplicationsForReview(token),
          getPlans(token),
        ]);
        setApplications(nextApplications);
        setPlans(nextPlans);
      }
      if (selectedTab === "Memberships") {
        const [nextMemberships, nextPlans] = await Promise.all([
          getMemberships(token),
          getPlans(token),
        ]);
        setMemberships(nextMemberships);
        setPlans(nextPlans);
      }
      if (selectedTab === "Plans & fees") {
        setPlans(await getPlans(token, true));
      }
      if (selectedTab === "Payments") {
        setPayments(await getPayments(token));
      }
      if (selectedTab === "Notifications") {
        const [nextNotifs, nextLog] = await Promise.all([
          getNotifications(token),
          getNotificationEventLog(token, 20),
        ]);
        setNotifications(nextNotifs);
        setEventLog(nextLog);
      }
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [reportFilters, tab, token]);

  useEffect(() => {
    void loadTabData(tab);
  }, [tab, loadTabData]);

  async function handleDownload(format) {
    setError("");
    try {
      const blob = await downloadMembershipReport(token, { ...reportFilters, format });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `gym-membership-report.${format === "pdf" ? "pdf" : "xlsx"}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (downloadError) {
      setError(downloadError.message);
    }
  }

  async function handleReminders() {
    setRemindersBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await runRenewalReminders(token, Number(reportFilters.dueWithinDays) || 7);
      setMessage(`Reminder run complete: checked ${result.checked}, due ${result.dueCount}, sent ${result.remindersSent} reminder(s).`);
      await loadTabData("Notifications");
    } catch (reminderError) {
      setError(reminderError.message);
    } finally {
      setRemindersBusy(false);
    }
  }

  async function handleSendCustomNotice(event) {
    event.preventDefault();
    setSendingNotice(true);
    setError("");
    setMessage("");
    try {
      await sendCustomNotification(token, customNotice);
      setMessage("Notification delivered (sandbox) and recorded.");
      setCustomNotice({ recipientId: "", channel: "in_app", title: "", message: "" });
      await loadTabData("Notifications");
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setSendingNotice(false);
    }
  }

  async function handleRefund(payment) {
    const reason = window.prompt("Reason for sandbox refund:", "Demo refund");
    if (reason === null) return;
    setError("");
    try {
      await refundPayment(token, payment.id, reason);
      await loadTabData("Payments");
    } catch (refundError) {
      setError(refundError.message);
    }
  }

  async function handleRead(notificationId) {
    setError("");
    try {
      await markNotificationRead(token, notificationId);
      await loadTabData("Notifications");
    } catch (readError) {
      setError(readError.message);
    }
  }

  return (
    <div>
      <div className="section-heading">
        <div>
          <h2>Gym administration</h2>
          <p>Signed in as {profile.full_name} · {profile.role}</p>
        </div>
        <button className="button secondary" disabled={loading} onClick={() => loadTabData(tab)} type="button">
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      <nav className="tabs" aria-label="Gym administration sections">
        {tabs.map((item) => (
          <button
            aria-current={tab === item ? "page" : undefined}
            className={`tab ${tab === item ? "active" : ""}`}
            key={item}
            onClick={() => {
              setTab(item);
              setError("");
              setMessage("");
            }}
            type="button"
          >
            {item}
          </button>
        ))}
      </nav>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="success" role="status">{message}</p>}

      {tab === "Overview" && (
        <section>
          <h3>Membership overview</h3>
          {summary && (
            <div className="stats-grid">
              <Stat label="Active members" value={summary.activeMembers} />
              <Stat label="Expired" value={summary.expiredMembers} />
              <Stat label="Suspended" value={summary.suspendedMembers} />
              <Stat label="New members" value={summary.newMembers} />
              <Stat label="Renewals due" value={summary.renewalsDue} />
              <Stat label="Applications pending" value={summary.pendingApplications} />
              <Stat label="Fees collected" value={summary.totalFeesCollected} />
              <Stat label="Net fees" value={summary.netFeesCollected} />
            </div>
          )}
        </section>
      )}

      {tab === "Applications" && (
        <section>
          <h3>Applications for review</h3>
          {applications.length === 0 ? <p>No applications are awaiting review.</p> : (
            <div className="record-list">
              {applications.map((application) => (
                <ApplicationCard
                  application={application}
                  key={application.id}
                  onComplete={() => loadTabData("Applications")}
                  plans={plans}
                  token={token}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {tab === "Memberships" && (
        <section>
          <h3>Member lifecycle</h3>
          {memberships.length === 0 ? <p>No memberships have been approved yet.</p> : (
            <div className="record-list">
              {memberships.map((membership) => (
                <MembershipCard
                  key={membership.id}
                  membership={membership}
                  onComplete={() => loadTabData("Memberships")}
                  plans={plans}
                  token={token}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {tab === "Plans & fees" && (
        <section>
          <PlanForm token={token} onCreated={() => loadTabData("Plans & fees")} />
          <h3>Membership plans</h3>
          <div className="record-list">
            {plans.map((plan) => (
              <PlanCard
                key={plan.id}
                onUpdated={() => loadTabData("Plans & fees")}
                plan={plan}
                token={token}
              />
            ))}
          </div>
        </section>
      )}

      {tab === "Payments" && (
        <section>
          <h3>Sandbox payment records</h3>
          <p className="notice">These records use mock/test providers; no real money is moved.</p>
          {payments.length === 0 ? <p>No payments recorded.</p> : (
            <div className="record-list">
              {payments.map((payment) => (
                <article className="record-card" key={payment.id}>
                  <div className="record-heading">
                    <div>
                      <h4>{payment.amount} {payment.currency} · {payment.provider}</h4>
                      <p>{payment.transaction_ref} · {payment.payment_method} · {displayDate(payment.created_at)}</p>
                    </div>
                    <span className="status">{payment.status}</span>
                  </div>
                  {payment.status === "completed" && (
                    <button className="button secondary" onClick={() => handleRefund(payment)} type="button">
                      Refund sandbox payment
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === "Reports" && (
        <section>
          <h3>Membership and fee report</h3>
          <div className="filter-row">
            <label>
              Status
              <select onChange={(event) => setReportFilters((current) => ({ ...current, status: event.target.value }))} value={reportFilters.status}>
                <option value="">All</option>
                {["active", "expired", "suspended", "exited"].map((status) => <option key={status}>{status}</option>)}
              </select>
            </label>
            <label>
              Plan
              <select onChange={(event) => setReportFilters((current) => ({ ...current, planCode: event.target.value }))} value={reportFilters.planCode}>
                <option value="">All</option>
                {plans.map((plan) => <option key={plan.id} value={plan.code}>{plan.name}</option>)}
              </select>
            </label>
            <label>From<input onChange={(event) => setReportFilters((current) => ({ ...current, from: event.target.value }))} type="date" value={reportFilters.from} /></label>
            <label>To<input onChange={(event) => setReportFilters((current) => ({ ...current, to: event.target.value }))} type="date" value={reportFilters.to} /></label>
            <label>Due window (days)<input max="90" min="1" onChange={(event) => setReportFilters((current) => ({ ...current, dueWithinDays: event.target.value }))} type="number" value={reportFilters.dueWithinDays} /></label>
            <button className="button" onClick={() => loadTabData("Reports")} type="button">Apply filters</button>
          </div>
          {summary && (
            <div className="stats-grid">
              <Stat label="Total memberships" value={summary.totalMemberships} />
              <Stat label="Active" value={summary.activeMembers} />
              <Stat label="Expired" value={summary.expiredMembers} />
              <Stat label="Renewals due" value={summary.renewalsDue} />
              <Stat label="Fees collected" value={summary.totalFeesCollected} />
              <Stat label="Refunded" value={summary.totalRefunded} />
              <Stat label="Net fees collected" value={summary.netFeesCollected} />
            </div>
          )}
          <div className="inline-form">
            <button className="button secondary" onClick={() => handleDownload("pdf")} type="button">Export PDF</button>
            <button className="button secondary" onClick={() => handleDownload("xlsx")} type="button">Export Excel</button>
          </div>
          {reportData?.memberships?.length > 0 && (
            <>
              <h4>Matching memberships ({reportData.memberships.length})</h4>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Member</th><th>Plan</th><th>Status</th><th>Fee</th><th>Renewal due</th></tr>
                  </thead>
                  <tbody>
                    {reportData.memberships.map((m) => (
                      <tr key={m.id}>
                        <td>{m.profile?.full_name || m.member_id}</td>
                        <td>{m.plan?.code || m.plan_id}</td>
                        <td><span className="status">{m.status}</span></td>
                        <td>{m.fee_amount} {m.currency}</td>
                        <td>{displayDate(m.renewal_due_date)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {tab === "Notifications" && (
        <section>
          <div className="section-heading">
            <h3>Notifications and renewal reminders</h3>
            <button className="button" disabled={remindersBusy} onClick={handleReminders} type="button">
              {remindersBusy ? "Running…" : "Run 7-day reminder check"}
            </button>
          </div>
          <p className="notice">
            Automatic scheduling can be enabled via <code>REMINDER_SCHEDULER_ENABLED=true</code> and <code>REMINDER_SERVICE_TOKEN</code> in <code>.env</code>.
          </p>

          <form className="form-grid plan-form" onSubmit={handleSendCustomNotice}>
            <h3>Send custom notification</h3>
            <label>
              Recipient user UUID
              <input
                onChange={(e) => setCustomNotice((c) => ({ ...c, recipientId: e.target.value }))}
                placeholder="Member profile UUID"
                required
                value={customNotice.recipientId}
              />
            </label>
            <label>
              Channel
              <select
                onChange={(e) => setCustomNotice((c) => ({ ...c, channel: e.target.value }))}
                value={customNotice.channel}
              >
                <option value="in_app">In-app</option>
                <option value="email">Email (sandbox)</option>
                <option value="sms">SMS (sandbox)</option>
              </select>
            </label>
            <label>
              Title
              <input
                maxLength={150}
                onChange={(e) => setCustomNotice((c) => ({ ...c, title: e.target.value }))}
                required
                value={customNotice.title}
              />
            </label>
            <label>
              Message
              <input
                maxLength={2000}
                onChange={(e) => setCustomNotice((c) => ({ ...c, message: e.target.value }))}
                required
                value={customNotice.message}
              />
            </label>
            <button className="button" disabled={sendingNotice} type="submit">
              {sendingNotice ? "Sending…" : "Send notification"}
            </button>
          </form>

          <h4>Stored notifications</h4>
          {notifications.length === 0 ? <p>No stored notifications yet.</p> : (
            <ul className="application-list">
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <div>
                    <strong>{notification.title}</strong>
                    <p>{notification.message}</p>
                    <small>{displayDate(notification.created_at)} · {notification.channel} · {notification.event_type}</small>
                  </div>
                  <div className="meta-col">
                    <span className="status">{notification.status}</span>
                    {notification.status !== "read" && (
                      <button className="button secondary" onClick={() => handleRead(notification.id)} type="button">
                        Mark read
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h4>Event-driven delivery log (in-process bus)</h4>
          {eventLog.length === 0 ? (
            <p className="notice">No domain events captured since the server started.</p>
          ) : (
            <ul className="application-list">
              {eventLog.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.title}</strong>
                    <p>{entry.message}</p>
                    <small>{entry.event_type} · {entry.channel} · {new Date(entry.sent_at).toLocaleString()}</small>
                  </div>
                  <span className="status">{entry.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
