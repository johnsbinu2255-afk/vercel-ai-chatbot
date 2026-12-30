-- Staff attendance, salaries and salary advances.
-- Run after 20261216000000_whatsapp_crm.sql.
--
-- The people on the payroll are kept apart from app logins (shop_members):
-- fitters and helpers don't need an account. Both sections are owner only
-- until the owner switches them on for staff in Settings:
--
--   attendance : see the staff list and mark attendance
--   advances   : see the staff list, record and see salary advances
--
-- Salaries and month-end balances stay owner only.
--
-- Advances and salary payments are saved as Salary expenses linked to the
-- person, so they come out of the daily cash closing and show in Expenses and
-- Reports without being typed twice.

begin;

-- Today's date in India, where the shop is.
create function public.shop_today()
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.shop_employees (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) > 0),
  phone text not null default '',
  -- Salary is counted from this day. A start in the middle of a month pays that month pro rata.
  start_on date not null default date_trunc('month', public.shop_today())::date,
  -- Set when the person leaves. Salary stops after this day; their records stay.
  left_on date check (left_on is null or left_on >= start_on),
  created_at timestamptz not null default now()
);

-- Monthly salary, with history: a new row applies from its month onwards,
-- so a raise never changes the months before it.
create table public.shop_salaries (
  employee_id uuid not null references public.shop_employees (id) on delete cascade,
  from_month date not null check (extract(day from from_month) = 1),
  amount numeric(12, 2) not null check (amount >= 0),
  primary key (employee_id, from_month)
);

-- One mark per person per day. No row means not marked yet.
-- Sundays and shop holidays need no mark; a mark on them means the person worked.
create table public.shop_attendance (
  employee_id uuid not null references public.shop_employees (id) on delete cascade,
  day date not null,
  status text not null check (status in ('present', 'half', 'absent')),
  marked_by text not null default public.shop_email(),
  marked_at timestamptz not null default now(),
  primary key (employee_id, day)
);

create index shop_attendance_day on public.shop_attendance (day);

-- Festival days the shop is closed, on top of every Sunday.
create table public.shop_holidays (
  day date primary key,
  name text not null default 'Holiday' check (char_length(trim(name)) > 0)
);

-- Advances and salary payments are Salary expenses linked to the person.
alter table public.shop_expenses
  add column employee_id uuid references public.shop_employees (id) on delete restrict,
  add column salary_kind text check (salary_kind in ('advance', 'salary')),
  -- For salary payments: the month they settle (its first day).
  add column salary_month date check (salary_month is null or extract(day from salary_month) = 1),
  add constraint shop_expenses_salary_link check (
    (employee_id is null and salary_kind is null and salary_month is null)
    or (employee_id is not null and salary_kind = 'advance' and salary_month is null)
    or (employee_id is not null and salary_kind = 'salary' and salary_month is not null)
  );

create index shop_expenses_employee on public.shop_expenses (employee_id, created_at)
  where employee_id is not null;

-- Month-end balance: cut a day's pay (salary ÷ 30) for each absent day, half for a half day.
alter table public.shop_settings add column salary_cut_absent boolean not null default true;

-- Two more sections the owner can switch on for staff.
alter table public.shop_settings drop constraint shop_settings_staff_access_check;
alter table public.shop_settings add constraint shop_settings_staff_access_check check (
  staff_access <@ array['summary', 'reports', 'suppliers', 'expenses', 'costs', 'cancel', 'attendance', 'advances']
);

-- Two more kinds of entries in the owner's activity diary.
alter table public.shop_activity drop constraint shop_activity_kind_check;
alter table public.shop_activity add constraint shop_activity_kind_check check (
  kind in ('bill', 'stock', 'product', 'customer', 'udhaar', 'job', 'quote', 'chat', 'team', 'attendance', 'salary')
);

-- ---------------------------------------------------------------------------
-- Who can see and change what
-- ---------------------------------------------------------------------------

alter table public.shop_employees enable row level security;
alter table public.shop_salaries enable row level security;
alter table public.shop_attendance enable row level security;
alter table public.shop_holidays enable row level security;

-- Changes to people and attendance go through the functions below.
create policy "Read the staff list when allowed" on public.shop_employees
  for select to authenticated
  using ((select public.shop_can('attendance')) or (select public.shop_can('advances')));

create policy "Owner reads salaries" on public.shop_salaries
  for select to authenticated using ((select public.shop_is_owner()));

create policy "Read attendance when allowed" on public.shop_attendance
  for select to authenticated using ((select public.shop_can('attendance')));

create policy "Read holidays when allowed" on public.shop_holidays
  for select to authenticated
  using ((select public.shop_can('attendance')) or (select public.shop_can('advances')));
create policy "Owner adds holidays" on public.shop_holidays
  for insert to authenticated with check ((select public.shop_is_owner()));
create policy "Owner edits holidays" on public.shop_holidays
  for update to authenticated using ((select public.shop_is_owner())) with check ((select public.shop_is_owner()));
create policy "Owner removes holidays" on public.shop_holidays
  for delete to authenticated using ((select public.shop_is_owner()));

-- Staff with the Salary advance switch on read and add advances (never salary
-- payments, never edits or deletes). The owner's "manage" policy covers the rest.
create policy "Staff read salary advances when allowed" on public.shop_expenses
  for select to authenticated
  using (salary_kind = 'advance' and (select public.shop_can('advances')));
create policy "Staff add salary advances when allowed" on public.shop_expenses
  for insert to authenticated
  with check (
    salary_kind = 'advance'
    and employee_id is not null
    and (select public.shop_can('advances'))
    and created_by = (select public.shop_email())
  );

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- Add or edit a person. p: { id?, name, phone, start_on, left_on, salary, salary_from }.
-- salary (optional) applies from the month of salary_from (default: this month);
-- for a new person it applies from their start.
create function public.shop_save_employee(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_phone text := trim(coalesce(p ->> 'phone', ''));
  v_start date := coalesce(nullif(p ->> 'start_on', '')::date, date_trunc('month', public.shop_today())::date);
  v_left date := nullif(p ->> 'left_on', '')::date;
  v_salary numeric := nullif(p ->> 'salary', '')::numeric;
  v_from date := nullif(p ->> 'salary_from', '')::date;
begin
  if not public.shop_is_owner() then
    raise exception 'Only the owner can change the staff list';
  end if;
  if v_name = '' then
    raise exception 'Type a name';
  end if;
  if v_left is not null and v_left < v_start then
    raise exception 'The leaving date is before the start date';
  end if;
  if v_salary is not null and v_salary < 0 then
    raise exception 'Salary cannot be negative';
  end if;

  if v_id is null then
    insert into public.shop_employees (name, phone, start_on, left_on)
    values (v_name, v_phone, v_start, v_left)
    returning id into v_id;
    v_from := date_trunc('month', v_start)::date;
  else
    update public.shop_employees
    set name = v_name, phone = v_phone, start_on = v_start, left_on = v_left
    where id = v_id;
    if not found then
      raise exception 'Staff member not found';
    end if;
    v_from := date_trunc('month', coalesce(v_from, public.shop_today()))::date;
  end if;

  if v_salary is not null then
    insert into public.shop_salaries (employee_id, from_month, amount)
    values (v_id, v_from, v_salary)
    on conflict (employee_id, from_month) do update set amount = excluded.amount
    where shop_salaries.amount is distinct from excluded.amount;
  end if;

  return v_id;
end;
$$;

-- Mark attendance for one day. p_marks: [{ "employee_id": "...", "status": "present" | "half" | "absent" | null }].
-- A null status clears the mark.
create function public.shop_mark_attendance(p_day date, p_marks jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m jsonb;
  v_emp uuid;
  v_status text;
  v_person public.shop_employees;
begin
  if not public.shop_can('attendance') then
    raise exception 'Only the owner can mark attendance';
  end if;
  if p_day is null or p_day > public.shop_today() then
    raise exception 'You can''t mark attendance for a day that hasn''t come yet';
  end if;
  if jsonb_typeof(p_marks) is distinct from 'array' then
    raise exception 'Nothing to mark';
  end if;

  for m in select * from jsonb_array_elements(p_marks) loop
    v_emp := (m ->> 'employee_id')::uuid;
    v_status := nullif(m ->> 'status', '');
    select * into v_person from public.shop_employees where id = v_emp;
    if not found then
      raise exception 'Staff member not found';
    end if;

    if v_status is null then
      delete from public.shop_attendance where employee_id = v_emp and day = p_day;
    elsif v_status in ('present', 'half', 'absent') then
      if v_person.left_on is not null and p_day > v_person.left_on then
        raise exception '% had already left on that day', v_person.name;
      end if;
      insert into public.shop_attendance (employee_id, day, status, marked_by, marked_at)
      values (v_emp, p_day, v_status, public.shop_email(), now())
      on conflict (employee_id, day) do update
        set status = excluded.status, marked_by = excluded.marked_by, marked_at = now()
        where shop_attendance.status is distinct from excluded.status;
    else
      raise exception 'Unknown attendance mark';
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Activity diary
-- ---------------------------------------------------------------------------

create function public.shop_attendance_label(p_status text)
returns text
language sql
immutable
as $$
  select case p_status when 'present' then 'present' when 'half' then 'half day' else 'absent' end
$$;

create function public.shop_log_attendance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if tg_op = 'DELETE' then
    v_name := coalesce((select name from public.shop_employees where id = old.employee_id), 'Staff');
  else
    v_name := coalesce((select name from public.shop_employees where id = new.employee_id), 'Staff');
  end if;

  if tg_op = 'INSERT' then
    perform public.shop_log(new.marked_by, 'attendance',
      v_name || ' ' || public.shop_attendance_label(new.status) || ' on ' || to_char(new.day, 'DD Mon YYYY'),
      new.employee_id::text);
  elsif tg_op = 'UPDATE' then
    perform public.shop_log(new.marked_by, 'attendance',
      v_name || ' ' || public.shop_attendance_label(new.status) || ' on ' || to_char(new.day, 'DD Mon YYYY') ||
        ' (was ' || public.shop_attendance_label(old.status) || ')',
      new.employee_id::text);
  else
    perform public.shop_log(public.shop_email(), 'attendance',
      'Cleared attendance of ' || v_name || ' on ' || to_char(old.day, 'DD Mon YYYY'),
      old.employee_id::text);
  end if;
  return null;
end;
$$;

create trigger shop_attendance_log after insert or update or delete on public.shop_attendance
  for each row execute function public.shop_log_attendance();

create function public.shop_log_holiday()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.shop_log(public.shop_email(), 'attendance',
      'Removed holiday on ' || to_char(old.day, 'DD Mon YYYY'));
  else
    perform public.shop_log(public.shop_email(), 'attendance',
      'Holiday on ' || to_char(new.day, 'DD Mon YYYY') || ': ' || new.name);
  end if;
  return null;
end;
$$;

create trigger shop_holidays_log after insert or update or delete on public.shop_holidays
  for each row execute function public.shop_log_holiday();

create function public.shop_log_employee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform public.shop_log(public.shop_email(), 'attendance', 'Added ' || new.name || ' to the staff list', new.id::text);
  elsif (new.name, new.phone, new.start_on, new.left_on) is distinct from (old.name, old.phone, old.start_on, old.left_on) then
    perform public.shop_log(public.shop_email(), 'attendance',
      case
        when new.left_on is not null and old.left_on is null
          then new.name || ' left on ' || to_char(new.left_on, 'DD Mon YYYY')
        when new.left_on is null and old.left_on is not null
          then new.name || ' is working again'
        else 'Edited staff ' || new.name
      end,
      new.id::text);
  end if;
  return null;
end;
$$;

create trigger shop_employees_log after insert or update on public.shop_employees
  for each row execute function public.shop_log_employee();

create function public.shop_log_salary_rate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.shop_log(public.shop_email(), 'salary',
    coalesce((select name from public.shop_employees where id = new.employee_id), 'Staff') ||
      '''s salary ' || public.shop_rs(new.amount) || ' a month from ' || to_char(new.from_month, 'Mon YYYY'),
    new.employee_id::text);
  return null;
end;
$$;

create trigger shop_salaries_log after insert or update on public.shop_salaries
  for each row execute function public.shop_log_salary_rate();

create function public.shop_log_salary_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emp uuid;
  v_name text;
begin
  if tg_op = 'DELETE' then
    v_emp := old.employee_id;
  else
    v_emp := new.employee_id;
  end if;
  if v_emp is null then
    return null;
  end if;
  v_name := coalesce((select name from public.shop_employees where id = v_emp), 'staff');

  if tg_op = 'INSERT' then
    perform public.shop_log(new.created_by, 'salary',
      case new.salary_kind
        when 'advance' then 'Advance ' || public.shop_rs(new.amount) || ' (' || upper(new.mode) || ') to ' || v_name
        else 'Paid salary ' || public.shop_rs(new.amount) || ' (' || upper(new.mode) || ') to ' || v_name ||
          ' for ' || to_char(new.salary_month, 'Mon YYYY')
      end || case when new.note <> '' then ' · ' || new.note else '' end,
      new.employee_id::text);
  else
    perform public.shop_log(public.shop_email(), 'salary',
      'Deleted ' || case old.salary_kind when 'advance' then 'advance' else 'salary payment' end ||
        ' of ' || public.shop_rs(old.amount) || ' to ' || v_name,
      old.employee_id::text);
  end if;
  return null;
end;
$$;

create trigger shop_expenses_salary_log after insert or delete on public.shop_expenses
  for each row execute function public.shop_log_salary_payment();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

grant select on public.shop_employees, public.shop_salaries, public.shop_attendance to authenticated;
grant select, insert, update, delete on public.shop_holidays to authenticated;

revoke execute on function
  public.shop_today(),
  public.shop_save_employee(jsonb),
  public.shop_mark_attendance(date, jsonb)
from public, anon;

grant execute on function
  public.shop_today(),
  public.shop_save_employee(jsonb),
  public.shop_mark_attendance(date, jsonb)
to authenticated;

commit;
