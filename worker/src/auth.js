import { betterAuth } from "better-auth";

/**
 * Request-scoped Better Auth configuration for Cloudflare Workers + native D1.
 * Better Auth v1.5+ supports a D1 binding directly.
 */
export function createPaynexAuth(env) {
  const required = ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error("Missing auth configuration: " + missing.join(", "));

  const trustedOrigins = (env.AUTH_TRUSTED_ORIGINS || env.BETTER_AUTH_URL)
    .split(",").map((origin) => origin.trim()).filter(Boolean);

  return betterAuth({
    appName: "PAYNEX",
    database: env.DB,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      // Enable after a transactional email sender is configured and tested.
      requireEmailVerification: false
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
