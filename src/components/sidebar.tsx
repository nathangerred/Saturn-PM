"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Activity, Bell, Building2, CloudSnow, LayoutDashboard, Megaphone, PanelLeftClose, PanelLeftOpen, Settings, Store, Target } from "lucide-react";
import { cn } from "./ui";

const NAV = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/storms", label: "Storm Tracker", icon: CloudSnow },
  { href: "/opportunities", label: "Campaign Opportunities", icon: Target },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/brands", label: "Brands & Territories", icon: Building2 },
  { href: "/dealers", label: "Dealers", icon: Store },
  { href: "/notifications", label: "Notification History", icon: Bell },
  { href: "/system-health", label: "System Health", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

export function Sidebar() {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  return (
    <aside className={cn("sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-surface md:flex", collapsed ? "w-14" : "w-56")}>
      <div className="flex h-12 items-center gap-2 border-b border-border px-3">
        <CloudSnow className="h-5 w-5 shrink-0 text-accent" />
        {!collapsed && <span className="truncate text-[13px] font-semibold">Storm Intelligence</span>}
      </div>
      <nav className="flex-1 space-y-0.5 p-2">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link key={href} href={href} title={collapsed ? label : undefined}
              className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-muted hover:bg-surface-2 hover:text-text",
                active && "bg-surface-2 font-medium text-text")}>
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">{label}</span>}
            </Link>
          );
        })}
      </nav>
      <button onClick={() => setCollapsed((c) => !c)} className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-xs text-muted hover:text-text" aria-label="Toggle sidebar">
        {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <><PanelLeftClose className="h-4 w-4" /> Collapse</>}
      </button>
    </aside>
  );
}

export function MobileNav() {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-border bg-surface px-3 py-1.5 md:hidden">
      {NAV.map(({ href, label }) => (
        <Link key={href} href={href} className={cn("whitespace-nowrap rounded px-2 py-1 text-xs text-muted", (href === "/" ? path === "/" : path.startsWith(href)) && "bg-surface-2 text-text")}>{label}</Link>
      ))}
    </nav>
  );
}
