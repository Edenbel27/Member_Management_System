import { useState } from "react";
import { supabase } from "../../lib/supabase.js";

export default function AuthPanel() {
  const [mode, setMode] = useState("register");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSubmitting(true);

    try {
      if (mode === "register") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { full_name: fullName.trim(), phone: phone.trim() || null },
          },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setMessage(
            "Account created. Check your email for the confirmation link, then sign in.",
          );
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) throw signInError;
      }
    } catch (submitError) {
      setError(submitError.message || "Authentication failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function switchMode(nextMode) {
    setMode(nextMode);
    setError("");
    setMessage("");
  }

  return (
    <div>
      <h2>{mode === "register" ? "Create a member account" : "Sign in"}</h2>
      <p>New accounts receive the member role. Gym staff accounts are assigned separately.</p>
      <form className="form-grid" onSubmit={handleSubmit}>
        {mode === "register" && (
          <>
            <label>
              Full name
              <input
                autoComplete="name"
                maxLength={100}
                onChange={(event) => setFullName(event.target.value)}
                required
                value={fullName}
              />
            </label>
            <label>
              Phone (optional)
              <input
                autoComplete="tel"
                maxLength={30}
                onChange={(event) => setPhone(event.target.value)}
                type="tel"
                value={phone}
              />
            </label>
          </>
        )}
        <label>
          Email
          <input
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label>
          Password
          <input
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            minLength={8}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
          {mode === "register" && <small>Use at least 8 characters.</small>}
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success" role="status">{message}</p>}
        <button className="button" disabled={submitting} type="submit">
          {submitting
            ? "Please wait…"
            : mode === "register"
              ? "Create account"
              : "Sign in"}
        </button>
      </form>
      <p>
        {mode === "register" ? "Already registered?" : "Need an account?"}{" "}
        <button
          className="text-button"
          onClick={() => switchMode(mode === "register" ? "sign-in" : "register")}
          type="button"
        >
          {mode === "register" ? "Sign in" : "Create an account"}
        </button>
      </p>
    </div>
  );
}
