-- Stock count screen, a daily keep-awake call, and low-stock alerts starting at 1 piece.
-- Run after 20261007000000_staff_access.sql.

begin;

-- Low-stock alerts: a product counts as running low at 1 piece unless set otherwise.
alter table public.shop_products alter column reorder_level set default 1;
update public.shop_products set reorder_level = 1 where reorder_level <> 1;

-- The website calls this once a day so the free database never pauses for inactivity.
-- It reads nothing from the shop.
create or replace function public.shop_ping()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select 1;
$$;

-- Stock count: set many products to the counted quantity in one go.
-- p_rows: [{ "product_id": "...", "qty": 3 }]. Each change is saved in the stock history as a count.
create or replace function public.shop_count_stock(p_rows jsonb, p_note text default '')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  n integer := 0;
begin
  if not public.shop_is_member() then
    raise exception 'You are not part of this shop';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Expected a list of products';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    perform public.shop_adjust_stock((r ->> 'product_id')::uuid, 'count', (r ->> 'qty')::integer,
      coalesce(nullif(trim(p_note), ''), 'Stock count'));
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Same as before, except new products get an alert level of 1 instead of 3.
create or replace function public.shop_save_product(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_qty integer := greatest(0, coalesce(nullif(p ->> 'qty', '')::integer, 0));
begin
  if not public.shop_is_member() then
    raise exception 'You are not part of this shop';
  end if;
  if coalesce(trim(p ->> 'name'), '') = '' then
    raise exception 'Product name is needed';
  end if;

  if v_id is null then
    insert into public.shop_products (name, category_id, brand, code, price, qty, reorder_level, warranty_months, fits)
    values (
      trim(p ->> 'name'),
      nullif(p ->> 'category_id', '')::bigint,
      coalesce(trim(p ->> 'brand'), ''),
      coalesce(trim(p ->> 'code'), ''),
      coalesce(nullif(p ->> 'price', '')::numeric, 0),
      v_qty,
      coalesce(nullif(p ->> 'reorder_level', '')::integer, 1),
      coalesce(nullif(p ->> 'warranty_months', '')::integer, 0),
      coalesce(trim(p ->> 'fits'), '')
    )
    returning id into v_id;
    insert into public.shop_stock_moves (product_id, kind, change, qty_after, note)
    values (v_id, 'opening', v_qty, v_qty, coalesce(p ->> 'note', ''));
  else
    update public.shop_products set
      name = trim(p ->> 'name'),
      category_id = nullif(p ->> 'category_id', '')::bigint,
      brand = coalesce(trim(p ->> 'brand'), ''),
      code = coalesce(trim(p ->> 'code'), ''),
      price = coalesce(nullif(p ->> 'price', '')::numeric, 0),
      reorder_level = coalesce(nullif(p ->> 'reorder_level', '')::integer, 1),
      warranty_months = coalesce(nullif(p ->> 'warranty_months', '')::integer, 0),
      fits = coalesce(trim(p ->> 'fits'), '')
    where id = v_id and active;
    if not found then
      raise exception 'Product not found';
    end if;
  end if;

  if public.shop_can('costs') and nullif(p ->> 'cost', '') is not null then
    perform public.shop_set_cost(v_id, (p ->> 'cost')::numeric);
  end if;

  return v_id;
end;
$$;

revoke execute on function public.shop_ping() from public;
revoke execute on function public.shop_count_stock(jsonb, text) from public, anon;
grant execute on function public.shop_ping() to anon, authenticated;
grant execute on function public.shop_count_stock(jsonb, text) to authenticated;

commit;
