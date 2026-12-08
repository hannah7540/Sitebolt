"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Briefcase,
  ClipboardList,
  FileBarChart2,
  Loader2,
  LogOut,
  Menu,
  Settings2,
  Users,
  X,
} from "lucide-react";
import CompanyLogo from "@/components/ui/CompanyLogo";
import CompanySwitcher from "@/components/organisation/CompanySwitcher";
import { useOrganisationWorkspace } from "@/components/organisation/OrganisationWorkspaceProvider";
import {
  AdminConsoleProvider,
  type AdminConsoleContextValue,
} from "@/contexts/AdminConsoleContext";
import {
  fetchAuthenticatedWorkerById,
  fetchWorkers,
  getWorkerAssignedProjectIds,
  isSupabaseConfigured,
  type Worker,
} from "@/lib/supabase";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { fetchProjects, getCachedProjects, type DbProject } from "@/lib/project-resolver";
import { resolveAdminWorkerFromAuthSession } from "@/lib/auth-profile";
import { redirectToLogin } from "@/lib/auth-guard";
import { isSuperAdminAccount, SUPER_ADMIN_CONSOLE_ROLE } from "@/lib/super-admin";
import {
  canAccessAdminConsole,
  canManageAccountsTimesheets,
  isAccountsTimesheetsReadOnly,
  normalizeAccountsAccessRole,
  normalizeSecurityRole,
} from "@/lib/security-roles";
import { setAdminWorkerId } from "@/lib/user-session";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import { isDocketsOnlyMode } from "@/lib/product-mode";
import { cn } from "@/lib/utils";

const NAV: Array<{
  href: string;
  label: string;
  icon: typeof ClipboardList;
  exact?: boolean;
}> = [
  { href: "/dockets", label: "Dashboard", icon: ClipboardList, exact: true },
  { href: "/dockets/projects", label: "Projects / Jobs", icon: Briefcase },
  { href: "/dockets/workers", label: "Workers", icon: Users },
  { href: "/dockets/reports", label: "Reports", icon: FileBarChart2 },
  { href: "/dockets/company", label: "Company", icon: Settings2 },
];

export default function DocketsOnlyShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const workspace = useOrganisationWorkspace();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [accessDenied, setAccessDenied] = useState<string | null>(null);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [sessionIdentity, setSessionIdentity] = useState<Worker | null>(null);
  const [projects, setProjects] = useState<DbProject[]>([]);
  const [authIsSuperAdmin, setAuthIsSuperAdmin] = useState(false);
  const [resolvedProductMode, setResolvedProductMode] = useState<string | null>(
    workspace?.activeCompany?.product_mode ?? null
  );

  useEffect(() => {
    let cancelled = false;
    async function loadMode() {
      try {
        const response = await fetch("/api/organisation/product-mode", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { product_mode?: string };
        if (!cancelled) setResolvedProductMode(payload.product_mode ?? "site-bolt");
      } catch {
        if (!cancelled) setResolvedProductMode("site-bolt");
      }
    }
    void loadMode();
    return () => {
      cancelled = true;
    };
  }, [workspace?.activeCompany?.id]);

  useEffect(() => {
    if (!workspace?.ready || !resolvedProductMode) return;
    if (!isDocketsOnlyMode(resolvedProductMode)) {
      router.replace("/projects");
    }
  }, [resolvedProductMode, router, workspace?.ready]);

  const loadSession = useCallback(async () => {
    setLoading(true);
    setSessionReady(false);
    setAccessDenied(null);

    if (!isSupabaseConfigured()) {
      setAccessDenied("Supabase is not configured.");
      setLoading(false);
      setSessionReady(true);
      return;
    }

    const supabase = createSupabaseBrowserClient();
    const { data: authData } = await supabase.auth.getUser();
    const authUser = authData.user;
    if (!authUser) {
      setLoading(false);
      setSessionReady(true);
      redirectToLogin(router, pathname);
      return;
    }

    const superAdmin = isSuperAdminAccount({
      email: authUser.email,
      metadata: (authUser.user_metadata ?? null) as Record<string, unknown> | null,
    });
    setAuthIsSuperAdmin(superAdmin);

    const workerData = await fetchWorkers();
    await fetchProjects();
    const projectRows = getCachedProjects();
    const authSession = await resolveAdminWorkerFromAuthSession();

    let identity: Worker | null = null;
    if (authSession.workerId) {
      setAdminWorkerId(authSession.workerId);
      identity = await fetchAuthenticatedWorkerById(authSession.workerId);
      setSessionIdentity(identity);
    } else if (!superAdmin) {
      setAccessDenied("Admin access required for the Dockets portal.");
      setLoading(false);
      setSessionReady(true);
      return;
    } else {
      setSessionIdentity(null);
    }

    const role = normalizeSecurityRole(identity?.security_role);
    if (!superAdmin && !canAccessAdminConsole(role)) {
      setAccessDenied("Admin access required for the Dockets portal.");
      setLoading(false);
      setSessionReady(true);
      return;
    }

    setWorkers(workerData);
    setProjects(projectRows);
    setLoading(false);
    setSessionReady(true);
  }, [pathname, router]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const sessionRole = useMemo(() => {
    if (authIsSuperAdmin) return SUPER_ADMIN_CONSOLE_ROLE;
    return normalizeSecurityRole(sessionIdentity?.security_role);
  }, [authIsSuperAdmin, sessionIdentity?.security_role]);

  const accountsAccessRole = useMemo(
    () =>
      authIsSuperAdmin
        ? "full_access"
        : normalizeAccountsAccessRole(sessionIdentity?.accounts_access_role),
    [authIsSuperAdmin, sessionIdentity?.accounts_access_role]
  );

  const assignedProjectIds = useMemo(
    () => (sessionIdentity ? getWorkerAssignedProjectIds(sessionIdentity) : []),
    [sessionIdentity]
  );

  const consoleValue = useMemo<AdminConsoleContextValue>(
    () => ({
      workers,
      projects,
      adminWorkerId: sessionIdentity?.id ?? null,
      sessionReady,
      loading,
      accessDenied,
      sessionRole,
      sessionSecurityRoleRaw: sessionIdentity?.security_role ?? null,
      accountsAccessRole,
      canAccessAccounts:
        authIsSuperAdmin || sessionIdentity?.can_access_accounts === true,
      assignedProjectIds,
      accountsReadOnly: isAccountsTimesheetsReadOnly(sessionRole, accountsAccessRole),
      canManageAccounts: canManageAccountsTimesheets(sessionRole),
    }),
    [
      workers,
      projects,
      sessionIdentity,
      sessionReady,
      loading,
      accessDenied,
      sessionRole,
      accountsAccessRole,
      assignedProjectIds,
      authIsSuperAdmin,
    ]
  );

  const onSignOut = async () => {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.replace("/login");
  };

  if (loading || !sessionReady || !workspace?.ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-500" />
        Loading dockets portal…
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {accessDenied}
        </p>
      </div>
    );
  }

  return (
    <AdminConsoleProvider value={consoleValue}>
      <div className="flex min-h-screen bg-slate-50 text-slate-900">
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-64 border-r border-slate-200 bg-white transition-transform lg:static lg:translate-x-0",
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          )}
        >
          <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-4">
            <CompanyLogo className="h-8 w-auto" />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-slate-900">
                {workspace.activeCompany?.company_name || "Dockets"}
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-orange-600">
                Dockets Only
              </p>
            </div>
          </div>
          <nav className="space-y-1 p-3">
            {NAV.map((item) => {
              const Icon = item.icon;
              const active = item.exact
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setSidebarOpen(false)}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold",
                    active
                      ? "bg-orange-600 text-white"
                      : "text-slate-700 hover:bg-slate-100"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </aside>

        {sidebarOpen ? (
          <button
            type="button"
            className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
            aria-label="Close menu"
            onClick={() => setSidebarOpen(false)}
          />
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden"
                onClick={() => setSidebarOpen((open) => !open)}
                aria-label="Open menu"
              >
                {sidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
              </button>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {sessionIdentity
                    ? getWorkerDisplayName(sessionIdentity)
                    : authIsSuperAdmin
                      ? "Master"
                      : "Admin"}
                </p>
                <p className="text-xs text-slate-500">Day dockets portal</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {authIsSuperAdmin ? <CompanySwitcher /> : null}
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-4 w-4" />
                Log out
              </button>
            </div>
          </header>
          <main className="flex-1 px-4 py-5 sm:px-6">{children}</main>
        </div>
      </div>
    </AdminConsoleProvider>
  );
}
