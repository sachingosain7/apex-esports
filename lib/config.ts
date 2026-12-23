// ============================================================
// Central brand & payment configuration for Uprising Esports
// Edit this single file to rebrand the entire platform.
// ============================================================

/** Displayed name of the organization */
export const ORG_NAME = "Uprising Esports";

/** Short tagline used in hero sections and meta tags */
export const ORG_TAGLINE = "Built for the Underdogs — Daily scrims, tournaments & leagues with real cash prizes";

/** UPI Virtual Payment Address — shown on QR and copy button */
export const UPI_ID = "7678539690@yespop";

/** Payee name that appears in UPI apps (matches organization, no personal name) */
export const UPI_PAYEE_NAME = "Uprising Esports";

/** Primary live domain (free Vercel subdomain; swap to custom .in later) */
export const SITE_DOMAIN = "uprisingesports.vercel.app";

/** Full canonical base URL */
export const SITE_URL = "https://uprisingesports.vercel.app";

/** Dedicated Android APK App Link page & 1-tap direct APK release download URL */
export const ANDROID_APP_PAGE = `${SITE_URL}/download-app`;
export const ANDROID_APK_BUILD_URL =
  "https://github.com/sachingosain7/apex-esports/releases/latest/download/Uprising-Esports.apk";

/** Official Social & Community Channels */
export const SOCIAL_INSTAGRAM_URL = "https://www.instagram.com/uprisingesports.vercel.apps/";
export const SOCIAL_YOUTUBE_URL = "https://www.youtube.com/@uprisingesports1";
export const SOCIAL_FACEBOOK_URL = "https://www.facebook.com/profile.php?id=61597581194626";
export const SOCIAL_DISCORD_URL = "https://discord.gg/T8DwYxYM6";
export const SOCIAL_LINKTREE_URL = "https://linktr.ee/uprisingesports";

/** Official support email (must match the email registered with the payment gateway) */
export const SUPPORT_EMAIL = "uprisingesports1@gmail.com";

// ============================================================
// Legal & Business Information (payment-gateway / KYC compliance)
// Shown on the footer, Contact Us, Terms and Refund pages so the
// gateway's website-verification checks pass.
// ============================================================

/** Registered legal / trade name (exactly as on the payment-gateway KYC & bank account) */
export const LEGAL_BUSINESS_NAME = "Uprising Esports";

/** Legal owner / proprietor behind the brand */
export const PROPRIETOR_NAME = "Sachin Gosain";

/** Business constitution */
export const BUSINESS_ENTITY_TYPE = "Sole Proprietorship";

/** Registered business address (city, state, PIN) */
export const BUSINESS_ADDRESS = "Ghaziabad, Uttar Pradesh – 201014, India";

/** Customer-care phone number (display format) */
export const SUPPORT_PHONE = "+91 97170 57552";

/** GSTIN — leave empty if not GST-registered */
export const GSTIN = "";

/**
 * WhatsApp support number (with country code, no spaces or dashes).
 * Used for support deep-links: https://wa.me/<SUPPORT_WHATSAPP>
 */
export const SUPPORT_WHATSAPP = "919717057552";

/** Slot hold duration in seconds (must match Supabase create_order logic) */
export const SLOT_HOLD_SECONDS = 600; // 10 minutes

/**
 * Enable automated Cashfree checkout buttons ONLY when Production Cashfree KYC is Active
 * and NEXT_PUBLIC_CASHFREE_LIVE="true" is set in Vercel environment variables.
 */
export const CASHFREE_LIVE_ENABLED = process.env.NEXT_PUBLIC_CASHFREE_LIVE === "true";
