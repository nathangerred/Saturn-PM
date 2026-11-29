import { Sidebar, MobileNav } from "@/components/sidebar";
import { Topbar } from "@/components/topbar";
import { getCurrentUser } from "@/lib/auth";
import { getSourceHealth } from "@/lib/ingestion/health";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <div className="max-w-md rounded-lg border border-border bg-surface p-6">
          <h1 className="text-base font-semibold">Sign-in required</h1>
          <p className="mt-2 text-[13px] text-muted">
            Authentication is not configured for this environment. Supabase Auth will be connected once project credentials are provided.
            For local development only, set <code>AUTH_MODE=dev</code>.
          </p>
        </div>
      </main>
    );
  }
  const health = await getSourceHealth(sql());
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar health={health} email={user.email} devMode={user.mode === "dev"} />
        <MobileNav />
        <main className="flex-1 p-4 lg:p-5">{children}</main>
      </div>
    </div>
  );
}
