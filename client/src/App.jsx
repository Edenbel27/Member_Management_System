import { useState } from "react";
import { AuthProvider, useAuth } from "./features/auth/AuthContext.jsx";
import AuthPanel from "./features/auth/AuthPanel.jsx";
import MemberDashboard from "./features/members/MemberDashboard.jsx";
import StaffDashboard from "./features/staff/StaffDashboard.jsx";
import { isSupabaseConfigured } from "./lib/supabase.js";

export default function App() {
  if (!isSupabaseConfigured) {
    return (
      <main className="page">
        <header>
          <p className="eyebrow">Gym membership · P6</p>
          <h1>Member Management System</h1>
        </header>
        <section className="panel" role="alert">
          <h2>Connect Supabase to continue</h2>
          <p>
            Copy <code>.env.example</code> to <code>.env</code>, add your Supabase
            project URL and anon key, then restart Docker Compose.
          </p>
        </section>
      </main>
    );
  }

  return (
    <AuthProvider>
      <GymDashboard />
    </AuthProvider>
  );
}

function GymDashboard() {
  const { session, profile, loading, profileLoading, profileError, retryProfile, signOut } =
    useAuth();
  const [signOutError, setSignOutError] = useState("");

  async function handleSignOut() {
    setSignOutError("");
    try {
      await signOut();
    } catch (error) {
      setSignOutError(`Could not sign out: ${error.message}`);
    }
  }

  return (
    <main className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Gym membership · P6</p>
          <h1>Member Management System</h1>
          <p>Register for membership or manage gym applications.</p>
        </div>
        {session && (
          <button className="button secondary" onClick={handleSignOut} type="button">
            Sign out
          </button>
        )}
      </header>

      {signOutError && <p className="error" role="alert">{signOutError}</p>}
      {loading || profileLoading ? (
        <section className="panel" aria-live="polite">Loading your account…</section>
      ) : !session ? (
        <section className="panel">
          <AuthPanel />
        </section>
      ) : profileError ? (
        <section className="panel error" role="alert">
          <p>{profileError}</p>
          <button className="button secondary" onClick={retryProfile} type="button">
            Retry connection
          </button>
        </section>
      ) : !profile ? (
        <section className="panel error" role="alert">
          No account profile was found. Ask a project administrator to check the
          Supabase setup.
        </section>
      ) : (
        <>
          <section className="panel welcome">
            <p className="eyebrow">Signed in as {profile.role}</p>
            <h2>Welcome, {profile.full_name}</h2>
            {profile.email && <p>{profile.email}</p>}
          </section>
          {profile.role === "member" ? (
            <section className="panel">
              <MemberDashboard />
            </section>
          ) : (
            <section className="panel">
              <StaffDashboard />
            </section>
          )}
        </>
      )}
    </main>
  );
}

