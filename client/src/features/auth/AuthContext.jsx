import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { getCurrentProfile } from "../../lib/api.js";
import { supabase } from "../../lib/supabase.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");

  useEffect(() => {
    let active = true;

    async function loadProfileForSession(currentSession) {
      setProfile(null);
      setProfileError("");
      if (!currentSession) {
        setProfileLoading(false);
        return;
      }

      setProfileLoading(true);
      try {
        const result = await getCurrentProfile(currentSession.access_token);
        if (active) setProfile(result);
      } catch (error) {
        if (active) setProfileError(error.message);
      } finally {
        if (active) setProfileLoading(false);
      }
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setLoading(false);
      void loadProfileForSession(nextSession);
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setProfileError(`Could not restore your session: ${error.message}`);
          setLoading(false);
          return;
        }
        setSession(data.session);
        setLoading(false);
        void loadProfileForSession(data.session);
      })
      .catch((error) => {
        if (!active) return;
        setProfileError(`Could not restore your session: ${error.message}`);
        setLoading(false);
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const value = useMemo(
    () => ({
      session,
      profile,
      loading,
      profileLoading,
      profileError,
      signOut: async () => {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      },
    }),
    [session, profile, loading, profileLoading, profileError],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
