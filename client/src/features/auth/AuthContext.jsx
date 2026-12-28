import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentProfile } from "../../lib/api.js";
import { supabase } from "../../lib/supabase.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const activeRef = useRef(true);

  const loadProfileForSession = useCallback(async (currentSession) => {
    setProfile(null);
    setProfileError("");
    if (!currentSession) {
      setProfileLoading(false);
      return;
    }

    setProfileLoading(true);
    try {
      const result = await getCurrentProfile(currentSession.access_token);
      if (activeRef.current) setProfile(result);
    } catch (error) {
      if (activeRef.current) setProfileError(error.message);
    } finally {
      if (activeRef.current) setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    activeRef.current = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!activeRef.current) return;
      setSession(nextSession);
      setLoading(false);
      void loadProfileForSession(nextSession);
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!activeRef.current) return;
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
        if (!activeRef.current) return;
        setProfileError(`Could not restore your session: ${error.message}`);
        setLoading(false);
      });

    return () => {
      activeRef.current = false;
      subscription.unsubscribe();
    };
  }, [loadProfileForSession]);

  const retryProfile = useCallback(() => {
    void loadProfileForSession(session);
  }, [loadProfileForSession, session]);

  const value = useMemo(
    () => ({
      session,
      profile,
      loading,
      profileLoading,
      profileError,
      retryProfile,
      signOut: async () => {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      },
    }),
    [session, profile, loading, profileLoading, profileError, retryProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}
