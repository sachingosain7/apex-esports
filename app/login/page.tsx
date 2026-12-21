"use client";

import { useCallback, useEffect, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { ORG_NAME, SUPPORT_WHATSAPP } from "@/lib/config";
import { useDeviceProfile } from "@/lib/deviceCompat";
import { captureReferralFromUrl, claimStoredReferral } from "@/lib/referralClient";
import Link from "next/link";

type AuthView = "password" | "otp" | "recoveryRequest" | "recovery";

function LoginForm() {
  const params = useSearchParams();
  const nextUrl = params.get("next");
  const device = useDeviceProfile();

  const [authMethod, setAuthMethod] = useState<AuthView>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");

  // OTP states (for both Login OTP and Forgot Password Recovery OTP)
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [recoverySent, setRecoverySent] = useState(false);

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

  // Synchronous ref so onAuthStateChange NEVER hijacks email-link arrivals straight to "/"
  // before the "Open in Uprising App" handoff button can be shown/tapped.
  const isEmailLinkFlowRef = useRef(false);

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

  useEffect(() => {
    captureReferralFromUrl();
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session) await claimStoredReferral();
    })();
  }, []);

  const buildAppHandoffUrl = useCallback(
    (accessToken: string, refreshToken: string, flowType?: string) => {
      const q = nextUrl && nextUrl.startsWith("/") && !nextUrl.startsWith("//")
        ? `?next=${encodeURIComponent(nextUrl)}`
        : "";
      const t = flowType ? `&type=${encodeURIComponent(flowType)}` : "";
      return `uprising://login${q}#access_token=${encodeURIComponent(accessToken)}&refresh_token=${encodeURIComponent(refreshToken)}${t}`;
    },
    [nextUrl]
  );

  const handleRedirectAfterLogin = useCallback(async () => {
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
      isEmailLinkFlowRef.current = true;
      setMsg({
        text:
          decodeURIComponent(errDesc.replace(/\+/g, " ")) +
          " — Please tap 'Resend Verification' or sign in with Google.",
        type: "error",
      });
      setShowResendVerification(true);
    }

    const tokenHash = searchParams.get("token_hash");
    const rawType = searchParams.get("type") || hashParams.get("type") || "";
    const tokenType = (rawType || "signup") as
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
      isEmailLinkFlowRef.current = true;
      setAuthMethod("recovery");
    }

    const syncSessionAndHandoff = async (
      accessToken?: string,
      refreshToken?: string,
      flowType?: string
    ) => {
      let at = accessToken;
      let rt = refreshToken;
      if (!at || !rt) {
        const { data: sData } = await supabase.auth.getSession();
        at = sData.session?.access_token;
        rt = sData.session?.refresh_token;
      }
      if (at && rt) {
        const nativeUrl = buildAppHandoffUrl(at, rt, flowType);
        setAppDeepLinkUrl(nativeUrl);
      }
    };

    if (accessTokenInHash && refreshTokenInHash) {
      isEmailLinkFlowRef.current = true;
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
          const isNativeUA =
            /UprisingEsportsApp/i.test(navigator.userAgent) || Boolean(window.UprisingNative);
          if (tokenType === "recovery") {
            setAuthMethod("recovery");
            await syncSessionAndHandoff(accessTokenInHash, refreshTokenInHash, "recovery");
            setMsg({
              text: "Reset link verified! Set your new password below or open it inside the Uprising App.",
              type: "success",
            });
            return;
          }
          setVerificationConfirmedBanner(true);
          if (isNativeUA) {
            window.history.replaceState(null, "", "/login");
            await handleRedirectAfterLogin();
          } else {
            await syncSessionAndHandoff(accessTokenInHash, refreshTokenInHash, rawType || "magiclink");
          }
        });
    } else if (tokenHash) {
      isEmailLinkFlowRef.current = true;
      setBusy(true);
      supabase.auth
        .verifyOtp({ token_hash: tokenHash, type: tokenType })
        .then(async ({ data, error }) => {
          setBusy(false);
          if (error) {
            setMsg({
              text: `Link expired or invalid: ${error.message}. Enter your email below and request a fresh link.`,
              type: "error",
            });
            setShowResendVerification(true);
            return;
          }
          if (tokenType === "recovery") {
            setAuthMethod("recovery");
            await syncSessionAndHandoff(
              data.session?.access_token,
              data.session?.refresh_token,
              "recovery"
            );
            setMsg({ text: "Email verified! Set your new password below.", type: "success" });
            return;
          }
          setVerificationConfirmedBanner(true);
          if (data.session?.user) {
            setUser(data.session.user.email ?? null);
          }
          await syncSessionAndHandoff(
            data.session?.access_token,
            data.session?.refresh_token,
            rawType || "magiclink"
          );
          const isNativeUA =
            /UprisingEsportsApp/i.test(navigator.userAgent) || Boolean(window.UprisingNative);
          if (isNativeUA) {
            await handleRedirectAfterLogin();
          } else {
            setMsg({
              text: "Signed in! Tap 'Open Inside Uprising App' below to jump straight into your Android app.",
              type: "success",
            });
          }
        });
    } else if (pkceCode) {
      isEmailLinkFlowRef.current = true;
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
        await syncSessionAndHandoff(
          data.session?.access_token,
          data.session?.refresh_token,
          rawType || "magiclink"
        );
      });
    }
  }, [buildAppHandoffUrl, handleRedirectAfterLogin]);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: sData }) => {
      const sess = sData.session;
      const u = sess?.user || null;
      setUser(u?.email ?? null);
      if (sess?.access_token && sess?.refresh_token) {
        setAppDeepLinkUrl(buildAppHandoffUrl(sess.access_token, sess.refresh_token));
      }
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
        isEmailLinkFlowRef.current = true;
        setAuthMethod("recovery");
        if (session?.access_token && session?.refresh_token) {
          setAppDeepLinkUrl(buildAppHandoffUrl(session.access_token, session.refresh_token, "recovery"));
        }
        return;
      }
      if (session?.user) {
        setUser(session.user.email ?? null);
        if (session.access_token && session.refresh_token) {
          setAppDeepLinkUrl(buildAppHandoffUrl(session.access_token, session.refresh_token));
        }
        const { data: roles } = await supabase
          .from("admin_roles")
          .select("role")
          .eq("user_id", session.user.id);
        const userIsAdmin = (roles && roles.length > 0) ?? false;
        setIsAdmin(userIsAdmin);

        // If the user opened an email sign-in link in Chrome/browser, KEEP them on /login
        // so they can tap "Open Inside Uprising App" instead of silently redirecting to web home!
        const isNativeUA =
          typeof navigator !== "undefined" &&
          (/UprisingEsportsApp/i.test(navigator.userAgent) || Boolean(window.UprisingNative));

        if (event === "SIGNED_IN" && !isEmailLinkFlowRef.current) {
          if (isNativeUA) {
            await handleRedirectAfterLogin();
          } else {
            let redirect = nextUrl && nextUrl.startsWith("/") && !nextUrl.startsWith("//") ? nextUrl : null;
            if (!redirect && userIsAdmin) redirect = "/admin";
            window.location.href = redirect || "/";
          }
        }
      }
    });

    return () => {
      listener.subscription.unsubscribe();
    };
  }, [nextUrl, buildAppHandoffUrl, handleRedirectAfterLogin]);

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
          options: { emailRedirectTo },
        });
        if (error) throw error;

        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setMode("in");
          setShowResendVerification(true);
          setMsg({
            text: "An account with this email already exists! Tap 'Continue with Google' above, Sign In with your password, or tap 'Reset Password'.",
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
            text: `Confirmation link sent to ${cleanEmail}! Check Inbox/Spam and click the link—when it opens, tap "Open Inside Uprising App" on the page.`,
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
          text: "Your email is not confirmed yet. Check Gmail Inbox/Spam for the confirmation link, or tap 'Resend Verification Link' below.",
          type: "error",
        });
      } else if (lower.includes("invalid login credentials")) {
        setShowResendVerification(true);
        setMsg({
          text: "Invalid email or password. If you created this account using 'Continue with Google', tap Google above — or tap 'Reset' to set a password.",
          type: "error",
        });
      } else if (lower.includes("rate limit") || lower.includes("429")) {
        setMsg({
          text: "Supabase's free built-in mailer allows 2 emails/hour. Use 'Continue with Google' above for instant zero-wait login!",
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
        text: `Fresh verification link sent to ${cleanEmail}. Check Inbox & Spam.`,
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

  const handleSendRecoveryOtpOrLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setMsg({ text: "Enter your email address first.", type: "error" });
      return;
    }
    setBusy(true);
    setMsg({ text: "", type: "info" });
    try {
      // 1. Try custom server OTP route (sends genuine 6-digit OTP + link if Brevo/Resend is configured)
      const apiRes = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, purpose: "recovery" }),
      });
      const apiJson = await apiRes.json().catch(() => null);

      if (apiRes.ok && apiJson?.success) {
        setRecoverySent(true);
        setMsg({
          text: `6-digit password reset OTP & link sent to ${cleanEmail}! Enter the code below or tap the link in your mail.`,
          type: "success",
        });
        return;
      }

      // 2. Fallback to standard Supabase password recovery email
      const redirectTo =
        typeof window !== "undefined" ? `${window.location.origin}/login?type=recovery` : undefined;
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo });
      if (error) throw error;

      setRecoverySent(true);
      setMsg({
        text: `Reset email sent to ${cleanEmail}! Check Inbox & Spam: tap the Reset link in Gmail (or enter any 6-digit recovery code if present).`,
        type: "success",
      });
    } catch (err: unknown) {
      const raw = (err as Error).message || "Could not send password reset email.";
      if (raw.toLowerCase().includes("rate limit") || raw.includes("429")) {
        setMsg({
          text: "Hourly limit reached on Supabase's default mailer (2/hr). Tap 'Continue with Google' above for instant access, or add BREVO_API_KEY in Vercel for unlimited OTP emails.",
          type: "error",
        });
      } else {
        setMsg({ text: raw, type: "error" });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRecoveryOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = recoveryCode.trim();
    setMsg({ text: "", type: "info" });
    setBusy(true);
    isEmailLinkFlowRef.current = true;
    try {
      const { error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: cleanCode,
        type: "recovery",
      });
      if (error) throw error;
      setAuthMethod("recovery");
      setMsg({ text: "Code verified! Enter your new password below.", type: "success" });
    } catch (err: unknown) {
      isEmailLinkFlowRef.current = false;
      setMsg({
        text: (err as Error).message || "Invalid or expired recovery code.",
        type: "error",
      });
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
      setMsg({ text: "Password updated! Signing you in…", type: "success" });
      setAuthMethod("password");
      isEmailLinkFlowRef.current = false;
      await handleRedirectAfterLogin();
    } catch (err: unknown) {
      setMsg({ text: (err as Error).message || "Could not update password.", type: "error" });
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    setMsg({ text: "", type: "info" });
    setBusy(true);

    try {
      // 1. Try server-side 6-digit OTP email via Brevo/Resend (bypasses Supabase 2/hr limit & always sends digits)
      const apiRes = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          purpose: "login",
          next: nextUrl || "/",
        }),
      });
      const apiJson = await apiRes.json().catch(() => null);

      if (apiRes.ok && apiJson?.success) {
        setOtpSent(true);
        setMsg({
          text: `6-digit OTP sent to ${cleanEmail}! Check Inbox & Spam and enter the code below (or tap the link to open inside the App).`,
          type: "success",
        });
        return;
      }

      // 2. Fallback to Supabase built-in OTP/Magic Link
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
        text: `Login email sent to ${cleanEmail}! If you see a 6-8 digit OTP, enter it below. If it only shows a clickable link, tap the link — you'll get an "Open Inside Uprising App" button right after.`,
        type: "success",
      });
    } catch (err: unknown) {
      const raw = (err as Error).message || "Could not send OTP";
      if (raw.toLowerCase().includes("rate limit") || raw.includes("429")) {
        setMsg({
          text: "Supabase's default mailer rate limit (2 emails/hour) was reached. Tap 'Continue with Google' above for instant login, or add BREVO_API_KEY in Vercel.",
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
    setAppDeepLinkUrl(null);
    setVerificationConfirmedBanner(false);
    isEmailLinkFlowRef.current = false;
    setMsg({ text: "Signed out successfully", type: "info" });
  };

  return (
    <div
      className={`min-h-screen flex flex-col justify-between ${
        device.isNativeApp ? "bg-[#060B19] text-slate-100" : "bg-[#F4F6FB] text-slate-900"
      }`}
    >
      {/* Top Navbar (Web Only) */}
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

      {/* Centered Card */}
      <div className="w-full max-w-md mx-auto px-4 py-8 sm:py-12">
        <div className="rounded-3xl border border-slate-200/90 bg-white p-6 sm:p-7 shadow-xl text-slate-900">
          {/* Logo & Header */}
          <div className="mb-5 text-center">
            <div className="inline-flex items-center gap-1.5 text-xl font-black text-slate-900 tracking-tight">
              <span className="text-[#FFB800]">◆</span>
              <span>{ORG_NAME}</span>
            </div>
            <p className="text-slate-500 text-xs mt-1">
              {device.isNativeApp ? "Android App Account Portal" : "Player & Host Esports Portal"}
            </p>
          </div>

          {verificationConfirmedBanner && (
            <div className="mb-4 rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-4 text-xs font-bold text-emerald-950 space-y-2.5 shadow-sm">
              <p className="text-sm font-black">✅ Email Verified &amp; Account Ready!</p>
              <p className="text-[11px] font-medium text-emerald-800 leading-relaxed">
                {user
                  ? `Signed in as ${user}. Choose where you want to continue:`
                  : "Your account is verified. Enter your email & password below or tap Open Uprising App."}
              </p>
              {appDeepLinkUrl && !device.isNativeApp && (
                <a
                  href={appDeepLinkUrl}
                  className="w-full py-3 px-4 rounded-xl bg-[#0A1128] hover:bg-slate-900 text-[#FFB800] font-black text-xs flex items-center justify-center gap-2 shadow-md"
                >
                  <span>📱</span>
                  <span>Open Inside Uprising Android App →</span>
                </a>
              )}
              {!device.isNativeApp && (
                <button
                  type="button"
                  onClick={handleRedirectAfterLogin}
                  className="w-full py-2.5 px-3 rounded-xl bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 font-bold text-xs cursor-pointer"
                >
                  🌐 Continue on Website Instead →
                </button>
              )}
            </div>
          )}

          {authMethod === "recovery" ? (
            <form onSubmit={handleUpdateRecoveredPassword} className="space-y-3">
              <p className="text-xs font-black text-slate-900 uppercase tracking-wider">
                🔑 Set New Password
              </p>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  placeholder="New password (8+ characters)"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-3.5 pr-11 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500 hover:text-slate-800 px-1.5 py-1 cursor-pointer"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] px-4 py-3 font-black text-xs sm:text-sm text-slate-950 disabled:opacity-50 cursor-pointer"
              >
                {busy ? "Saving…" : "Save Password & Sign In →"}
              </button>
              {appDeepLinkUrl && !device.isNativeApp && (
                <a
                  href={appDeepLinkUrl}
                  className="w-full text-center rounded-xl bg-[#0A1128] text-[#FFB800] font-black px-4 py-2.5 text-xs block shadow-sm"
                >
                  📱 Or Open Reset Screen Inside Uprising App →
                </a>
              )}
              {msg.text && (
                <p
                  className={`text-xs rounded-xl p-3 font-semibold ${
                    msg.type === "error"
                      ? "bg-red-50 border border-red-200 text-red-700"
                      : "bg-emerald-50 border border-emerald-200 text-emerald-800"
                  }`}
                >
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
                    className="w-full text-center rounded-xl bg-[#0A1128] hover:bg-slate-900 text-[#FFB800] font-black px-4 py-3 text-xs block shadow-md"
                  >
                    📱 Open Account Inside Uprising Android App →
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
            /* Authentication Form */
            <div className="space-y-4">
              {/* 1. Primary 1-Click Google Login */}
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
                <span>{googleBusy ? "Opening Google…" : "Continue with Google (Instant)"}</span>
              </button>

              {/* Mode Switcher Bar */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMethod("password");
                    setMode("in");
                    setMsg({ text: "", type: "info" });
                  }}
                  className={`py-2 px-1 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    authMethod === "password" && mode === "in"
                      ? "bg-white text-slate-950 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMethod("password");
                    setMode("up");
                    setMsg({ text: "", type: "info" });
                  }}
                  className={`py-2 px-1 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    authMethod === "password" && mode === "up"
                      ? "bg-white text-slate-950 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMethod("otp");
                    setMsg({ text: "", type: "info" });
                  }}
                  className={`py-2 px-1 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    authMethod === "otp"
                      ? "bg-white text-blue-700 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  OTP Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMethod("recoveryRequest");
                    setMsg({ text: "", type: "info" });
                  }}
                  className={`py-2 px-1 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    authMethod === "recoveryRequest"
                      ? "bg-white text-amber-700 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Forgot
                </button>
              </div>

              {/* 2. Password Sign In / Sign Up */}
              {authMethod === "password" && (
                <form onSubmit={handlePasswordSubmit} className="space-y-3">
                  <div>
                    <p className="text-xs font-black text-slate-900 uppercase tracking-wider">
                      {mode === "in" ? "Sign In with Email & Password" : "Create New Account"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {mode === "in"
                        ? "Enter your registered email & password"
                        : "Enter Gmail & password (8+ chars) — verify once to activate"}
                    </p>
                  </div>

                  <input
                    type="email"
                    required
                    placeholder="Gmail / Email address"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors placeholder:text-slate-400"
                  />

                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={8}
                      placeholder="Password (8+ characters)"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 pl-3.5 pr-12 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors placeholder:text-slate-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-500 hover:text-slate-800 px-1.5 py-1 cursor-pointer"
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>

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

                  <div className="flex items-center justify-between gap-2 text-[11px] pt-0.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMethod("recoveryRequest");
                        setMsg({ text: "", type: "info" });
                      }}
                      className="text-blue-600 hover:underline font-bold cursor-pointer"
                    >
                      Forgot password? (OTP / Link)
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
                </form>
              )}

              {/* 3. One-Time Password (OTP) Login Flow */}
              {authMethod === "otp" && (
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-black text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
                      <span>⚡</span> Email OTP / Magic Link Login
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Get a 6-digit login code or direct sign-in link in your inbox
                    </p>
                  </div>

                  <form onSubmit={handleSendOtp} className="space-y-2.5">
                    <input
                      type="email"
                      required
                      placeholder="Enter your Gmail / Email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-blue-600 focus:bg-white transition-colors"
                    />
                    <button
                      type="submit"
                      disabled={busy || !email.trim()}
                      className="w-full py-3 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs sm:text-sm disabled:opacity-50 transition-all shadow-md cursor-pointer"
                    >
                      {busy ? "Sending…" : otpSent ? "Resend Login OTP / Link →" : "Send Login OTP →"}
                    </button>
                  </form>

                  {otpSent && (
                    <form
                      onSubmit={handleVerifyOtp}
                      className="space-y-2.5 pt-2 border-t border-slate-100 animate-in fade-in duration-200"
                    >
                      <label className="block text-[11px] font-bold text-slate-600">
                        Have a numeric OTP code? Enter it here:
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={8}
                        placeholder="6-8 digit code"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ""))}
                        className="w-full rounded-xl border border-blue-400 bg-slate-50 px-4 py-2.5 text-center text-lg font-mono font-black tracking-widest text-slate-900 outline-none focus:border-blue-600 focus:bg-white"
                      />
                      <button
                        type="submit"
                        disabled={busy || otpCode.length < 6}
                        className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs sm:text-sm disabled:opacity-50 cursor-pointer"
                      >
                        {busy ? "Verifying…" : "Verify OTP & Sign In →"}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* 4. Forgot Password (OTP + Reset Link) Flow */}
              {authMethod === "recoveryRequest" && (
                <div className="space-y-3">
                  <div>
                    <p className="text-xs font-black text-amber-800 uppercase tracking-wider flex items-center gap-1.5">
                      <span>🔑</span> Reset Password (OTP or Link)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Enter your registered email to receive a password reset OTP &amp; link
                    </p>
                  </div>

                  <form onSubmit={handleSendRecoveryOtpOrLink} className="space-y-2.5">
                    <input
                      type="email"
                      required
                      placeholder="Registered Gmail / Email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 outline-none focus:border-amber-600 focus:bg-white transition-colors"
                    />
                    <button
                      type="submit"
                      disabled={busy || !email.trim()}
                      className="w-full py-3 rounded-xl bg-[#FFB800] hover:bg-[#F59E0B] text-slate-950 font-black text-xs sm:text-sm disabled:opacity-50 shadow-md cursor-pointer"
                    >
                      {busy
                        ? "Sending…"
                        : recoverySent
                        ? "Resend Reset OTP / Link →"
                        : "Send Reset OTP & Link →"}
                    </button>
                  </form>

                  {recoverySent && (
                    <form
                      onSubmit={handleVerifyRecoveryOtp}
                      className="space-y-2.5 pt-2 border-t border-slate-100 animate-in fade-in duration-200"
                    >
                      <label className="block text-[11px] font-bold text-slate-600">
                        Enter 6-8 digit Reset OTP (or tap the reset link in Gmail):
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={8}
                        placeholder="6-8 digit reset OTP"
                        value={recoveryCode}
                        onChange={(e) => setRecoveryCode(e.target.value.replace(/[^0-9]/g, ""))}
                        className="w-full rounded-xl border border-amber-400 bg-slate-50 px-4 py-2.5 text-center text-lg font-mono font-black tracking-widest text-slate-900 outline-none focus:border-amber-600 focus:bg-white"
                      />
                      <button
                        type="submit"
                        disabled={busy || recoveryCode.length < 6}
                        className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs sm:text-sm disabled:opacity-50 cursor-pointer"
                      >
                        {busy ? "Verifying…" : "Verify Reset OTP →"}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Feedback banner */}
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
