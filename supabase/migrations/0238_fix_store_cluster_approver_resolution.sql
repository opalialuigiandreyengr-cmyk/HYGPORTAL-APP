-- Migration 0238: Fix Cluster Manager and Store Duty approver resolution
-- Fixes two issues in find_request_approver:
-- 1. authority_assignments.store_id / cluster_id / area_id was overwritten by the
--    approver's primary employee_assignments row, causing Cluster Managers (and Store/Area
--    Managers) with multi-cluster or different home assignments to miss the match and
--    escalate to Area Manager (Level 5).
-- 2. department_approval_ladders.approver_position_id is now prioritized in ORDER BY
--    for authority_assignments instead of hard-filtering out valid approvers at that
--    authority_level whose position title differs (e.g. Cluster Head vs Cluster Manager).

create or replace function public.find_request_approver(
  p_assignment_id uuid,
  p_required_function_id uuid,
  p_starting_level int,
  p_requester_employee_id uuid,
  p_used_employee_ids uuid[] default '{}',
  p_override_store_id uuid default null
)
returns table (
  approver_employee_id uuid,
  approver_user_profile_id uuid,
  resolved_level int
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assignment public.employee_assignments;
  v_requester_level int;
  v_search_start_level int;
  v_level int;
  v_authority public.authority_assignments;
  v_required_position_id uuid;
  v_has_configured_ladder boolean := false;
  v_authority_store_id uuid;
  v_authority_cluster_id uuid;
  v_authority_area_id uuid;
begin
  select *
  into v_assignment
  from public.employee_assignments
  where id = p_assignment_id;

  if v_assignment.id is null then
    return;
  end if;

  -- Override store/cluster/area/company when a duty store is explicitly selected
  if p_override_store_id is not null then
    v_assignment.store_id := p_override_store_id;
    v_assignment.cluster_id := null;
    v_assignment.area_id := null;
    select
      coalesce(s.company_id, v_assignment.company_id),
      s.cluster_id,
      coalesce(s.area_id, cl.area_id)
    into
      v_assignment.company_id,
      v_assignment.cluster_id,
      v_assignment.area_id
    from public.stores s
    left join public.clusters cl on cl.id = s.cluster_id
    where s.id = p_override_store_id;
  end if;

  -- 1. Resolve store, cluster, and area for the requester assignment
  if v_assignment.store_id is not null and (v_assignment.area_id is null or v_assignment.cluster_id is null) then
    select
      coalesce(v_assignment.area_id, s.area_id, cl.area_id),
      coalesce(v_assignment.cluster_id, s.cluster_id)
    into v_assignment.area_id, v_assignment.cluster_id
    from public.stores s
    left join public.clusters cl on cl.id = s.cluster_id
    where s.id = v_assignment.store_id;
  elsif v_assignment.cluster_id is not null and v_assignment.area_id is null then
    select coalesce(cl.area_id, v_assignment.area_id)
    into v_assignment.area_id
    from public.clusters cl
    where cl.id = v_assignment.cluster_id;
  end if;

  -- Fallback to authority assignment only when no duty store override was given
  if p_override_store_id is null then
    if v_assignment.area_id is null then
      select aa.area_id
      into v_assignment.area_id
      from public.authority_assignments aa
      where aa.employee_id = v_assignment.employee_id
        and aa.area_id is not null
        and aa.is_active = true
        and aa.effective_from <= current_date
        and (aa.effective_to is null or aa.effective_to >= current_date)
      order by aa.created_at desc
      limit 1;
    end if;

    if v_assignment.cluster_id is null then
      select aa.cluster_id
      into v_assignment.cluster_id
      from public.authority_assignments aa
      where aa.employee_id = v_assignment.employee_id
        and aa.cluster_id is not null
        and aa.is_active = true
        and aa.effective_from <= current_date
        and (aa.effective_to is null or aa.effective_to >= current_date)
      order by aa.created_at desc
      limit 1;
    end if;
  end if;

  select p.authority_level
  into v_requester_level
  from public.positions p
  where p.id = v_assignment.position_id
  limit 1;

  v_search_start_level := greatest(
    coalesce(p_starting_level, 1),
    coalesce(v_requester_level, 0) + 1
  );

  for v_level in v_search_start_level..8 loop
    v_required_position_id := null;
    v_has_configured_ladder := false;

    select l.approver_position_id, true
    into v_required_position_id, v_has_configured_ladder
    from public.department_approval_ladders l
    where l.department_id = v_assignment.department_id
      and l.authority_level = v_level
    limit 1;

    for v_authority in
      select aa.*
      from public.authority_assignments aa
      where aa.authority_level = v_level
        and (
          v_has_configured_ladder
          or v_level >= 7
          or aa.function_id = p_required_function_id
        )
        and (
          v_level in (2, 4, 5)
          or v_required_position_id is null
          or exists (
            select 1
            from public.employee_assignments ea
            where ea.employee_id = aa.employee_id
              and ea.position_id = v_required_position_id
              and ea.is_primary = true
              and ea.effective_from <= current_date
              and (ea.effective_to is null or ea.effective_to >= current_date)
          )
        )
        and aa.is_active = true
        and aa.effective_from <= current_date
        and (aa.effective_to is null or aa.effective_to >= current_date)
        and aa.employee_id <> p_requester_employee_id
        and not (aa.employee_id = any(p_used_employee_ids))
        and exists (
          select 1 from public.employees e
          left join public.user_profiles up on up.employee_id = e.id
          left join auth.users au on au.id = up.auth_user_id
          where e.id = aa.employee_id
            and lower(trim(coalesce(e.employment_status, 'active'))) not in ('banned', 'inactive', 'terminated', 'resigned')
            and coalesce(up.is_active, true) = true
            and (au.banned_until is null or au.banned_until <= now())
        )
      order by
        case when v_required_position_id is not null and exists (
          select 1 from public.employee_assignments ea_pos
          where ea_pos.employee_id = aa.employee_id
            and ea_pos.is_primary = true
            and ea_pos.position_id = v_required_position_id
        ) then 0 else 1 end,
        case when v_level = 2 and exists (
          select 1 from public.employee_assignments ea_sm
          join public.positions pos_sm on pos_sm.id = ea_sm.position_id
          where ea_sm.employee_id = aa.employee_id
            and ea_sm.is_primary = true
            and lower(trim(pos_sm.name)) like '%store manager%'
            and lower(trim(pos_sm.name)) not like '%assistant%'
            and lower(trim(pos_sm.name)) not like '%asst%'
        ) then 0 else 1 end,
        case when (
          (v_level = 2 and aa.store_id = v_assignment.store_id)
          or (v_level = 4 and aa.cluster_id = v_assignment.cluster_id)
          or (v_level = 5 and aa.area_id = v_assignment.area_id)
        ) then 0 else 1 end,
        case when exists (
          select 1 from public.employee_assignments ea_d
          where ea_d.employee_id = aa.employee_id
            and ea_d.is_primary = true
            and ea_d.department_id = v_assignment.department_id
        ) then 0 else 1 end,
        case when exists (
          select 1 from public.employee_assignments ea_c
          where ea_c.employee_id = aa.employee_id
            and ea_c.is_primary = true
            and ea_c.company_id = v_assignment.company_id
        ) then 0 else 1 end,
        aa.created_at asc
    loop
      -- Keep authority_assignments scope FIRST so multi-store/cluster assignments are not
      -- overwritten by the approver's home employee_assignments row.
      v_authority_store_id := v_authority.store_id;
      v_authority_cluster_id := v_authority.cluster_id;
      v_authority_area_id := v_authority.area_id;

      select
        coalesce(v_authority_store_id, ea.store_id),
        coalesce(v_authority_cluster_id, ea.cluster_id, s.cluster_id),
        coalesce(v_authority_area_id, ea.area_id, s.area_id, cl.area_id)
      into v_authority_store_id, v_authority_cluster_id, v_authority_area_id
      from public.employee_assignments ea
      left join public.stores s on s.id = ea.store_id
      left join public.clusters cl on cl.id = coalesce(ea.cluster_id, s.cluster_id)
      where ea.employee_id = v_authority.employee_id
        and ea.is_primary = true
        and ea.effective_from <= current_date
        and (ea.effective_to is null or ea.effective_to >= current_date)
      order by ea.created_at desc
      limit 1;

      v_authority.store_id := v_authority_store_id;
      v_authority.cluster_id := v_authority_cluster_id;
      v_authority.area_id := v_authority_area_id;

      if (
        v_has_configured_ladder
        and (
          (
            v_level = 2 and (
              (
                v_authority.store_id is null
                and not exists (
                  select 1 from public.employee_store_assignments esa
                  where esa.employee_id = v_authority.employee_id
                )
              )
              or (
                v_assignment.store_id is not null
                and (
                  v_authority.store_id = v_assignment.store_id
                  or exists (
                    select 1 from public.employee_store_assignments esa
                    where esa.employee_id = v_authority.employee_id
                      and esa.store_id = v_assignment.store_id
                  )
                )
              )
            )
          )
          or (
            v_level = 4 and (
              (
                v_assignment.cluster_id is not null
                and (
                  v_authority.cluster_id = v_assignment.cluster_id
                  or (
                    v_authority.cluster_id is null
                    and exists (
                      select 1
                      from public.employee_store_assignments esa
                      join public.stores st on st.id = esa.store_id
                      where esa.employee_id = v_authority.employee_id
                        and st.cluster_id = v_assignment.cluster_id
                    )
                  )
                )
              )
              or (v_assignment.cluster_id is null and v_authority.cluster_id is null)
            )
          )
          or (
            v_level = 5 and (
              (
                v_assignment.area_id is not null
                and (
                  v_authority.area_id = v_assignment.area_id
                  or (
                    v_authority.area_id is null
                    and exists (
                      select 1
                      from public.employee_store_assignments esa
                      join public.stores st on st.id = esa.store_id
                      left join public.clusters cl on cl.id = st.cluster_id
                      where esa.employee_id = v_authority.employee_id
                        and coalesce(st.area_id, cl.area_id) = v_assignment.area_id
                    )
                  )
                )
              )
              or (v_assignment.area_id is null and v_authority.area_id is null)
            )
          )
          or v_level not in (2, 4, 5)
        )
      )
      or (
        not v_has_configured_ladder
        and (
          v_level >= 7
          or public.scope_matches_assignment(v_level, v_assignment, v_authority)
        )
      ) then
        approver_employee_id := v_authority.employee_id;
        select up.id
        into approver_user_profile_id
        from public.user_profiles up
        where up.employee_id = v_authority.employee_id
        limit 1;
        resolved_level := v_level;
        return next;
        return;
      end if;
    end loop;

    if v_required_position_id is not null then
      select ea.employee_id, up.id
      into approver_employee_id, approver_user_profile_id
      from public.employee_assignments ea
      left join public.stores s on s.id = ea.store_id
      left join public.clusters cl on cl.id = coalesce(ea.cluster_id, s.cluster_id)
      left join public.user_profiles up on up.employee_id = ea.employee_id
      left join public.employees e on e.id = ea.employee_id
      left join auth.users au on au.id = up.auth_user_id
      where (
        ea.position_id = v_required_position_id
        or (
          v_level = 2
          and exists (
            select 1 from public.positions pos
            where pos.id = ea.position_id
              and (
                lower(trim(pos.name)) in (
                  'assistant store manager', 'asst. store manager', 'asst store manager',
                  'assistant store mgr', 'asst. store mgr', 'asst store mgr',
                  'store assistant manager', 'store asst manager', 'asm'
                )
                or (
                  (lower(trim(pos.name)) like '%assistant%' or lower(trim(pos.name)) like '%asst%')
                  and (lower(trim(pos.name)) like '%store%' or lower(trim(pos.name)) like '%branch%')
                  and (lower(trim(pos.name)) like '%manager%' or lower(trim(pos.name)) like '%mgr%')
                )
              )
          )
        )
      )
        and ea.employee_id <> p_requester_employee_id
        and not (ea.employee_id = any(p_used_employee_ids))
        and ea.is_primary = true
        and ea.effective_from <= current_date
        and (ea.effective_to is null or ea.effective_to >= current_date)
        and lower(trim(coalesce(e.employment_status, 'active'))) not in ('banned', 'inactive', 'terminated', 'resigned')
        and coalesce(up.is_active, true) = true
        and (au.banned_until is null or au.banned_until <= now())
        and (
          (
            v_level = 2 and (
              (
                ea.store_id is null
                and not exists (
                  select 1 from public.employee_store_assignments esa
                  where esa.employee_id = ea.employee_id
                )
              )
              or (
                v_assignment.store_id is not null
                and (
                  ea.store_id = v_assignment.store_id
                  or exists (
                    select 1 from public.employee_store_assignments esa
                    where esa.employee_id = ea.employee_id
                      and esa.store_id = v_assignment.store_id
                  )
                )
              )
            )
          )
          or (
            v_level = 4 and (
              (
                v_assignment.cluster_id is not null
                and (
                  coalesce(ea.cluster_id, s.cluster_id) = v_assignment.cluster_id
                  or exists (
                    select 1
                    from public.employee_store_assignments esa
                    join public.stores st on st.id = esa.store_id
                    where esa.employee_id = ea.employee_id
                      and st.cluster_id = v_assignment.cluster_id
                  )
                )
              )
              or (v_assignment.cluster_id is null and coalesce(ea.cluster_id, s.cluster_id) is null)
            )
          )
          or (
            v_level = 5 and (
              (
                v_assignment.area_id is not null
                and (
                  coalesce(ea.area_id, s.area_id, cl.area_id) = v_assignment.area_id
                  or exists (
                    select 1
                    from public.employee_store_assignments esa
                    join public.stores st on st.id = esa.store_id
                    left join public.clusters cl2 on cl2.id = st.cluster_id
                    where esa.employee_id = ea.employee_id
                      and coalesce(st.area_id, cl2.area_id) = v_assignment.area_id
                  )
                )
              )
              or (v_assignment.area_id is null and coalesce(ea.area_id, s.area_id, cl.area_id) is null)
            )
          )
          or v_level not in (2, 4, 5)
        )
      order by
        case when v_level = 2 and exists (
          select 1 from public.positions pos_sm
          where pos_sm.id = ea.position_id
            and lower(trim(pos_sm.name)) like '%store manager%'
            and lower(trim(pos_sm.name)) not like '%assistant%'
            and lower(trim(pos_sm.name)) not like '%asst%'
        ) then 0 else 1 end,
        case when ea.department_id = v_assignment.department_id then 0 else 1 end,
        case when ea.company_id = v_assignment.company_id then 0 else 1 end,
        ea.created_at asc
      limit 1;

      if approver_employee_id is not null then
        resolved_level := v_level;
        return next;
        return;
      end if;
    end if;

    if v_level = 2 and approver_employee_id is null and v_assignment.store_id is not null then
      select ea.employee_id, up.id
      into approver_employee_id, approver_user_profile_id
      from public.employee_assignments ea
      join public.positions pos on pos.id = ea.position_id
      left join public.user_profiles up on up.employee_id = ea.employee_id
      left join public.employees e on e.id = ea.employee_id
      left join auth.users au on au.id = up.auth_user_id
      where (
        lower(trim(pos.name)) in (
          'assistant store manager', 'asst. store manager', 'asst store manager',
          'assistant store mgr', 'asst. store mgr', 'asst store mgr',
          'store assistant manager', 'store asst manager', 'asm'
        )
        or (
          (lower(trim(pos.name)) like '%assistant%' or lower(trim(pos.name)) like '%asst%')
          and (lower(trim(pos.name)) like '%store%' or lower(trim(pos.name)) like '%branch%')
          and (lower(trim(pos.name)) like '%manager%' or lower(trim(pos.name)) like '%mgr%')
        )
      )
        and ea.employee_id <> p_requester_employee_id
        and not (ea.employee_id = any(p_used_employee_ids))
        and ea.is_primary = true
        and ea.effective_from <= current_date
        and (ea.effective_to is null or ea.effective_to >= current_date)
        and (
          ea.store_id = v_assignment.store_id
          or exists (
            select 1 from public.employee_store_assignments esa
            where esa.employee_id = ea.employee_id
              and esa.store_id = v_assignment.store_id
          )
        )
        and lower(trim(coalesce(e.employment_status, 'active'))) not in ('banned', 'inactive', 'terminated', 'resigned')
        and coalesce(up.is_active, true) = true
        and (au.banned_until is null or au.banned_until <= now())
      order by
        case when ea.department_id = v_assignment.department_id then 0 else 1 end,
        ea.created_at asc
      limit 1;

      if approver_employee_id is not null then
        resolved_level := v_level;
        return next;
        return;
      end if;
    end if;
  end loop;

  return;
end;
$$;

grant execute on function public.find_request_approver(uuid, uuid, int, uuid, uuid[], uuid) to authenticated, anon, service_role;

notify pgrst, 'reload schema';
