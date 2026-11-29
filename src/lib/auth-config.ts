export type AuthMode = "demo" | "supabase" | "unconfigured";

type RuntimeEnvironment = Record<string, string | undefined>;

export function getAuthMode(environment: RuntimeEnvironment = process.env): AuthMode {
  const url = environment.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = environment.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const configured = Boolean(
    url &&
      !url.includes("your-project-id") &&
      anonKey &&
      !anonKey.includes("your-anon-or-publishable-key"),
  );

  if (configured) return "supabase";
  return environment.NODE_ENV === "production" ? "unconfigured" : "demo";
}
