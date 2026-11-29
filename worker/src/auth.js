import { betterAuth } from "better-auth";

/**
 * PAYNEX external identity provider.
 * Keep this instance request-scoped because Cloudflare Worker bindings are
 * available per request and must not be captured at module initialization.
 */
export function createPaynexAuth(env) {
  const required = ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) {
    throw new Error("PAYNEX authentication is not configured: " + missing.join(", "));
  }

  const trustedOrigins = (env.AUTH_TRUSTED_ORIGINS || env.BETTER_AUTH_URL)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return betterAuth({
    appName: "PAYNEX",
    database: env.DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      // Turn on after a real transactional email sender is configured.
      requireEmailVerification: false
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        scope: ["openid", "email", "profile"],
        requireEmailVerification: true
      }
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
        allowDifferentEmails: false
      }
    },
    advanced: {
      useSecureCookies: true
    }
  });
}
