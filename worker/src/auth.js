import { betterAuth } from "better-auth";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

async function sendTransactionalEmail(env, { to, subject, html, text }) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
    throw new Error("Email delivery is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL.");
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "authorization": "Bearer " + env.RESEND_API_KEY,
      "content-type": "application/json"
    },
    body: JSON.stringify({ from: env.RESEND_FROM_EMAIL, to: [to], subject, html, text })
  });
  if (!response.ok) {
    throw new Error("Transactional email delivery failed with status " + response.status);
  }
}

export function createPaynexAuth(env) {
  const required = ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error("Missing auth configuration: " + missing.join(", "));
  if (String(env.BETTER_AUTH_SECRET).length < 32) {
    throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters");
  }

  const baseUrl = new URL(env.BETTER_AUTH_URL);
  if (baseUrl.protocol !== "https:" && baseUrl.hostname !== "localhost") {
    throw new Error("BETTER_AUTH_URL must use HTTPS");
  }
  const trustedOrigins = (env.AUTH_TRUSTED_ORIGINS || env.BETTER_AUTH_URL)
    .split(",").map((origin) => origin.trim()).filter(Boolean);

  return betterAuth({
    appName: "PAYNEX",
    database: env.DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins,
    emailAndPassword: {
      enabled: Boolean(env.RESEND_FROM_EMAIL),
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }) => {
        const resetUrl = String(url);
        await sendTransactionalEmail(env, {
          to: user.email,
          subject: "Reset your PAYNEX password",
          text: "Reset your PAYNEX password using this link: " + resetUrl,
          html: '<p>Reset your PAYNEX password:</p><p><a href="' + escapeHtml(resetUrl) + '">Reset password</a></p>'
        });
      }
    },
    emailVerification: {
      sendOnSignUp: Boolean(env.RESEND_FROM_EMAIL),
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        const verificationUrl = String(url);
        await sendTransactionalEmail(env, {
          to: user.email,
          subject: "Verify your PAYNEX email",
          text: "Verify your PAYNEX email address: " + verificationUrl,
          html: '<p>Verify your PAYNEX email address:</p><p><a href="' + escapeHtml(verificationUrl) + '">Verify email</a></p>'
        });
      }
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        scope: ["openid", "email", "profile"]
      }
    },
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"]
      }
    },
    advanced: { useSecureCookies: true }
  });
}
