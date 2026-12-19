import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/auth/AuthProvider";
import { getAuthRedirectUrl } from "@/lib/auth/redirectUrl";
import { getErrorMessage } from "@/lib/error-message";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";

export function LoginPage() {
  const { user, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastRedirectTo, setLastRedirectTo] = useState<string | null>(null);

  if (!loading && user) return <Navigate to="/" replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    const supabase = createClient();
    const emailRedirectTo = getAuthRedirectUrl();
    setLastRedirectTo(emailRedirectTo);
    const { error: authError } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo },
    });
    setSubmitting(false);
    if (authError) {
      toast.error(getErrorMessage(authError, "Could not send magic link"));
      return;
    }
    setSent(true);
  }

  return (
    <div className="mx-auto max-w-md space-y-6 rounded-xl border border-border bg-surface p-8">
      <div>
        <h1 className="text-2xl font-bold">Magic link login</h1>
        <p className="mt-2 text-sm text-muted">Single-user access to your PokeCardTracker collections.</p>
      </div>
      {sent ? (
        <div className="space-y-2 text-sm">
          <p className="text-accent">Check your email for the sign-in link.</p>
          {lastRedirectTo && (
            <p className="text-muted">
              After login you should land on:{" "}
              <span className="break-all text-foreground">{lastRedirectTo}</span>
              . If the email opens production instead, add that URL in Supabase → Authentication →
              Redirect URLs.
            </p>
          )}
        </div>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <input
            className="input"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <button type="submit" className="btn-primary w-full" disabled={submitting}>
            {submitting ? "Sending…" : "Send magic link"}
          </button>
        </form>
      )}
    </div>
  );
}
