import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth/AuthContext.jsx";
import { createMembershipApplication, getMembershipApplications } from "../../lib/api.js";

export default function MemberRegistrationForm() {
  const { session } = useAuth();
  const [plan, setPlan] = useState("monthly");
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
      <h2>Apply for gym membership</h2>
      <p>Select a membership term. Gym staff will review your application.</p>
      <form className="form-grid" onSubmit={handleSubmit}>
        <label>
          Membership term
          <select onChange={(event) => setPlan(event.target.value)} value={plan}>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </select>
        </label>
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
              <span>{application.requested_plan} membership</span>
              <span>Status: {application.status}</span>
              <time dateTime={application.created_at}>
                {new Date(application.created_at).toLocaleDateString()}
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

