import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext.jsx";
import {
  createMembershipApplication,
  getMembershipApplications,
  getPlanFeeQuote,
  getPlans,
} from "../../lib/api.js";

const FALLBACK_PLANS = [
  { code: "monthly", name: "Monthly Membership", duration_days: 30, fee_amount: 1500, currency: "ETB" },
  { code: "quarterly", name: "Quarterly Membership", duration_days: 90, fee_amount: 4000, currency: "ETB" },
  { code: "annual", name: "Annual Membership", duration_days: 365, fee_amount: 14000, currency: "ETB" },
];

export default function MemberRegistrationForm() {
  const { session } = useAuth();
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [plan, setPlan] = useState("monthly");
  const [quote, setQuote] = useState(null);
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const refreshApplications = useCallback(async () => {
    setError("");
    try {
      const result = await getMembershipApplications(session.access_token);
      setApplications(result);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, [session.access_token]);

  useEffect(() => {
    void refreshApplications();
  }, [refreshApplications]);

  useEffect(() => {
    let active = true;
    getPlans(session.access_token)
      .then((result) => {
        if (!active || !Array.isArray(result) || result.length === 0) return;
        const allowed = result.filter((p) => ["monthly", "quarterly", "annual"].includes(p.code));
        if (allowed.length > 0) {
          setPlans(allowed);
          setPlan((current) => (allowed.some((p) => p.code === current) ? current : allowed[0].code));
        }
      })
      .catch(() => {
        // Keep fallback options if plans table isn't initialized yet.
      });
    return () => {
      active = false;
    };
  }, [session.access_token]);

  useEffect(() => {
    let active = true;
    getPlanFeeQuote(plan)
      .then((result) => {
        if (active) setQuote(result);
      })
      .catch(() => {
        if (active) setQuote(null);
      });
    return () => {
      active = false;
    };
  }, [plan]);

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setMessage("");
    try {
      await createMembershipApplication(session.access_token, plan);
      setMessage("Your gym membership application was submitted for staff review.");
      await refreshApplications();
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <h3>Apply for gym membership</h3>
      <p>Select a membership term. Gym staff will review your application.</p>
      <form className="form-grid" onSubmit={handleSubmit}>
        <label>
          Membership term
          <select onChange={(event) => setPlan(event.target.value)} value={plan}>
            {plans.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name} — {item.fee_amount} {item.currency} ({item.duration_days} days)
              </option>
            ))}
          </select>
        </label>
        {quote && (
          <div className="quote-box">
            <strong>Fee preview:</strong> {quote.feeAmount} {quote.currency} ·
            Valid until {quote.endDate} (grace period through {quote.graceUntil})
          </div>
        )}
        <button className="button" disabled={submitting} type="submit">
          {submitting ? "Submitting…" : "Submit application"}
        </button>
      </form>
      {message && <p className="success" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <h3>Your applications</h3>
      {loading ? (
        <p aria-live="polite">Loading applications…</p>
      ) : applications.length === 0 ? (
        <p>You have not submitted a gym membership application yet.</p>
      ) : (
        <ul className="application-list">
          {applications.map((application) => (
            <li key={application.id}>
              <div>
                <strong>{application.requested_plan} membership</strong>
                {application.review_notes && <p className="notice">Review notes: {application.review_notes}</p>}
              </div>
              <div className="meta-col">
                <span className="status">{application.status.replace("_", " ")}</span>
                <time dateTime={application.created_at}>
                  {new Date(application.created_at).toLocaleDateString()}
                </time>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
