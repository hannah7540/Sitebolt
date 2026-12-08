"use client";

import { Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, Menu, X } from "lucide-react";
import Sidebar, { type ActiveView } from "@/components/Sidebar";
import AppScreenHeader from "@/components/layout/AppScreenHeader";
import CompanyLogo from "@/components/ui/CompanyLogo";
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
import { useOrganisationWorkspace } from "@/components/organisation/OrganisationWorkspaceProvider";
import { useProductMode } from "@/hooks/useProductMode";
import { isDocketsOnlyMode } from "@/lib/product-mode";
import { isSuperAdminAccount, SUPER_ADMIN_CONSOLE_ROLE } from "@/lib/super-admin";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { fetchProjects, getCachedProjects, type DbProject } from "@/lib/project-resolver";
import { resolveAdminWorkerFromAuthSession } from "@/lib/auth-profile";
import { redirectToLogin } from "@/lib/auth-guard";
import { isExemptFromAuthRedirect, shouldSkipAuthRedirect } from "@/lib/public-auth-paths";
import {
  DEFAULT_ADMIN_PROFILE_NAME,
  MASTER_PROJECT_DASHBOARD_PATH,
  setAdminWorkerId,
} from "@/lib/user-session";
import { getWorkerDisplayName } from "@/lib/worker-utils";
import {
  canAccessAdminConsole,
  canAccessEmailsModule,
  canAccessSmsModule,
  canAccessPayRules,
  canAddAccountsTimesheets,
  canManageAccountsTimesheets,
  isAccountsTimesheetsReadOnly,
  normalizeAccountsAccessRole,
  normalizeSecurityRole,
} from "@/lib/security-roles";
import {
  canAccessAccountsPath,
  canAccessOrganisationPath,
  canAccessOrganisationRoute,
  filterProjectsForRole,
  isEmailsPath,
  isSmsPath,
  isOrganisationPath,
  isPayRulesPath,
  isAccountsPath,
  isAddTimesheetsPath,
  resolveProjectTeamFallbackPath,
  PROJECT_VIEWS,
} from "@/lib/rbac-guards";
import {
  extractProjectIdFromPathname,
  getProjectViewPath,
  parseProjectRoute,
} from "@/lib/project-nav-routes";
import {
  buildConsoleNavHref,
  parseConsoleRoute,
} from "@/lib/console-nav-routes";
import { resolveOrganisationActiveView } from "@/lib/organisation-nav-routes";
import type { NavigateOptions } from "@/components/Sidebar";
import { cn } from "@/lib/utils";

interface AdminConsoleShellProps {
  children: ReactNode;
  requireAccountsAccess?: boolean;
  requireOrganisationAccess?: boolean;
  requirePayRulesAccess?: boolean;
  requireEmailsAccess?: boolean;
  requireSmsAccess?: boolean;
}

function isWorkerDashboardPath(pathname: string | null): boolean {
  return (
    pathname === "/worker-dashboard" ||
    pathname?.startsWith("/worker-dashboard/") === true
  );
}

function isAdminProfilePath(pathname: string | null): boolean {
  return pathname === "/admin/profile" || pathname === "/admin/profile/";
}

export default function AdminConsoleShell({
  children,
  requireAccountsAccess = false,
  requireOrganisationAccess = false,
  requirePayRulesAccess = false,
  requireEmailsAccess = false,
  requireSmsAccess = false,
}: AdminConsoleShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const workspace = useOrganisationWorkspace();
  const { productMode, ready: productModeReady } = useProductMode();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [sessionIdentity, setSessionIdentity] = useState<Worker | null>(null);
  const [sidebarProjects, setSidebarProjects] = useState<DbProject[]>([]);
  const [dashboardProject, setDashboardProject] = useState<DbProject | null>(null);
  const [adminWorkerId, setAdminWorkerIdState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionReady, setSessionReady] = useState(false);
  const [accessDenied, setAccessDenied] = useState<string | null>(null);
  const [authIsSuperAdmin, setAuthIsSuperAdmin] = useState(false);

  useEffect(() => {
    if (!productModeReady) return;
    if (!pathname?.startsWith("/dockets") && isDocketsOnlyMode(productMode)) {
      router.replace("/dockets");
    }
  }, [pathname, productMode, productModeReady, router]);

  const loadSession = useCallback(async () => {
    if (
      typeof window !== "undefined" &&
      (window.location.pathname.includes("/setyourpassword") ||
        window.location.pathname.includes("/reset-password") ||
        window.location.pathname.includes("/onboarding"))
    ) {
      setLoading(false);
      setSessionReady(true);
      return;
    }

    if (isExemptFromAuthRedirect(pathname) || shouldSkipAuthRedirect(pathname)) {
      setLoading(false);
      setSessionReady(true);
      return;
    }

    setLoading(true);
    setSessionReady(false);
    setAccessDenied(null);

    if (!isSupabaseConfigured()) {
      setAccessDenied(
        "Supabase is not configured. Add your credentials to .env.local to use the admin console."
      );
      setLoading(false);
      setSessionReady(true);
      return;
    }

    const workerData = await fetchWorkers();
    await fetchProjects();
    const projects = getCachedProjects();

    const supabase = createSupabaseBrowserClient();
    const { data: authData } = await supabase.auth.getUser();
    const authUser = authData.user;
    const superAdmin = isSuperAdminAccount({
      email: authUser?.email,
      metadata: (authUser?.user_metadata ?? null) as Record<string, unknown> | null,
    });
    setAuthIsSuperAdmin(superAdmin);

    const authSession = await resolveAdminWorkerFromAuthSession();

    if (!authSession.hasSession) {
      if (shouldSkipAuthRedirect(pathname)) {
        setLoading(false);
        setSessionReady(true);
        return;
      }
      setLoading(false);
      setSessionReady(true);
      redirectToLogin(router, pathname);
      return;
    }

    if (authSession.workerId) {
      setAdminWorkerId(authSession.workerId);
      setAdminWorkerIdState(authSession.workerId);
      setSessionIdentity(await fetchAuthenticatedWorkerById(authSession.workerId));
    } else if (superAdmin) {
      setSessionIdentity(null);
      setAdminWorkerIdState(null);
    } else if (isWorkerDashboardPath(pathname)) {
      // General workers keep the profile route; do not gate it as admin-only.
      setSessionIdentity(null);
      setAdminWorkerIdState(null);
    } else {
      setAccessDenied(
        "Your account is signed in but does not have admin console access. Sign in with an owner or admin account at /login."
      );
      setSessionIdentity(null);
      setAdminWorkerIdState(null);
    }

    setWorkers(workerData);
    setSidebarProjects(projects);
    const routeProjectId = extractProjectIdFromPathname(pathname);
    setDashboardProject(
      routeProjectId
        ? projects.find(
            (project) => project.id === routeProjectId || project.slug === routeProjectId
          ) ?? null
        : null
    );
    setLoading(false);
    setSessionReady(true);
  }, [pathname, router]);

  useEffect(() => {
    void loadSession();
  }, [loadSession, workspace?.activeCompany?.id]);

  const isSuperAdmin = authIsSuperAdmin || workspace?.isSuperAdmin === true;

  const sessionWorker = useMemo(
    () =>
      sessionIdentity ??
      workers.find((worker) => worker.id === adminWorkerId) ??
      null,
    [sessionIdentity, workers, adminWorkerId]
  );

  const adminProfileName = useMemo(() => {
    if (sessionWorker) return getWorkerDisplayName(sessionWorker);
    // Never fall back to a hard-coded owner name — that bleeds across sessions.
    return DEFAULT_ADMIN_PROFILE_NAME;
  }, [sessionWorker]);

  const sessionRole = useMemo(() => {
    if (isSuperAdmin) {
      const fromWorker = normalizeSecurityRole(sessionWorker?.security_role);
      return canAccessAdminConsole(fromWorker) ? fromWorker : SUPER_ADMIN_CONSOLE_ROLE;
    }
    return normalizeSecurityRole(sessionWorker?.security_role);
  }, [isSuperAdmin, sessionWorker]);

  const assignedProjectIds = useMemo(
    () => (sessionWorker ? getWorkerAssignedProjectIds(sessionWorker) : []),
    [sessionWorker]
  );

  const visibleProjects = useMemo(
    () => filterProjectsForRole(sessionRole, sidebarProjects, assignedProjectIds),
    [sessionRole, sidebarProjects, assignedProjectIds]
  );

  const sessionSecurityRoleRaw = useMemo(
    () =>
      sessionWorker?.security_role?.trim() ||
      (isSuperAdmin ? SUPER_ADMIN_CONSOLE_ROLE : null),
    [isSuperAdmin, sessionWorker]
  );

  const accountsAccessRole = useMemo(
    () =>
      isSuperAdmin
        ? "full_access"
        : normalizeAccountsAccessRole(sessionWorker?.accounts_access_role),
    [isSuperAdmin, sessionWorker]
  );

  const canAccessAccounts =
    isSuperAdmin || sessionWorker?.can_access_accounts === true;

  const accountsReadOnly = useMemo(
    () => isAccountsTimesheetsReadOnly(sessionRole, accountsAccessRole),
    [sessionRole, accountsAccessRole]
  );

  useEffect(() => {
    if (!sessionReady || loading) return;

    if (isSuperAdmin) {
      setAccessDenied(null);
      return;
    }

    if (!sessionWorker || workers.length === 0) return;

    if (!canAccessAdminConsole(sessionRole)) {
      if (isWorkerDashboardPath(pathname)) {
        return;
      }
      router.replace(`/worker-dashboard?worker_id=${sessionWorker.id}`);
      return;
    }

    const organisationRoute =
      requireOrganisationAccess || isOrganisationPath(pathname);
    if (organisationRoute && !canAccessOrganisationRoute(sessionRole)) {
      setAccessDenied("You do not have access to Organisation settings.");
      return;
    }
    if (
      isOrganisationPath(pathname) &&
      !canAccessOrganisationPath(sessionRole, pathname)
    ) {
      router.replace(resolveProjectTeamFallbackPath(pathname));
      return;
    }

    const payRulesRoute = requirePayRulesAccess || isPayRulesPath(pathname);
    if (payRulesRoute && !canAccessPayRules(sessionRole)) {
      setAccessDenied("You do not have access to Pay Rules.");
      return;
    }

    if (isAccountsPath(pathname) || requireAccountsAccess) {
      const allowed = canAccessAccountsPath(sessionRole, pathname || "/accounts");
      if (!allowed) {
        router.replace(resolveProjectTeamFallbackPath(pathname || "/accounts"));
        return;
      }
    }

    if (
      isAddTimesheetsPath(pathname) &&
      !canAddAccountsTimesheets(
        sessionSecurityRoleRaw ?? sessionRole,
        sessionWorker.accounts_access_role,
        sessionWorker.can_access_accounts
      )
    ) {
      setAccessDenied("You do not have permission to add timesheets.");
      return;
    }

    const emailsRoute = requireEmailsAccess || isEmailsPath(pathname);
    if (emailsRoute && !canAccessEmailsModule(sessionRole)) {
      setAccessDenied(
        "Access Denied: You do not have permission to view communications."
      );
      return;
    }

    const smsRoute = requireSmsAccess || isSmsPath(pathname);
    if (smsRoute && !canAccessSmsModule(sessionRole)) {
      setAccessDenied(
        "Access Denied: You do not have permission to view communications."
      );
      return;
    }

    setAccessDenied(null);
  }, [
    sessionReady,
    loading,
    isSuperAdmin,
    sessionWorker,
    workers.length,
    sessionRole,
    sessionSecurityRoleRaw,
    requireAccountsAccess,
    requireOrganisationAccess,
    requirePayRulesAccess,
    requireEmailsAccess,
    requireSmsAccess,
    pathname,
    router,
  ]);

  const routeContext = useMemo(() => parseProjectRoute(pathname), [pathname]);
  const sidebarActiveView = useMemo(() => {
    if (isWorkerDashboardPath(pathname) || isAdminProfilePath(pathname)) {
      return "my-profile";
    }
    const organisationView = resolveOrganisationActiveView(pathname);
    if (organisationView) return organisationView;
    return (
      parseConsoleRoute(pathname, null)?.view ?? routeContext?.view ?? "dashboard"
    );
  }, [pathname, routeContext?.view]);

  const handleNavigate = (view: ActiveView, options?: NavigateOptions) => {
    setSidebarOpen(false);
    const projectId =
      options?.projectId ??
      routeContext?.projectId ??
      extractProjectIdFromPathname(pathname) ??
      dashboardProject?.id ??
      visibleProjects[0]?.id ??
      null;

    if (projectId && PROJECT_VIEWS.includes(view)) {
      router.push(getProjectViewPath(projectId, view));
      return;
    }

    router.push(
      buildConsoleNavHref(view, {
        projectId,
        openAdd: options?.openAdd,
      })
    );
  };

  const handleOpenProfile = () => {
    setSidebarOpen(false);
    if (isAdminProfilePath(pathname)) return;
    router.push("/admin/profile");
  };

  const contextValue = useMemo<AdminConsoleContextValue>(
    () => ({
      workers,
      projects: visibleProjects,
      adminWorkerId,
      sessionReady,
      loading,
      accessDenied,
      sessionRole,
      sessionSecurityRoleRaw,
      accountsAccessRole,
      canAccessAccounts,
      assignedProjectIds,
      accountsReadOnly,
      canManageAccounts: canManageAccountsTimesheets(sessionRole),
    }),
    [
      workers,
      visibleProjects,
      adminWorkerId,
      sessionReady,
      loading,
      accessDenied,
      sessionRole,
      sessionSecurityRoleRaw,
      accountsAccessRole,
      canAccessAccounts,
      assignedProjectIds,
      accountsReadOnly,
    ]
  );

  if (loading || !sessionReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-transparent">
        <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-transparent p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">Access restricted</h1>
          <p className="mt-3 text-sm text-slate-600">{accessDenied}</p>
          <button
            type="button"
            onClick={() => router.push(MASTER_PROJECT_DASHBOARD_PATH)}
            className="mt-4 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600"
          >
            Return to dashboard
          </button>
        </div>
      </div>
    );
  }

  const workerDashboardRoute = isWorkerDashboardPath(pathname);
  const adminProfileRoute = isAdminProfilePath(pathname);

  if (workerDashboardRoute && !canAccessAdminConsole(sessionRole)) {
    return <>{children}</>;
  }

  return (
    <AdminConsoleProvider value={contextValue}>
      <div className="flex h-screen overflow-hidden bg-transparent">
        {sidebarOpen && (
          <button
            type="button"
            aria-label="Close sidebar"
            className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <div
          className={cn(
            "fixed inset-y-0 left-0 z-50 transform transition-transform duration-200 lg:static lg:translate-x-0",
            sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
          )}
        >
          <Suspense
            fallback={
              <aside className="flex h-full w-72 shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 ease-in-out lg:w-80" />
            }
          >
            <Sidebar
              activeView={sidebarActiveView}
              projects={sidebarProjects}
              assignedProjectIds={assignedProjectIds}
              selectedProjectId={routeContext?.projectId ?? dashboardProject?.id}
              sessionRole={sessionRole}
              sessionSecurityRoleRaw={sessionSecurityRoleRaw}
              accountsAccessRole={accountsAccessRole}
              canAccessAccounts={canAccessAccounts}
              permissionsLoading={loading}
              onNavigate={handleNavigate}
              profileName={adminProfileName}
              profileWorkerId={adminWorkerId}
              onOpenProfile={handleOpenProfile}
            />
          </Suspense>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <AppScreenHeader />

          <div className="mobile-safe-area-y flex items-center gap-3 border-b border-border bg-surface px-4 py-3 text-foreground lg:hidden">
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="rounded-md p-2 text-slate-600 hover:bg-orange-50 hover:text-orange-600"
              aria-label="Toggle sidebar"
            >
              {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            {workerDashboardRoute || adminProfileRoute ? (
              <span className="text-sm font-semibold text-slate-900">My Profile</span>
            ) : (
              <CompanyLogo size="sm" showFallback className="flex-1" />
            )}
          </div>

          <div
            className={cn(
              "relative z-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto",
              workerDashboardRoute
                ? "text-slate-800"
                : "p-6 text-slate-800 lg:p-8"
            )}
          >
            {children}
          </div>
        </div>
      </div>
    </AdminConsoleProvider>
  );
}
