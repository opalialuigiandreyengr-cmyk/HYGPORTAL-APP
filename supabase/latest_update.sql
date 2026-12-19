-- Reusable SQL Update File (Mobile App)
-- Use this file for future SQL updates and run it in the Supabase SQL Editor.
-- Keep statements idempotent (CREATE OR REPLACE, IF NOT EXISTS, DROP ... IF EXISTS).

-- ============================================================================
-- Use Offset Balance: Link Use Offset requests to an Approved Offset Request
-- ============================================================================

-- 1. Add source_offset_request_id & source_offset_transaction_id columns
alter table public.time_request_details
  add column if not exists source_offset_request_id uuid references public.requests(id) on delete set null;

alter table public.time_request_details
  add column if not exists source_offset_transaction_id uuid references public.offset_transactions(id) on delete set null;

alter table public.offset_transactions
  add column if not exists source_offset_request_id uuid references public.requests(id) on delete set null;

alter table public.offset_transactions
  add column if not exists source_offset_transaction_id uuid references public.offset_transactions(id) on delete set null;

create index if not exists idx_time_request_details_source_offset_req
  on public.time_request_details (source_offset_request_id)
  where source_offset_request_id is not null;

create index if not exists idx_time_request_details_source_offset_tx
  on public.time_request_details (source_offset_transaction_id)
  where source_offset_transaction_id is not null;

create index if not exists idx_offset_transactions_source_offset_req
  on public.offset_transactions (source_offset_request_id)
  where source_offset_request_id is not null;

create index if not exists idx_offset_transactions_source_offset_tx
  on public.offset_transactions (source_offset_transaction_id)
  where source_offset_transaction_id is not null;

-- 2. Update public.get_my_offset_history() to expose source_offset_request_id
drop function if exists public.get_my_offset_history();

create or replace function public.get_my_offset_history()
returns table (
  id text,
  transaction_type text,
  category text,
  title text,
  subtitle text,
  hours numeric,
  balance_after numeric,
  created_at timestamptz,
  request_id uuid,
  request_status text,
  reason text,
  date_from date,
  date_to date,
  source_offset_request_id uuid,
  source_offset_transaction_id uuid
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
begin
  if auth.uid() is null then
    return;
  end if;

  select employee_id into v_employee_id
  from public.user_profiles
  where auth_user_id = auth.uid()
  limit 1;

  if v_employee_id is null then
    return;
  end if;

  return query
  select
    ot.id::text,
    ot.transaction_type,
    case
      when ot.transaction_type in ('use', 'deduct', 'deduction') or coalesce(ot.hours, 0) < 0 then 'use'
      when ot.transaction_type in ('earn', 'credit') then 'earn'
      when ot.request_id is not null and ot.transaction_type in ('adjustment', 'refund') then 'refund'
      when ot.request_id is null and (ot.transaction_type in ('earn', 'add', 'credit') or coalesce(ot.hours, 0) > 0) then 'earn'
      else 'adjustment'
    end as category,
    case
      when ot.transaction_type in ('use', 'deduct', 'deduction') or coalesce(ot.hours, 0) < 0 then 'Offset Deducted'
      when ot.transaction_type in ('earn', 'credit') then 'Offset Earned'
      when ot.request_id is not null and ot.transaction_type in ('adjustment', 'refund') then 'Offset Refunded'
      when ot.request_id is null and (ot.transaction_type in ('earn', 'add', 'credit') or coalesce(ot.hours, 0) > 0) then 'Offset Added'
      else 'Balance Adjustment'
    end as title,
    coalesce(
      case
        when trd.transaction_type is not null and trd.transaction_type <> '' then trd.transaction_type
        when ot.transaction_type = 'use' then 'Use Offset Request'
        when ot.transaction_type in ('earn', 'credit') then 'ESARF Offset Credit'
        when ot.request_id is not null and ot.transaction_type in ('adjustment', 'refund') then 'Credited back (Rejected request)'
        when ot.request_id is null and (ot.transaction_type in ('deduct', 'deduction') or coalesce(ot.hours, 0) < 0) then 'Admin deduction'
        when ot.request_id is null and (ot.transaction_type in ('earn', 'add', 'credit') or coalesce(ot.hours, 0) > 0) then 'Admin credit adjustment'
        else 'Offset Adjustment'
      end,
      'Offset Transaction'
    ) as subtitle,
    case
      when ot.transaction_type in ('use', 'deduct', 'deduction') or coalesce(ot.hours, 0) < 0 then -abs(coalesce(ot.hours, 0))
      else abs(coalesce(ot.hours, 0))
    end as hours,
    ot.balance_after,
    ot.created_at,
    ot.request_id,
    r.status as request_status,
    coalesce(trd.reason, r.rejected_reason) as reason,
    trd.date_from,
    trd.date_to,
    coalesce(ot.source_offset_request_id, trd.source_offset_request_id) as source_offset_request_id,
    coalesce(ot.source_offset_transaction_id, trd.source_offset_transaction_id) as source_offset_transaction_id
  from public.offset_transactions ot
  left join public.requests r on r.id = ot.request_id
  left join public.time_request_details trd on trd.request_id = ot.request_id
  where ot.employee_id = v_employee_id
  order by ot.created_at desc, ot.id desc;
end;
$$;

grant execute on function public.get_my_offset_history() to authenticated;
grant execute on function public.get_my_offset_history() to anon;
grant execute on function public.get_my_offset_history() to service_role;

-- 3. Update public.submit_time_request to accept and validate p_source_offset_request_id & p_source_offset_transaction_id
drop function if exists public.submit_time_request(
  text, date, date, time, time, numeric, text, text, text, text, text, uuid, jsonb, boolean, time, time
);
drop function if exists public.submit_time_request(
  text, date, date, time, time, numeric, text, text, text, text, text, uuid, jsonb, boolean, time, time, uuid
);

create or replace function public.submit_time_request(
  p_request_type_code text,
  p_date_from date,
  p_date_to date,
  p_time_from time,
  p_time_to time,
  p_total_hours numeric,
  p_reason text,
  p_time_schedule text default null,
  p_day_off text default null,
  p_payroll_class text default null,
  p_transaction_type text default null,
  p_store_id uuid default null,
  p_custom_approvers jsonb default null,
  p_is_pre_approved boolean default false,
  p_break_from time default null,
  p_break_to time default null,
  p_source_offset_request_id uuid default null,
  p_source_offset_transaction_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.user_profiles;
  v_assignment public.employee_assignments;
  v_request_type public.request_types;
  v_position public.positions;
  v_request_id uuid;
  v_route record;
  v_used_employee_ids uuid[] := '{}';
  v_step_order int := 0;
  v_step_approver_emp_id uuid;
  v_step_approver_user_id uuid;
  v_step_resolved_level int;
  v_balance numeric(10, 2);
  v_new_balance numeric(10, 2);
  v_is_use_offset boolean := false;
  v_is_scheduled_ot boolean := false;
  v_trans_lower text;
  v_effective_hours numeric;
  v_initial_status text;
  v_transaction_type text;
  v_custom_app_elem jsonb;
  v_custom_matched boolean;
  v_source_earned numeric(10, 2) := 0;
  v_source_used numeric(10, 2) := 0;
  v_source_remaining numeric(10, 2) := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.';
  end if;

  select *
  into v_profile
  from public.user_profiles
  where auth_user_id = auth.uid()
  limit 1;

  if v_profile.employee_id is null then
    raise exception 'User profile not found.';
  end if;

  v_trans_lower := lower(coalesce(p_transaction_type, ''));
  v_is_use_offset := v_trans_lower like '%use_offset%' or v_trans_lower like '%offset_leave%' or lower(coalesce(p_request_type_code, '')) = 'use_offset';

  if v_is_use_offset then
    select *
    into v_request_type
    from public.request_types
    where code = 'use_offset'
      and is_active = true
    limit 1;
  end if;

  if v_request_type.id is null then
    select *
    into v_request_type
    from public.request_types
    where code = p_request_type_code
      and is_active = true
    limit 1;
  end if;

  if v_request_type.id is null then
    select *
    into v_request_type
    from public.request_types
    where code = p_request_type_code
    limit 1;
  end if;

  if v_request_type.id is null and v_is_use_offset then
    select *
    into v_request_type
    from public.request_types
    where code in ('time', 'esarf', 'offset')
      and is_active = true
    order by case when code = 'time' then 1 else 2 end
    limit 1;
  end if;

  if v_request_type.id is null then
    raise exception 'Request type % not found.', p_request_type_code;
  end if;

  select *
  into v_assignment
  from public.employee_assignments ea
  where ea.employee_id = v_profile.employee_id
    and ea.is_primary = true
    and ea.effective_from <= current_date
    and (ea.effective_to is null or ea.effective_to >= current_date)
  order by ea.created_at desc
  limit 1;

  if v_assignment.id is null then
    select *
    into v_assignment
    from public.employee_assignments ea
    where ea.employee_id = v_profile.employee_id
    order by ea.created_at desc
    limit 1;
  end if;

  if v_assignment.id is null then
    raise exception 'Active employee assignment not found.';
  end if;

  select *
  into v_position
  from public.positions
  where id = v_assignment.position_id;

  v_is_scheduled_ot := (
    coalesce(p_is_pre_approved, false) = true
    or lower(coalesce(p_transaction_type, '')) like '%scheduled_ot%'
    or coalesce(p_reason, '') like '%[PreApproved]%'
  ) and not v_is_use_offset;

  v_transaction_type := coalesce(nullif(trim(p_transaction_type), ''), case when p_request_type_code = 'offset_earn' then 'Offset' else 'OT' end);
  v_transaction_type := trim(both ', ' from replace(replace(v_transaction_type, 'scheduled_ot,', ''), ', scheduled_ot', ''));
  v_transaction_type := replace(v_transaction_type, 'scheduled_ot', '');
  v_transaction_type := nullif(trim(v_transaction_type), '');
  v_transaction_type := coalesce(v_transaction_type, case when p_request_type_code = 'offset_earn' then 'Offset' else 'OT' end);

  v_initial_status := 'pending';

  insert into public.offset_balances (employee_id, balance_hours, updated_at)
  values (v_profile.employee_id, 0, now())
  on conflict (employee_id) do nothing;

  if v_is_use_offset then
    if coalesce(p_total_hours, 0) <= 0 then
      raise exception 'Total hours must be greater than zero for Use Offset.';
    end if;

    -- Validate selected approved offset request if provided
    if p_source_offset_request_id is not null then
      select coalesce(sum(abs(ot.hours)), 0)
      into v_source_earned
      from public.offset_transactions ot
      join public.requests r on r.id = ot.request_id
      where ot.request_id = p_source_offset_request_id
        and ot.employee_id = v_profile.employee_id
        and ot.transaction_type in ('earn', 'credit')
        and lower(coalesce(r.status, '')) in ('approved', 'validated');

      if coalesce(v_source_earned, 0) <= 0 then
        raise exception 'Selected offset request is not an approved offset credit.';
      end if;

      select coalesce(sum(abs(ot.hours)), 0)
      into v_source_used
      from public.offset_transactions ot
      join public.requests r on r.id = ot.request_id
      where coalesce(ot.source_offset_request_id, (select trd.source_offset_request_id from public.time_request_details trd where trd.request_id = ot.request_id limit 1)) = p_source_offset_request_id
        and ot.employee_id = v_profile.employee_id
        and ot.transaction_type in ('use', 'deduct', 'deduction')
        and lower(coalesce(r.status, '')) not in ('rejected', 'denied', 'cancelled');

      v_source_remaining := round(greatest(0, v_source_earned - coalesce(v_source_used, 0)), 2);

      if v_source_remaining < p_total_hours then
        raise exception 'Insufficient remaining credit on selected offset request (available: % hrs, requested: % hrs).',
          v_source_remaining, p_total_hours;
      end if;
    elsif p_source_offset_transaction_id is not null then
      select coalesce(sum(abs(ot.hours)), 0)
      into v_source_earned
      from public.offset_transactions ot
      where ot.id = p_source_offset_transaction_id
        and ot.employee_id = v_profile.employee_id
        and ot.request_id is null
        and (ot.transaction_type in ('earn', 'add', 'credit') or coalesce(ot.hours, 0) > 0);

      if coalesce(v_source_earned, 0) <= 0 then
        raise exception 'Selected admin offset credit was not found.';
      end if;

      select coalesce(sum(abs(ot.hours)), 0)
      into v_source_used
      from public.offset_transactions ot
      join public.requests r on r.id = ot.request_id
      where coalesce(ot.source_offset_transaction_id, (select trd.source_offset_transaction_id from public.time_request_details trd where trd.request_id = ot.request_id limit 1)) = p_source_offset_transaction_id
        and ot.employee_id = v_profile.employee_id
        and ot.transaction_type in ('use', 'deduct', 'deduction')
        and lower(coalesce(r.status, '')) not in ('rejected', 'denied', 'cancelled');

      v_source_remaining := round(greatest(0, v_source_earned - coalesce(v_source_used, 0)), 2);

      if v_source_remaining < p_total_hours then
        raise exception 'Insufficient remaining credit on selected offset credit (available: % hrs, requested: % hrs).',
          v_source_remaining, p_total_hours;
      end if;
    end if;

    select coalesce(balance_hours, 0)
    into v_balance
    from public.offset_balances
    where employee_id = v_profile.employee_id
    for update;

    if coalesce(v_balance, 0) < p_total_hours then
      raise exception 'Insufficient offset balance (available: % hrs, requested: % hrs).',
        coalesce(v_balance, 0), p_total_hours;
    end if;

    v_new_balance := round(coalesce(v_balance, 0) - p_total_hours, 2);

    update public.offset_balances
    set balance_hours = v_new_balance,
        updated_at = now()
    where employee_id = v_profile.employee_id;
  end if;

  v_effective_hours := coalesce(p_total_hours, 0);

  insert into public.requests (
    request_type_id,
    submitted_by_employee_id,
    submitted_by_user_id,
    company_id,
    department_id,
    area_id,
    cluster_id,
    store_id,
    requester_position_id,
    requester_level,
    status
  )
  values (
    v_request_type.id,
    v_profile.employee_id,
    v_profile.id,
    v_assignment.company_id,
    v_assignment.department_id,
    v_assignment.area_id,
    v_assignment.cluster_id,
    coalesce(p_store_id, v_assignment.store_id),
    v_assignment.position_id,
    coalesce(v_position.authority_level, 1),
    v_initial_status
  )
  returning id into v_request_id;

  insert into public.time_request_details (
    request_id,
    date_from,
    date_to,
    time_from,
    time_to,
    total_hours,
    reason,
    time_schedule,
    day_off,
    payroll_class,
    transaction_type,
    break_from,
    break_to,
    source_offset_request_id,
    source_offset_transaction_id
  )
  values (
    v_request_id,
    p_date_from,
    p_date_to,
    p_time_from,
    p_time_to,
    v_effective_hours,
    case
      when v_is_scheduled_ot and coalesce(p_reason, '') not like '%[PreApproved]%'
      then trim(coalesce(p_reason, '')) || ' [PreApproved]'
      else p_reason
    end,
    p_time_schedule,
    p_day_off,
    p_payroll_class,
    v_transaction_type,
    p_break_from,
    p_break_to,
    case when v_is_use_offset then p_source_offset_request_id else null end,
    case when v_is_use_offset then p_source_offset_transaction_id else null end
  );

  if v_is_use_offset then
    insert into public.offset_transactions (
      employee_id,
      request_id,
      transaction_type,
      hours,
      balance_after,
      created_at,
      source_offset_request_id,
      source_offset_transaction_id
    )
    values (
      v_profile.employee_id,
      v_request_id,
      'use',
      p_total_hours,
      v_new_balance,
      now(),
      p_source_offset_request_id,
      p_source_offset_transaction_id
    );
  end if;

  for v_route in
    select distinct on (step_order) *
    from public.approval_level_routes
    where requester_level = v_position.authority_level
      and (department_id = v_assignment.department_id or department_id is null)
    order by
      step_order asc,
      case when department_id = v_assignment.department_id then 0 else 1 end
    limit case when v_is_scheduled_ot then 1 else coalesce(v_request_type.approval_count, 2) end
  loop
    v_step_order := v_step_order + 1;
    v_custom_matched := false;
    v_step_approver_emp_id := null;
    v_step_approver_user_id := null;
    v_step_resolved_level := null;

    if p_custom_approvers is not null and jsonb_typeof(p_custom_approvers) = 'array' then
      for v_custom_app_elem in select * from jsonb_array_elements(p_custom_approvers) loop
        if (v_custom_app_elem->>'step_order')::int = v_step_order
           and nullif(trim(v_custom_app_elem->>'approver_employee_id'), '') is not null then
          v_step_approver_emp_id := (v_custom_app_elem->>'approver_employee_id')::uuid;
          select up.id into v_step_approver_user_id
          from public.user_profiles up
          where up.employee_id = v_step_approver_emp_id
          limit 1;
          v_step_resolved_level := coalesce((v_custom_app_elem->>'approver_level')::int, v_route.approver_level);
          v_custom_matched := true;
          exit;
        end if;
      end loop;
    end if;

    if v_custom_matched and v_step_approver_emp_id is not null then
      insert into public.request_approval_steps (
        request_id,
        step_order,
        required_function_id,
        required_level,
        assigned_approver_employee_id,
        assigned_approver_user_id,
        status,
        is_reassigned
      )
      values (
        v_request_id,
        v_step_order,
        v_assignment.function_id,
        coalesce(v_step_resolved_level, v_route.approver_level),
        v_step_approver_emp_id,
        v_step_approver_user_id,
        case when v_step_order = 1 then 'pending' else 'waiting' end,
        true
      );
      v_used_employee_ids := array_append(v_used_employee_ids, v_step_approver_emp_id);
    else
      select
        (to_jsonb(fa)->>'approver_employee_id')::uuid,
        coalesce(
          (to_jsonb(fa)->>'approver_user_profile_id')::uuid,
          (to_jsonb(fa)->>'approver_user_id')::uuid,
          (select id from public.user_profiles where employee_id = (to_jsonb(fa)->>'approver_employee_id')::uuid limit 1)
        ),
        coalesce((to_jsonb(fa)->>'resolved_level')::integer, v_route.approver_level)
      into
        v_step_approver_emp_id,
        v_step_approver_user_id,
        v_step_resolved_level
      from public.find_request_approver(
        v_assignment.id,
        v_assignment.function_id,
        v_route.approver_level,
        v_profile.employee_id,
        v_used_employee_ids
      ) fa
      limit 1;

      if v_step_approver_emp_id is not null then
        insert into public.request_approval_steps (
          request_id,
          step_order,
          required_function_id,
          required_level,
          assigned_approver_employee_id,
          assigned_approver_user_id,
          status,
          is_reassigned
        )
        values (
          v_request_id,
          v_step_order,
          v_assignment.function_id,
          coalesce(v_step_resolved_level, v_route.approver_level),
          v_step_approver_emp_id,
          v_step_approver_user_id,
          case when v_step_order = 1 then 'pending' else 'waiting' end,
          false
        );

        v_used_employee_ids := array_append(v_used_employee_ids, v_step_approver_emp_id);
      end if;
    end if;
  end loop;

  if v_step_order = 0 then
    insert into public.request_approval_steps (
      request_id,
      step_order,
      required_function_id,
      required_level,
      assigned_approver_employee_id,
      status
    )
    values (
      v_request_id,
      1,
      v_assignment.function_id,
      2,
      null,
      'admin_fallback'
    );
  end if;

  return v_request_id;
end;
$$;

grant execute on function public.submit_time_request(
  text, date, date, time, time, numeric, text, text, text, text, text, uuid, jsonb, boolean, time, time, uuid, uuid
) to authenticated, anon, service_role;
