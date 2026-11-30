-- 2026-11-30 · Company code, step 2 of 2: CLOSES the old way.
-- Run in Supabase → SQL Editor once step 1 has been live for a few days (the
-- devices in use have swapped their link for the code by then). Safe to run
-- again.
--
-- After this the company's name in a link (?company=akra) opens nothing: a
-- device needs the code («Collega Azienda»). Devices that didn't open the app
-- in the meantime ask for it once.

-- 1. No more swapping a link for the code.
drop function if exists public.company_code_for_slug(text);

-- 2. The company's list / changes / publishing by its name: from the browser,
--    only with the code now (the *_by_code functions call these as their
--    owner, so they keep working).
revoke execute on function public.get_company_calcs(text) from public, anon, authenticated;
revoke execute on function public.get_company_calcs_delta(text, jsonb) from public, anon, authenticated;
revoke execute on function public.update_company_calc(text, jsonb) from public, anon, authenticated;
revoke execute on function public.set_company_publish(text, uuid, text, boolean, boolean) from public, anon, authenticated;

-- 3. The companies, their products and settings: no longer readable by anyone
--    with the public key — only by their own admin and the super-admin (the
--    admin page). The calculator gets them through company_by_code.
--    RESTRICTIVE = on top of the existing read rules, whatever they're called.
drop policy if exists companies_own_only on public.companies;
create policy companies_own_only on public.companies
  as restrictive for select to anon, authenticated
  using (id = public.my_company_id() or public.is_super_admin(auth.uid()));

drop policy if exists products_own_only on public.products;
create policy products_own_only on public.products
  as restrictive for select to anon, authenticated
  using (company_id = public.my_company_id() or public.is_super_admin(auth.uid()));

drop policy if exists company_settings_own_only on public.company_settings;
create policy company_settings_own_only on public.company_settings
  as restrictive for select to anon, authenticated
  using (company_id = public.my_company_id() or public.is_super_admin(auth.uid()));

notify pgrst, 'reload schema';

-- 4. Check (read-only): with the public key nothing is listed any more.
--    Expected: a count of 0 for each.
set role anon;
select 'companies' as t, count(*) from public.companies
union all select 'products', count(*) from public.products
union all select 'company_settings', count(*) from public.company_settings;
reset role;
