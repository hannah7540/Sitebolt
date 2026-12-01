-- Allow managers/admins to insert/update leave_requests, timesheets, and
-- calendar events for other workers (bulk Add Other Leave / admin calendar).
-- Keeps existing worker own-row policies. Safe to re-run.

DROP POLICY IF EXISTS "Managers manage leave requests" ON public.leave_requests;
CREATE POLICY "Managers manage leave requests"
  ON public.leave_requests
  FOR ALL
  USING (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND COALESCE(w.security_role, 'general_worker') IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'project_super_admin',
            'project_admin',
            'project_manager',
            'supervisor',
            'site_supervisor'
          )
      )
    )
  )
  WITH CHECK (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND COALESCE(w.security_role, 'general_worker') IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'project_super_admin',
            'project_admin',
            'project_manager',
            'supervisor',
            'site_supervisor'
          )
      )
    )
  );

DROP POLICY IF EXISTS "Managers manage worker timesheets" ON public.worker_timesheets;
CREATE POLICY "Managers manage worker timesheets"
  ON public.worker_timesheets
  FOR ALL
  USING (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND COALESCE(w.security_role, 'general_worker') IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'project_super_admin',
            'project_admin',
            'project_manager',
            'supervisor',
            'site_supervisor'
          )
      )
    )
  )
  WITH CHECK (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND COALESCE(w.security_role, 'general_worker') IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'project_super_admin',
            'project_admin',
            'project_manager',
            'supervisor',
            'site_supervisor'
          )
      )
    )
  );

DROP POLICY IF EXISTS "Managers manage worker calendar events"
  ON public.worker_calendar_events;
CREATE POLICY "Managers manage worker calendar events"
  ON public.worker_calendar_events
  FOR ALL
  USING (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND COALESCE(w.security_role, 'general_worker') IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'project_super_admin',
            'project_admin',
            'project_manager',
            'supervisor',
            'site_supervisor'
          )
      )
    )
  )
  WITH CHECK (
    public.is_authenticated_user()
    AND (
      public.is_platform_admin()
      OR public.current_profile_role() IN (
        'owner',
        'full_access',
        'super_admin',
        'admin_access',
        'project_super_admin',
        'project_admin',
        'project_manager',
        'supervisor',
        'site_supervisor'
      )
      OR EXISTS (
        SELECT 1
        FROM public.workers w
        WHERE w.auth_user_id = auth.uid()
          AND COALESCE(w.security_role, 'general_worker') IN (
            'owner',
            'full_access',
            'super_admin',
            'admin_access',
            'project_super_admin',
            'project_admin',
            'project_manager',
            'supervisor',
            'site_supervisor'
          )
      )
    )
  );

COMMENT ON POLICY "Managers manage leave requests" ON public.leave_requests IS
  'Admins/managers may create and update leave for any worker (bulk calendar leave).';
COMMENT ON POLICY "Managers manage worker timesheets" ON public.worker_timesheets IS
  'Admins/managers may create leave-driven timesheets for any worker.';
COMMENT ON POLICY "Managers manage worker calendar events" ON public.worker_calendar_events IS
  'Admins/managers may create leave calendar badges for any worker.';
