import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";

/**
 * Request-scoped Better Auth instance for Cloudflare Workers + D1.
 * Worker bindings are request-scoped and must not be captured at module load.
 */
export function createPaynexAuth(env) {
  const required = ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error("Missing auth configuration: " + missing.join(", "));

  const trustedOrigins = (env.AUTH_TRUSTED_ORIGINS || env.BETTER_AUTH_URL)
    .split(",").map((origin) => origin.trim()).filter(Boolean);

  return betterAuth({
    appName: "PAYNEX",
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite" }),
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      // Enable only after a transactional email sender is configured and tested.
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
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
        allowDifferentEmails: false
      }
    },
    advanced: { useSecureCookies: true }
  });
}
