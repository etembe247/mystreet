import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ensureProfileForOAuthUser } from "@/lib/auth";

export const Route = createFileRoute("/auth/callback")({
  component: AuthCallback,
});

function AuthCallback() {
  const [status, setStatus] = useState("Completing sign-in…");

  useEffect(() => {
    let cancelled = false;
    const finish = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (data.session?.user) {
          await ensureProfileForOAuthUser();
          if (!cancelled) window.location.replace("/");
          return;
        }
        // Wait for auth state change in case session not yet parsed
        const { data: sub } = supabase.auth.onAuthStateChange(async (_event, session) => {
          if (session?.user) {
            await ensureProfileForOAuthUser();
            sub.subscription.unsubscribe();
            if (!cancelled) window.location.replace("/");
          }
        });
        // Fallback timeout
        setTimeout(() => {
          if (!cancelled) setStatus("Sign-in did not complete. You can close this tab.");
        }, 8000);
      } catch {
        if (!cancelled) setStatus("Sign-in failed. Please try again.");
      }
    };
    void finish();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <p className="text-sm text-muted-foreground">{status}</p>
    </div>
  );
}