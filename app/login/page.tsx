"use client";

import { useCallback, useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SUPPORT_WHATSAPP } from "@/lib/config";
import { useDeviceProfile } from "@/lib/deviceCompat";
import { captureReferralFromUrl, claimStoredReferral } from "@/lib/referralClient";
import Link from "next/link";

function LoginForm() {
  const params = useSearchParams();
  const nextUrl = params.get("next");
  const device = useDeviceProfile();

  const [authMethod, setAuthMethod] = useState<"password" | "otp" | "recovery">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [verificationConfirmedBanner, setVerificationConfirmedBanner] = useState(false);
  const [appDeepLinkUrl, setAppDeepLinkUrl] = useState<string | null>(null);
  const [showResendVerification, setShowResendVerification] = useState(false);
  const [msg, setMsg] = useState<{ text: string; type: "error" | "info" | "success" }>({
    text: "",
    type: "info",
  });
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [user, setUser] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  // Auto-reset any stuck loading states when user navigates back in browser
  useEffect(() => {
    const handleReset = () => {
      setGoogleBusy(false);
      setBusy(false);
    };
    window.addEventListener("pageshow", handleReset);
    window.addEventListener("focus", handleReset);
    document.addEventListener("visibilitychange", handleReset);
    return () => {
      window.removeEventListener("pageshow", handleReset);
      window.removeEventListener("focus", handleReset);
      document.removeEventListener("visibilitychange", handleReset);
    };
  }, []);

  // Capture ?ref=CODE and, if already signed in, record the referral.
  useEffect(() => {
    captureReferralFromUrl();
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session) await claimStoredReferral();
    })();
  }, []);

  const handleRedirectAfterLogin = useCallback(async () => {
    // Record any pending referral (from a ?ref= invite link) before navigating.
    await claimStoredReferral();
    let redirect = nextUrl && nextUrl.startsWith("/") && !nextUrl.startsWith("//") ? nextUrl : null;
    if (!redirect) {
      const {
        data: { user: currentUser },
      } = await supabase.auth.getUser();
      if (currentUser) {
        const { data: roles } = await supabase
          .from("admin_roles")
          .select("role")
          .eq("user_id", currentUser.id);
        if (roles && roles.length > 0) {
          redirect = "/admin";
        }
      }
    }
    window.location.href = redirect || "/";
  }, [nextUrl]);

  // Process Email Verification / Magic Link / Recovery callbacks across Web & APK
  useEffect(() => {
    if (typeof window === "undefined") return;

    const searchParams = new URLSearchParams(window.location.search);
    const hashRaw = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : "";
    const hashParams = new URLSearchParams(hashRaw);

    const errDesc =
      searchParams.get("error_description") ||
      hashParams.get("error_description") ||
      searchParams.get("error") ||
      hashParams.get("error");
    if (errDesc) {
      setMsg({
        text: decodeURIComponent(errDesc.replace(/\+/g, " ")) +
          " — Please tap 'Resend Verification' or sign in with Google.",
        type: "error",
      });
      setShowResendVerification(true);
    }

    const tokenHash = searchParams.get("token_hash");
    const tokenType = (searchParams.get("type") || hashParams.get("type") || "signup") as
      | "signup"
      | "email"
      | "magiclink"
      | "recovery"
      | "invite"
      | "email_change";
    const pkceCode = searchParams.get("code");
    const accessTokenInHash = hashParams.get("access_token");
    const refreshTokenInHash = hashParams.get("refresh_token");

    if (tokenType === "recovery") {
      setAuthMethod("recovery");
    }

    const syncSessionAndHandoff = async (accessToken?: string, refreshToken?: string) => {
      let at = accessToken;
      let rt = refreshToken;
      if (!at || !rt) {
        const { data: sData } = await supabase.auth.getSession();
        at = sData.session?.access_token;
        rt = sData.session?.refresh_token;
      }
      if (at && rt) {
        const nativeUrl = `uprising://login#access_token=${encodeURIComponent(at)}&refresh_token=${encodeURIComponent(rt)}`;
        setAppDeepLinkUrl(nativeUrl);
        const isNativeUA = /UprisingEsportsApp/i.test(navigator.userAgent) || Boolean(window.UprisingNative);
        if (!isNativeUA && /Android/i.test(navigator.userAgent)) {
          // Throw straight into installed Android APK if opened in Chrome from Gmail
          try {
            window.location.href = nativeUrl;
          } catch {}
        }
      }
    };

    if (accessTokenInHash && refreshTokenInHash) {
      setBusy(true);
      supabase.auth
        .setSession({ access_token: accessTokenInHash, refresh_token: refreshTokenInHash })
        .then(async ({ data, error }) => {
          setBusy(false);
          if (error) {
            setMsg({ text: `Session handoff error: ${error.message}`, type: "error" });
            return;
          }
          if (data.session?.user) {
            setUser(data.session.user.email ?? null);
          }
          setVerificationConfirmedBanner(true);
          const isNativeUA = /UprisingEsportsApp/i.test(navigator.userAgent) || Boolean(window.UprisingNative);
          if (isNativeUA) {
            window.history.replaceState(null, "", "/login");
            await handleRedirectAfterLogin();
          } else {
            await syncSessionAndHandoff(accessTokenInHash, refreshTokenInHash);
          }
        });
    } else if (tokenHash) {
      setBusy(true);
      supabase.auth
        .verifyOtp({ token_hash: tokenHash, type: tokenType })
        .then(async ({ data, error }) => {
          setBusy(false);
          if (error) {
            setMsg({
              text: `Verification link expired or invalid: ${error.message}. Enter your email below and tap Resend Verification.`,
              type: "error",
            });
            setShowResendVerification(true);
            return;
          }
          if (tokenType === "recovery") {
            setAuthMethod("recovery");
            setMsg({ text: "Email verified! Set your new password below.", type: "success" });
            return;
          }
          setVerificationConfirmedBanner(true);
          if (data.session?.user) {
            setUser(data.session.user.email ?? null);
          }
          setMsg({
            text: "Email verified & logged in! Tap 'Open Uprising App' below to continue inside your Android app.",
            type: "success",
          });
          await syncSessionAndHandoff(data.session?.access_token, data.session?.refresh_token);
        });
    } else if (pkceCode) {
      setBusy(true);
      supabase.auth.exchangeCodeForSession(pkceCode).then(async ({ data, error }) => {
        setBusy(false);
        if (error) {
          setMsg({
            text:
              "Link opened in a different browser than where you signed up. Go back to the Uprising App and Sign In with your email & password, or tap Resend Verification here.",
            type: "info",
          });
          setShowResendVerification(true);
          return;
        }
        setVerificationConfirmedBanner(true);
        if (data.session?.user) {
          setUser(data.session.user.email ?? null);
        }
        await syncSessionAndHandoff(data.session?.access_token, data.session?.refresh_token);
      });
    }
  }, []);

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      const u = data.user;
      setUser(u?.email ?? null);
      if (u) {
        const { data: roles } = await supabase
          .from("admin_roles")
          .select("role")
          .eq("user_id", u.id);
        setIsAdmin((roles && roles.length > 0) ?? false);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setAuthMethod("recovery");
        return;
      }
      if (session?.user) {
        setUser(session.user.email ?? null);
        const { data: roles } = await supabase
          .from("admin_roles")
          .select("role")
          .eq("user_id", session.user.id);
        const userIsAdmin = (roles && roles.length > 0) ?? false;
        setIsAdmin(userIsAdmin);

        let redirect = nextUrl && nextUrl.startsWith("/") && !nextUrl.startsWith("//") ? nextUrl : null;
        if (!redirect && userIsAdmin) {
          redirect = "/admin";
        }
        // Only auto-redirect if user did not just arrive from an external email verification link
        if (event === "SIGNED_IN" && !verificationConfirmedBanner) {
          window.location.href = redirect || "/";
        }
      }
    });

    return () => {
      listener.subscription.unsubscribe();
    };
  }, [nextUrl, verificationConfirmedBanner, handleRedirectAfterLogin]);

  // 1-Click Google Sign-In with auto-unfreeze protection
  const handleGoogleSignIn = async () => {
    setMsg({ text: "", type: "info" });
    setGoogleBusy(true);

    const resetTimer = setTimeout(() => {
      setGoogleBusy(false);
    }, 6000);

    try {
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/login?next=${encodeURIComponent(nextUrl || "/")}`
          : undefined;

      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: {
            prompt: "select_account",
            access_type: "offline",
          },
        },
      });

      if (error) {
        clearTimeout(resetTimer);
        setGoogleBusy(false);
        setMsg({ text: error.message, type: "error" });
      }
    } catch (err: unknown) {
      clearTimeout(resetTimer);
      setGoogleBusy(false);
      setMsg({
        text: (err as Error).message || "Google sign-in could not be opened. Please try again.",
        type: "error",
      });
    }
  };

  // Email & Password Auth (Primary)
  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    setMsg({ text: "", type: "info" });
    setShowResendVerification(false);
    setBusy(true);

    try {
      if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
        setMsg({ text: "Signed in successfully!", type: "success" });
        await handleRedirectAfterLogin();
      } else {
        const emailRedirectTo =
          typeof window !== "undefined"
            ? `${window.location.origin}/login?next=${encodeURIComponent(nextUrl || "/")}`
            : undefined;

        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo,
          },
        });
        if (error) throw error;

        // Supabase returns user with empty identities array when email already exists!
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setMode("in");
          setShowResendVerification(true);
          setMsg({
            text: "An account with this email already exists! Please tap 'Continue with Google' above, Sign In with your existing password, or tap 'Forgot Password'.",
            type: "info",
          });
          return;
        }

        if (data.session) {
          setMsg({ text: "Account created and signed in!", type: "success" });
          await handleRedirectAfterLogin();
        } else {
          setShowResendVerification(true);
          setMsg({
            text: `Verification link sent to ${cleanEmail}! Check Inbox/Spam, click the link, then return here to Sign In (or you will be signed in automatically on web).`,
            type: "success",
          });
        }
      }
    } catch (err: unknown) {
      const rawMsg = (err as Error).message || "Authentication error";
      const lower = rawMsg.toLowerCase();
      if (lower.includes("email not confirmed")) {
        setShowResendVerification(true);
        setMsg({
          text: "Your email is not confirmed yet. Check your Gmail Inbox/Spam for the confirmation link, or tap 'Resend Verification Email' below.",
          type: "error",
        });
      } else if (lower.includes("invalid login credentials")) {
        setShowResendVerification(true);
        setMsg({
          text: "Invalid email or password. Note: if you created this email using 'Continue with Google', tap Google above — or if your confirmation link wasn't completed yet, tap 'Resend Verification' or 'Forgot Password'.",
          type: "error",
        });
      } else if (lower.includes("rate limit") || lower.includes("429")) {
        setMsg({
          text: "Email rate limit reached for this hour. Tap 'Continue with Google' above for instant login with zero delay!",
          type: "error",
        });
      } else {
        setMsg({ text: rawMsg, type: "error" });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setMsg({ text: "Enter your email address first so we can resend verification.", type: "error" });
      return;
    }
    setBusy(true);
    setMsg({ text: "", type: "info" });
    try {
      const emailRedirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/login?next=${encodeURIComponent(nextUrl || "/")}`
          : undefined;
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: cleanEmail,
        options: { emailRedirectTo },
      });
      if (error) throw error;
      setMsg({
        text: `Fresh verification link sent to ${cleanEmail}. Please open it, then come back to Sign In.`,
        type: "success",
      });
    } catch (err: unknown) {
      setMsg({
        text: (err as Error).message || "Could not resend verification email. Try Continue with Google.",
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setMsg({ text: "Enter your email address first to receive a password reset link.", type: "error" });
      return;
    }
    setBusy(true);
    setMsg({ text: "", type: "info" });
    try {
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}/login?type=recovery` : undefined;
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
      if (error) throw error;
      setMsg({
        text: `Password reset email sent to ${cleanEmail}! Click the link in Gmail to set a new password.`,
        type: "success",
      });
    } catch (err: unknown) {
      setMsg({ text: (err as Error).message || "Could not send password reset email.", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateRecoveredPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg({ text: "", type: "info" });
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setMsg({ text: "Password updated! Redirecting you now…", type: "success" });
      setAuthMethod("password");
      await handleRedirectAfterLogin();
    } catch (err: unknown) {
      setMsg({ text: (err as Error).message || "Could not update password.", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  // OTP Login Flow (Secondary alternative)
  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    setMsg({ text: "", type: "info" });
    setBusy(true);

    try {
      const emailRedirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/login?next=${encodeURIComponent(nextUrl || "/")}`
          : undefined;

      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: true,
          emailRedirectTo,
        },
      });
      if (error) throw error;

      setOtpSent(true);
      setMsg({
        text: `Login OTP / Magic Link sent to ${cleanEmail}! Check Inbox & Spam. Enter the numeric code below (or click 'Continue with Google' if no code appears in template).`,
        type: "success",
      });
    } catch (err: unknown) {
      const raw = (err as Error).message || "Could not send OTP";
      if (raw.toLowerCase().includes("rate limit") || raw.includes("429")) {
        setMsg({
          text: "Hourly email limit reached on Supabase mailer. Use 'Continue with Google' above for instant login, or configure Custom SMTP in Supabase.",
          type: "error",
        });
      } else {
        setMsg({ text: raw, type: "error" });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = otpCode.trim();
    setMsg({ text: "", type: "info" });
    setBusy(true);

    try {
      const { error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanCode,
        type: "email",
      });
      if (error) throw error;

      setMsg({ text: "Code verified! Signing you in…", type: "success" });
      await handleRedirectAfterLogin();
    } catch (err: unknown) {
      setMsg({
        text: (err as Error).message || "Invalid or expired code. Please request a new one.",
        type: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setIsAdmin(false);
    setVerificationConfirmedBanner(false);
    setMsg({ text: "Signed out successfully", type: "info" });
  };

  return (
    <div
      className={`min-h-screen flex flex-col justify-between ${
        device.isNativeApp ? "bg-[#060B19] text-slate-100" : "bg-[#F4F6FB] text-slate-900"
      }`}
    >
      {/* ── Top Navbar (Web Only; Native App uses NativeAppShell Header) ── */}
      <header className="upr-web-only border-b border-white/10 bg-[#0A1128] text-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 sm:px-6 py-3.5">
          <Link href="/" className="flex items-center gap-1.5 font-black text-lg">
            <span className="text-[#FFB800]">◆</span>
            <span>{ORG_NAME}</span>
          </Link>
          <Link href="/" className="text-xs font-bold text-slate-300 hover:text-white transition-colors">
            ← Back to home
          </Link>
        </div>
      </header>

      {/* ── Centered Card ── */}
      <div className="w-full max-w-sm mx-auto px-4 py-8 sm:py-12">
        <div className="rounded-3xl border border-slate-200/90 bg-white p-6 sm:p-7 shadow-xl text-slate-900">
          {/* Logo & Header */}
          <div className="mb-5 text-center">
            <div className="inline-flex items-center gap-1.5 text-xl font-black text-slate-900 tracking-tight">
              <span className="text-[#FFB800]">◆</span>
              <span>{ORG_NAME}</span>
            </div>
            <p className="text-slate-500 text-xs mt-1">Player &amp; Host Esports Portal</p>
          </div>

          {verificationConfirmedBanner && (
            <div className="mb-4 rounded-2xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-bold text-emerald-900 space-y-2">
              <p>✅ Email verified successfully!</p>
              <p className="text-[11px] font-medium text-emerald-800">
                {user
                  ? "Your account is logged in and verified."
                  : "Your account is active. Enter your email and password below to sign in."}
              </p>
              {appDeepLinkUrl && !device.isNativeApp && (
                <a
                  href={appDeepLinkUrl}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#0A1128] text-[#FFB800] font-black text-xs flex items-center justify-center gap-1.5 shadow-md"
                >
                  <span>⚡</span>
                  <span>Open Uprising Android App &amp; Log In →</span>
                </a>
              )}
            </div>
          )}

          {authMethod === "recovery" ? (
            <form onSubmit={handleUpdateRecoveredPassword} className="space-y-3">
              <p className="text-xs font-black text-slate-900 uppercase tracking-wider">
                Set New Password
              </p>
              <input
                type="password"
                required
                minLength={8}
                placeholder="New password (8+ characters)"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-4 py-3 font-black text-xs sm:text-sm text-slate-950 disabled:opacity-50 cursor-pointer"
              >
                {busy ? "Saving…" : "Save Password & Sign In →"}
              </button>
              {msg.text && (
                <p className="text-xs rounded-xl p-3 font-semibold bg-emerald-50 border border-emerald-200 text-emerald-800">
                  {msg.text}
                </p>
              )}
            </form>
          ) : user ? (
            /* Signed-in state */
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                <p className="text-[10px] uppercase font-black text-emerald-800 tracking-wider mb-0.5">
                  Logged In As
                </p>
                <p className="font-bold text-sm text-slate-900 truncate">{user}</p>
                {isAdmin && (
                  <span className="mt-2 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[10px] font-black text-amber-900 uppercase">
                    <span>👑</span> Owner / Admin Access
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {appDeepLinkUrl && !device.isNativeApp && (
                  <a
                    href={appDeepLinkUrl}
                    className="w-full text-center rounded-xl bg-[#0A1128] text-[#FFB800] font-black px-4 py-3 text-xs block shadow-md"
                  >
                    ⚡ Open Inside Uprising Android App →
                  </a>
                )}
                {isAdmin && (
                  <Link
                    href="/admin"
                    className="w-full text-center rounded-xl bg-amber-400 hover:bg-amber-500 text-slate-950 font-black px-4 py-3 text-xs block transition-colors shadow-sm"
                  >
                    ⚡ Open Admin Dashboard
                  </Link>
                )}
                <Link
                  href="/profile"
                  className="w-full text-center rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black px-4 py-3 text-xs block transition-colors shadow-sm"
                >
                  My Tournaments &amp; IDP →
                </Link>
                <Link
                  href="/"
                  className="w-full text-center rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-bold px-4 py-2.5 text-xs block transition-colors"
                >
                  Browse Lobbies
                </Link>
                <button
                  onClick={signOut}
                  className="w-full rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 py-2.5 text-xs font-semibold transition-colors mt-1 cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            /* Authentication form */
            <div className="space-y-4">
              {/* 1. Top Google Button */}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={googleBusy}
                className="w-full py-3 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 transition-all flex items-center justify-center gap-2.5 text-xs sm:text-sm font-bold text-slate-800 shadow-sm disabled:opacity-80 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>{googleBusy ? "Opening Google…" : "Continue with Google"}</span>
              </button>

              {/* Divider */}
              <div className="flex items-center gap-3 text-slate-400 my-2">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-[10px] uppercase tracking-wider font-bold">or email</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>

              {/* 2. PRIMARY: Email & Password */}
              {authMethod === "password" && (
                <form onSubmit={handlePasswordSubmit} className="space-y-3">
                  <div className="text-left mb-1">
                    <p className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      {mode === "in" ? "Sign In with Password" : "Create an Account"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {mode === "in"
                        ? "Enter your email & password to continue"
                        : "Enter email & password (8+ chars) to activate"}
                    </p>
                  </div>

                  <input
                    type="email"
                    required
                    placeholder="Email address"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors placeholder:text-slate-400"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    placeholder="Password (8+ characters)"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors placeholder:text-slate-400"
                  />

                  <button
                    disabled={busy}
                    className="w-full rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-4 py-3 font-black text-xs sm:text-sm text-slate-950 disabled:opacity-50 transition-colors shadow-md shadow-amber-500/20 cursor-pointer"
                  >
                    {busy
                      ? "Please wait…"
                      : mode === "in"
                      ? "Sign In →"
                      : "Create Account & Send Verification →"}
                  </button>

                  {/* Forgot / Resend Helpers */}
                  <div className="flex items-center justify-between gap-2 text-[11px] pt-0.5 flex-wrap">
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      className="text-blue-600 hover:underline font-bold cursor-pointer"
                    >
                      Forgot password?
                    </button>
                    {showResendVerification && (
                      <button
                        type="button"
                        onClick={handleResendVerification}
                        className="text-emerald-700 hover:underline font-bold cursor-pointer"
                      >
                        Resend Verification Link
                      </button>
                    )}
                  </div>

                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setMode(mode === "in" ? "up" : "in");
                        setMsg({ text: "", type: "info" });
                        setShowResendVerification(false);
                      }}
                      className="text-xs text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      {mode === "in" ? (
                        <>
                          Don&apos;t have an account?{" "}
                          <span className="text-blue-600 font-bold underline">Sign up</span>
                        </>
                      ) : (
                        <>
                          Already have an account?{" "}
                          <span className="text-blue-600 font-bold underline">Sign in</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Subtle Alternative Option: Sign in with OTP */}
                  <div className="pt-2 border-t border-slate-100 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod("otp");
                        setOtpSent(false);
                        setOtpCode("");
                        setMsg({ text: "", type: "info" });
                      }}
                      className="text-xs text-slate-500 hover:text-blue-600 transition-colors flex items-center justify-center gap-1 mx-auto cursor-pointer"
                    >
                      <span>⚡</span>
                      <span>
                        {mode === "in"
                          ? "Can't remember password? Sign in with OTP instead"
                          : "Prefer code? Continue with OTP instead"}
                      </span>
                    </button>
                  </div>
                </form>
              )}

              {/* 3. SECONDARY: OTP Login Flow */}
              {authMethod === "otp" && (
                <div className="space-y-3">
                  <div className="text-left mb-1">
                    <p className="text-xs font-black text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span>⚡</span> One-Time Code (OTP) Login
                    </p>
                    <p className="text-[11px] text-slate-500">
                      We will send a login OTP / confirmation email to your inbox
                    </p>
                  </div>

                  {!otpSent ? (
                    <form onSubmit={handleSendOtp} className="space-y-3">
                      <input
                        type="email"
                        required
                        placeholder="Enter your email address"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors"
                      />
                      <button
                        type="submit"
                        disabled={busy || !email.trim()}
                        className="w-full py-3 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs sm:text-sm disabled:opacity-50 transition-all shadow-md cursor-pointer"
                      >
                        {busy ? "Sending Code…" : "Send OTP Code →"}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyOtp} className="space-y-3 animate-in fade-in duration-200">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500">Code sent to:</span>
                        <span className="font-bold text-slate-900 truncate max-w-[170px]">{email}</span>
                      </div>
                      <input
                        type="text"
                        required
                        autoFocus
                        maxLength={8}
                        placeholder="Enter 6-8 digit code"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ""))}
                        className="w-full rounded-xl border border-blue-400 bg-slate-50 px-4 py-2.5 text-center text-lg font-mono font-black tracking-widest text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors"
                      />
                      <button
                        type="submit"
                        disabled={busy || otpCode.length < 6}
                        className="w-full py-3 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs sm:text-sm disabled:opacity-50 transition-all shadow-md cursor-pointer"
                      >
                        {busy ? "Verifying…" : "Verify & Sign In →"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpSent(false);
                          setOtpCode("");
                        }}
                        className="text-xs text-slate-400 hover:text-slate-800 transition-colors text-center w-full block cursor-pointer"
                      >
                        ← Resend code or change email
                      </button>
                    </form>
                  )}

                  <div className="pt-2 text-center border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod("password");
                        setMsg({ text: "", type: "info" });
                      }}
                      className="text-xs text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      ← Back to Password login
                    </button>
                  </div>
                </div>
              )}

              {/* Feedback messages */}
              {msg.text && (
                <p
                  className={`text-xs rounded-xl p-3 font-semibold leading-relaxed ${
                    msg.type === "error"
                      ? "text-red-700 bg-red-50 border border-red-200"
                      : msg.type === "success"
                      ? "text-emerald-800 bg-emerald-50 border border-emerald-200"
                      : "text-amber-800 bg-amber-50 border border-amber-200"
                  }`}
                >
                  {msg.text}
                </p>
              )}
            </div>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-slate-400">
          Need help?{" "}
          <a
            href={`https://wa.me/${SUPPORT_WHATSAPP}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-emerald-500 hover:underline font-bold"
          >
            WhatsApp Support
          </a>
        </p>
      </div>

      <footer className="upr-web-only text-center py-4 text-xs text-slate-400 border-t border-slate-200 bg-white">
        © 2026 {ORG_NAME}. All rights reserved.
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#060B19] flex items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-600 border-t-[#FFB800]" />
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
