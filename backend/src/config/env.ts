/**
 * Checks the environment variables production cannot run without.
 *
 * Returns messages that name the variable and never its value, because these
 * lines end up in the host's logs.
 */
type Env = Record<string, string | undefined>;

/** The database a connection string points at, or "" when it names none. */
export function databaseName(uri: string): string {
  // mongodb+srv://user:password@host/NAME?options
  return uri.match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/)?.[1] ?? "";
}

function isWebOrigin(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function checkEnv(env: Env): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const get = (name: string) => (env[name] ?? "").trim();
  const production = env.NODE_ENV === "production";

  for (const name of ["JWT_SECRET", "ADMIN_JWT_SECRET"]) {
    if (!get(name)) errors.push(`${name} is not set. Logins will fail.`);
  }
  // Local development runs on defaults for everything below.
  if (!production) return { errors, warnings };

  const database = databaseName(get("MONGODB_URI"));
  if (!get("MONGODB_URI")) errors.push("MONGODB_URI is not set.");
  else if (!database) errors.push("MONGODB_URI has no database name, so MongoDB would use `test`.");
  else if (/_(dev|test)$/.test(database)) errors.push(`MONGODB_URI points at a development database (${database}).`);

  for (const name of ["FRONTEND_URL", "ADMIN_PANEL_URL"]) {
    if (!isWebOrigin(get(name))) errors.push(`${name} is missing or not a full URL. Browsers on that site would be blocked.`);
  }

  if (!get("TRUST_PROXY_HOPS")) {
    warnings.push("TRUST_PROXY_HOPS is not set. Visitors will share rate limits. See docs/PROJECT_DOCUMENTATION.md §12.");
  } else if (!/^\d+$/.test(get("TRUST_PROXY_HOPS"))) {
    errors.push("TRUST_PROXY_HOPS must be a whole number.");
  }
  if (!get("GEMINI_API_KEY")) warnings.push("GEMINI_API_KEY is not set. The AI concierge will be unavailable.");

  return { errors, warnings };
}
