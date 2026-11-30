-- 2026-11-30 · Company code, step 1 of 2: ADDS, closes nothing.
-- Run once in Supabase → SQL Editor → New query → Run. Safe to run again.
--
-- A company is reached with its secret code (e.g. K7QM-4XPR), typed once on a
-- device («Collega Azienda»), not with its name in the link (?company=akra),
-- which anyone can guess or read. Step 1 gives every company a code and the
-- functions that work with it; the old way still works meanwhile, and a device
-- already connected by its link swaps it for the code by itself
-- (company_code_for_slug). Step 2 (2026-11-30-company-code-2.sql, a few days
-- later) closes the old way.

-- 1. The codes. Private: the company's admin and the super-admin read their
--    own (admin page); nobody writes them from the browser — only the
--    functions below.
create table if not exists public.company_codes (
  company_id uuid primary key references public.companies (id) on delete cascade,
  code text not null unique,
  created_at timestamptz not null default now()
);
alter table public.company_codes enable row level security;
drop policy if exists company_codes_admin_read on public.company_codes;
create policy company_codes_admin_read on public.company_codes
  for select to authenticated
  using (company_id = public.my_company_id() or public.is_super_admin(auth.uid()));

-- 2. A new code: 8 characters without the look-alikes 0/O, 1/I/L
--    (31^8 ≈ 850 billion), from the random bytes of a UUID v4 (not the bytes
--    holding its version / variant bits).
create or replace function public.new_company_code()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  pick constant int[] := array[0, 1, 2, 3, 4, 5, 10, 11];
  raw bytea;
  out text;
  i int;
begin
  loop
    raw := uuid_send(gen_random_uuid());
    out := '';
    foreach i in array pick loop
      out := out || substr(alphabet, 1 + get_byte(raw, i) % 31, 1);
    end loop;
    exit when not exists (select 1 from public.company_codes where code = out);
  end loop;
  return out;
end
$$;

-- 3. Every company has one: the existing ones now, a new one when it's made
--    (admin «Aziende», self-registration).
create or replace function public.companies_add_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.company_codes (company_id, code)
  values (new.id, public.new_company_code())
  on conflict (company_id) do nothing;
  return new;
end
$$;
drop trigger if exists companies_add_code on public.companies;
create trigger companies_add_code
  after insert on public.companies
  for each row execute function public.companies_add_code();

insert into public.company_codes (company_id, code)
select c.id, public.new_company_code()
from public.companies c
where not exists (select 1 from public.company_codes k where k.company_id = c.id);

-- 4. The company a code opens (active ones only); null for a wrong code.
--    Internal: not callable from the browser.
create or replace function public.company_of_code(p_code text)
returns public.companies
language sql
stable
security definer
set search_path = public
as $$
  select c.*
  from public.company_codes k
  join public.companies c on c.id = k.company_id
  where k.code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'))
    and coalesce(c.status, 'active') = 'active'
$$;

-- 5. What the calculator loads with a code: the company, its settings, its
--    products. Null for a wrong code.
create or replace function public.company_by_code(p_code text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when c.id is null then null else jsonb_build_object(
    'company', jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name),
    'settings', (select s.settings from public.company_settings s where s.company_id = c.id),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'category', p.category,
        'speed_m_per_min', p.speed_m_per_min, 'cavity', p.cavity))
      from public.products p where p.company_id = c.id), '[]'::jsonb)
  ) end
  from public.company_of_code(p_code) c
$$;

-- 6. The company's Produzione list, with the code (as get_company_calcs /
--    get_company_calcs_delta with the company's name).
create or replace function public.get_company_calcs_by_code(p_code text)
returns table (id text, payload jsonb, version integer, updated_at timestamptz, is_editable boolean)
language sql
stable
security definer
set search_path = public
as $$
  select * from public.get_company_calcs((select c.slug from public.company_of_code(p_code) c))
$$;

create or replace function public.get_company_calcs_delta_by_code(
  p_code text, p_known jsonb default '{}'::jsonb
)
returns table (id text, payload jsonb, version integer, updated_at timestamptz, is_editable boolean)
language sql
stable
security definer
set search_path = public
as $$
  select * from public.get_company_calcs_delta(
    (select c.slug from public.company_of_code(p_code) c), p_known)
$$;

-- 7. A change to a calc published as «editable by anyone»: only by a device
--    of that company (its code).
create or replace function public.update_company_calc_by_code(
  p_code text, p_id text, p_payload jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slug text := (select c.slug from public.company_of_code(p_code) c);
  v integer;
begin
  if v_slug is null then return null; end if;
  update public.shared_calcs
    set payload = p_payload, version = version + 1, updated_at = now()
    where id = p_id and is_public and is_editable and company_slug = v_slug
    returning version into v;
  return v;
end
$$;

-- 8. Publish to the company's Produzione (its author, with the calc's edit
--    token) — with the code; taking it off needs only the token.
create or replace function public.set_company_publish_by_code(
  p_id text, p_token uuid, p_code text, p_public boolean, p_editable boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_slug text := (select c.slug from public.company_of_code(p_code) c);
  ok boolean;
begin
  if p_public and v_slug is null then return false; end if;
  update public.shared_calcs
    set is_public    = p_public,
        is_editable  = p_editable,
        company_slug = case when p_public then v_slug else company_slug end,
        updated_at   = now()
    where id = p_id and edit_token = p_token
    returning true into ok;
  return coalesce(ok, false);
end
$$;

-- 9. «Nuovo Codice» (admin page): a new code for the admin's own company (any
--    company for the super-admin). Every device connected with the old one
--    has to be connected again.
create or replace function public.regenerate_company_code(p_company uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v text;
begin
  if p_company is null
     or not (p_company = public.my_company_id()
             or coalesce(public.is_super_admin(auth.uid()), false)) then
    raise exception 'Not allowed';
  end if;
  v := public.new_company_code();
  insert into public.company_codes (company_id, code) values (p_company, v)
  on conflict (company_id) do update set code = excluded.code, created_at = now();
  return v;
end
$$;

-- 10. The company's name for its install on Android / desktop (Vercel
--     /api/manifest?company=…): only the name, nothing else.
create or replace function public.company_public_name(p_slug text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select name from public.companies
  where slug = p_slug and coalesce(status, 'active') = 'active'
$$;

-- 11. TRANSITION ONLY (dropped by step 2): a device connected by the company's
--     link swaps it for the code, so nobody has to type it now.
create or replace function public.company_code_for_slug(p_slug text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select k.code
  from public.companies c
  join public.company_codes k on k.company_id = c.id
  where c.slug = p_slug and coalesce(c.status, 'active') = 'active'
$$;

-- 12. Who may call what. Supabase lets the browser call every new function by
--     default: the internal ones are taken back.
revoke execute on function public.new_company_code() from public, anon, authenticated;
revoke execute on function public.companies_add_code() from public, anon, authenticated;
revoke execute on function public.company_of_code(text) from public, anon, authenticated;
revoke execute on function public.regenerate_company_code(uuid) from public, anon;
grant execute on function public.regenerate_company_code(uuid) to authenticated;
grant execute on function public.company_by_code(text) to anon, authenticated;
grant execute on function public.get_company_calcs_by_code(text) to anon, authenticated;
grant execute on function public.get_company_calcs_delta_by_code(text, jsonb) to anon, authenticated;
grant execute on function public.update_company_calc_by_code(text, text, jsonb) to anon, authenticated;
grant execute on function public.set_company_publish_by_code(text, uuid, text, boolean, boolean) to anon, authenticated;
grant execute on function public.company_public_name(text) to anon, authenticated;
grant execute on function public.company_code_for_slug(text) to anon, authenticated;

notify pgrst, 'reload schema';

-- 13. Check (read-only): one code per company. Copy the result to Claude
--     WITHOUT the codes column if you share it — the codes are secret.
select c.name, c.status, (k.code is not null) as has_code
from public.companies c
left join public.company_codes k on k.company_id = c.id
order by c.name;
