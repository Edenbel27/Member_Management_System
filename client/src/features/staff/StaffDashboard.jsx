import { useAuth } from "../auth/AuthContext.jsx";

export default function StaffDashboard() {
  const { profile } = useAuth();

  return (
    <div>
      <h2>Gym staff area</h2>
      <p>
        Your account has the <strong>{profile.role}</strong> role. Application
        review tools will be added by the approval-workflow owner.
      </p>
    </div>
  );
}

