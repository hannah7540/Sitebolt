"use client";

import { useCallback, useEffect, useState } from "react";
import WorkerDirectoryPanel from "@/components/workers/WorkerDirectoryPanel";
import { useAdminConsole } from "@/contexts/AdminConsoleContext";
import { fetchAllWorkerVocs, type WorkerVoc } from "@/lib/supabase";
import {
  canAssignPayRules,
  canManageSecuritySettings,
  canViewFinancialFields,
} from "@/lib/security-roles";

export default function DocketsWorkersPage() {
  const { workers, loading, sessionRole } = useAdminConsole();
  const [workerVocs, setWorkerVocs] = useState<WorkerVoc[]>([]);
  const [vocsLoading, setVocsLoading] = useState(true);

  const loadVocs = useCallback(async () => {
    setVocsLoading(true);
    try {
      const rows = await fetchAllWorkerVocs({
        workerIds: workers.map((worker) => worker.id),
      });
      setWorkerVocs(rows ?? []);
    } catch {
      setWorkerVocs([]);
    } finally {
      setVocsLoading(false);
    }
  }, [workers]);

  useEffect(() => {
    if (loading) return;
    void loadVocs();
  }, [loadVocs, loading]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Workers & admin staff</h1>
        <p className="text-sm text-slate-500">
          Invite users with the existing company-scoped invite flow. They land in this
          company&apos;s Dockets-Only experience.
        </p>
      </div>
      <WorkerDirectoryPanel
        workers={workers}
        workerVocs={workerVocs}
        loading={loading || vocsLoading}
        onRefresh={() => {
          void loadVocs();
        }}
        hideFinancialFields={!canViewFinancialFields(sessionRole)}
        canAssignPayRules={canAssignPayRules(sessionRole)}
        canManageWorkerRoles={canManageSecuritySettings(sessionRole)}
      />
    </div>
  );
}
