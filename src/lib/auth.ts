import "server-only";

export type Role = "admin" | "marketing_manager" | "viewer";
export interface CurrentUser { id: string; email: string; role: Role; mode: "dev" | "supabase" }

const RANK: Record<Role, number> = { viewer: 1, marketing_manager: 2, admin: 3 };

/**
 * Resolves the signed-in user.
 * - AUTH_MODE=dev (never honored when NODE_ENV=production): a local admin, for development only.
 * - Supabase Auth: not wired yet (needs the project's URL and keys; see DECISIONS.md D-007).
 * With neither configured, nobody is signed in, so every page and API denies access.
 * Fail closed.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  if (process.env.AUTH_MODE === "dev" && process.env.NODE_ENV !== "production") {
    return { id: "00000000-0000-4000-8000-000000000001", email: "dev-admin@example.invalid", role: "admin", mode: "dev" };
  }
  return null;
}

export function hasRole(user: CurrentUser | null, min: Role): boolean {
  return !!user && RANK[user.role] >= RANK[min];
}

export class AuthError extends Error {
  constructor(public status: 401 | 403) { super(status === 401 ? "Not signed in" : "Insufficient role"); }
}

export async function requireRole(min: Role): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) throw new AuthError(401);
  if (!hasRole(u, min)) throw new AuthError(403);
  return u;
}
