"use client";

import { useCallback } from "react";
import ProjectsManagementPanel from "@/components/organisation/ProjectsManagementPanel";
import { useAdminConsole } from "@/contexts/AdminConsoleContext";
import { fetchProjects } from "@/lib/project-resolver";

export default function DocketsProjectsPage() {
  const { workers } = useAdminConsole();

  const handleProjectsChanged = useCallback(async () => {
    await fetchProjects();
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Projects / Jobs</h1>
        <p className="text-sm text-slate-500">
          Manage jobs for this dockets-only company. Scoped to the active organisation.
        </p>
      </div>
      <ProjectsManagementPanel
        workers={workers}
        onProjectsChanged={() => void handleProjectsChanged()}
      />
    </div>
  );
}
