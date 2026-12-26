import { useCallback, useEffect, useState } from "react";
import { getMembershipApplications } from "../../lib/api.js";
import { useAuth } from "../auth/AuthContext.jsx";

export default function StaffDashboard() {
  const { profile, session } = useAuth();
  const [applications, setApplications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refreshApplications = useCallback(async () => {
    setLoading(true);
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

  return (
    <div>
      <h2>Gym staff area</h2>
      <p>
        Signed in with the <strong>{profile.role}</strong> role.
      </p>
      <div className="section-heading">
        <h3>Membership applications</h3>
        <button
          className="button secondary"
          disabled={loading}
          onClick={refreshApplications}
          type="button"
        >
          {loading ? "Loading…" : "Refresh"}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {loading ? (
        <p aria-live="polite">Loading applications…</p>
      ) : applications.length === 0 ? (
        <p>No membership applications are waiting to be reviewed.</p>
      ) : (
        <ul className="application-list">
          {applications.map((application) => (
            <li key={application.id}>
              <div>
                <strong>{application.profile?.full_name || "Member"}</strong>
                <p>{application.requested_plan} membership</p>
                {application.profile?.phone && <p>{application.profile.phone}</p>}
              </div>
              <div>
                <span>Status: {application.status}</span>
                <time dateTime={application.created_at}>
                  {new Date(application.created_at).toLocaleDateString()}
                </time>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="todo">
        Approval and status-change actions are being implemented separately.
      </p>
    </div>
  );
}

