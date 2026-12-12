"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BarChart3, BookOpen, Home, IndianRupee, LayoutGrid, type LucideIcon, Plus, Settings, Users, X } from "lucide-react";
import { getToken, getUser, type User } from "@/lib/api";
import { cn, Spinner } from "@/components/ui";

type NavItem = { href: string; label: string; icon: LucideIcon; primary?: boolean };

/** The 7 sections of the app. */
export const NAV: NavItem[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/bill/new", label: "New Bill", icon: Plus, primary: true },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/payments", label: "Jama", icon: IndianRupee },
  { href: "/ledger", label: "Khata", icon: BookOpen },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/settings", label: "Settings", icon: Settings },
];

// Mobile bottom bar: the 4 most used + "More" for the rest.
const BOTTOM = ["/", "/customers", "/bill/new", "/payments"];

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!getToken()) { router.replace("/login"); return; }
    setUser(getUser());
    setReady(true);
  }, [router]);
  useEffect(() => setMore(false), [path]);

  if (!ready) return <Spinner />;

  const active = (href: string) =>
    href === "/" ? path === "/" : href === "/customers" ? path === "/customers" : path.startsWith(href);
  const moreActive = !BOTTOM.some((h) => active(h));

  return (
    <div className="min-h-dvh md:pl-64">
      {/* Desktop / tablet sidebar */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-stone-200 bg-white p-4 md:flex">
        <Link href="/" className="mb-6 flex items-center gap-2 px-2 text-xl font-bold text-brand-800">🥛 Dairy Bill</Link>
        <nav className="flex flex-col gap-1">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}
              className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5",
                n.primary && !active(n.href) && "bg-brand-700 text-white hover:bg-brand-800",
                active(n.href) ? "bg-brand-50 text-brand-800 ring-1 ring-brand-200" : !n.primary && "text-stone-700 hover:bg-stone-50")}>
              <n.icon className="h-6 w-6 shrink-0" />
              <span className="text-[17px] font-semibold">{n.label}</span>
            </Link>
          ))}
        </nav>
        <div className="mt-auto px-2 text-sm text-stone-500">{user?.full_name || user?.username}</div>
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-stone-200 bg-white/95 px-4 backdrop-blur md:hidden">
        <Link href="/" className="text-lg font-bold text-brand-800">🥛 Dairy Bill</Link>
        <Link href="/settings" aria-label="Settings" className={cn("rounded-full p-2", active("/settings") ? "bg-brand-50 text-brand-800" : "text-stone-600")}>
          <Settings className="h-6 w-6" />
        </Link>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-32 pt-4 md:pb-10 md:pt-8">{children}</main>

      {/* Mobile bottom nav */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-stone-200 bg-white pb-safe md:hidden">
        {BOTTOM.slice(0, 2).map((h) => <BottomItem key={h} href={h} active={active(h)} />)}
        <Link href="/bill/new" className="-mt-7 flex flex-col items-center">
          <span className={cn("flex h-16 w-16 items-center justify-center rounded-full bg-brand-700 text-white shadow-lg ring-4 ring-cream",
            active("/bill/new") && "bg-brand-800")}>
            <Plus className="h-9 w-9" strokeWidth={2.5} />
          </span>
          <span className="mt-0.5 text-[13px] font-bold text-brand-800">New Bill</span>
        </Link>
        <BottomItem href="/payments" active={active("/payments")} />
        <button type="button" onClick={() => setMore(true)}
          className={cn("flex flex-col items-center justify-center gap-0.5 py-2", moreActive ? "text-brand-700" : "text-stone-500")}>
          <LayoutGrid className="h-6 w-6" />
          <span className="text-[13px] font-semibold">More</span>
        </button>
      </nav>

      {/* "More" sheet: every section as a big tile */}
      {more && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:hidden" onClick={() => setMore(false)}>
          <div role="dialog" aria-modal="true" aria-label="All sections"
            className="w-full rounded-t-3xl bg-white p-4 pb-safe" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xl font-bold">All sections</h2>
              <button aria-label="Close" onClick={() => setMore(false)} className="rounded-full p-2 text-stone-500"><X className="h-6 w-6" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href}
                  className={cn("flex items-center gap-3 rounded-2xl p-3 ring-1",
                    active(n.href) ? "bg-brand-50 ring-brand-300" : "ring-stone-200 active:bg-stone-50")}>
                  <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl",
                    n.primary ? "bg-brand-700 text-white" : "bg-brand-50 text-brand-800")}><n.icon className="h-6 w-6" /></span>
                  <span className="text-[16px] font-semibold">{n.label}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function BottomItem({ href, active }: { href: string; active: boolean }) {
  const n = NAV.find((x) => x.href === href)!;
  return (
    <Link href={href} className={cn("flex flex-col items-center justify-center gap-0.5 py-2", active ? "text-brand-700" : "text-stone-500")}>
      <n.icon className="h-6 w-6" />
      <span className="text-[13px] font-semibold">{n.label}</span>
    </Link>
  );
}

/** Page heading with an optional one-line explanation underneath. */
export function PageTitle({ title, sub, action }: { title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold leading-tight">{title}</h1>
        {sub && <p className="mt-0.5 text-[15px] text-stone-500">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/** Customer name as shown in the app (English). The Hindi name is kept for the profile page, search and the PDF. */
export function NameBlock({ name, className, size = "md" }: {
  name: string; name_hi?: string | null; className?: string; size?: "md" | "lg";
}) {
  const big = size === "lg" ? "text-2xl" : "text-[17px]";
  return <span className={cn("block truncate font-semibold", big, className)}>{name}</span>;
}
