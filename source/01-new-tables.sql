-- 岭南甜记 门店物料管理：只新增 lt_ 开头的表和函数。
-- 不修改、不删除 recipe_categories_v2 / recipes_v2 / recipe_items_v2 里的任何数据和结构。
begin;

create table if not exists public.lt_staff (
  user_id uuid primary key,
  email text not null,
  role text not null default 'pending' check (role in ('owner','manager','pending')),
  created_at timestamptz not null default now()
);

create table if not exists public.lt_recipe_settings (
  recipe_id text primary key,
  shelf_days numeric not null check (shelf_days > 0 and shelf_days <= 365),
  updated_at timestamptz not null default now()
);

create table if not exists public.lt_materials (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  aliases text[] not null default '{}',
  unit text not null default 'g',
  track boolean not null default true,          -- false：像水这样不用管库存的
  qty numeric not null default 0,               -- 账面库存，可以为负，提醒去盘点
  counted boolean not null default false,       -- 入过库或盘过点才算有账
  low_level numeric not null default 0 check (low_level >= 0),
  target_level numeric not null default 0 check (target_level >= 0),
  pack_name text not null default '',
  pack_size numeric not null default 0 check (pack_size >= 0),
  archived boolean not null default false,
  last_count_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists lt_materials_name_uq on public.lt_materials (name) where not archived;

create table if not exists public.lt_batches (
  id uuid primary key,
  recipe_id text not null,
  recipe_name text not null,
  input_text text not null default '',
  ratio numeric not null,
  portions_planned numeric not null default 0,
  portions_made numeric not null check (portions_made > 0),
  portions_left numeric not null check (portions_left >= 0),
  made_at timestamptz not null default now(),
  shelf_days numeric not null check (shelf_days > 0),
  expires_at timestamptz not null,
  items jsonb not null default '[]',            -- 当时的用料，配方以后改了也不影响旧记录
  note text not null default '',
  cancelled boolean not null default false,
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists lt_batches_made_idx on public.lt_batches (made_at desc);

create table if not exists public.lt_portion_log (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.lt_batches(id),
  kind text not null check (kind in ('use','waste','count')),
  delta numeric not null,
  left_after numeric not null,
  by_email text not null default '',
  at timestamptz not null default clock_timestamp()
);
create index if not exists lt_portion_log_batch_idx on public.lt_portion_log (batch_id, at desc);

create table if not exists public.lt_stock_log (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.lt_materials(id),
  kind text not null check (kind in ('in','waste','count','prep','cancel')),
  delta numeric not null,
  qty_after numeric not null,
  batch_id uuid,
  note text not null default '',
  by_email text not null default '',
  at timestamptz not null default clock_timestamp()
);
create index if not exists lt_stock_log_material_idx on public.lt_stock_log (material_id, at desc);
create index if not exists lt_stock_log_batch_idx on public.lt_stock_log (batch_id);

-- 权限判断 ---------------------------------------------------------------
create or replace function public.lt_role() returns text
language sql stable security definer set search_path = '' as
$$ select role from public.lt_staff where user_id = auth.uid() $$;

create or replace function public.lt_is_staff() returns boolean
language sql stable security definer set search_path = '' as
$$ select coalesce((select role in ('owner','manager') from public.lt_staff where user_id = auth.uid()), false) $$;

create or replace function public.lt_is_owner() returns boolean
language sql stable security definer set search_path = '' as
$$ select coalesce((select role = 'owner' from public.lt_staff where user_id = auth.uid()), false) $$;

create or replace function public.lt_email() returns text
language sql stable set search_path = '' as
$$ select coalesce(auth.jwt() ->> 'email', '') $$;

-- 登录后登记自己；新人一律是「待批准」，返回当前角色
create or replace function public.lt_request_access() returns text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  insert into public.lt_staff(user_id, email) values (auth.uid(), coalesce(auth.jwt() ->> 'email',''))
  on conflict (user_id) do nothing;
  return (select role from public.lt_staff where user_id = auth.uid());
end $$;

-- 备料：记一批成品，同时扣原料。同一个 id 重复提交只记一次
create or replace function public.lt_make_batch(p jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_id uuid := (p->>'id')::uuid;
  v_made timestamptz := coalesce((p->>'made_at')::timestamptz, now());
  v_days numeric := (p->>'shelf_days')::numeric;
  v_n int; r record; v_qty numeric;
begin
  if not public.lt_is_staff() then raise exception '没有权限'; end if;
  insert into public.lt_batches(id, recipe_id, recipe_name, input_text, ratio, portions_planned, portions_made,
      portions_left, made_at, shelf_days, expires_at, items, note, created_by)
  values (v_id, p->>'recipe_id', p->>'recipe_name', coalesce(p->>'input_text',''), (p->>'ratio')::numeric,
      coalesce((p->>'portions_planned')::numeric,0), (p->>'portions_made')::numeric, (p->>'portions_made')::numeric,
      v_made, v_days, v_made + (v_days * interval '1 day'), coalesce(p->'items','[]'), coalesce(p->>'note',''), public.lt_email())
  on conflict (id) do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then return v_id; end if;

  for r in
    select (x->>'material_id')::uuid mid, sum((x->>'deduct')::numeric) d
    from jsonb_array_elements(coalesce(p->'items','[]')) x
    where nullif(x->>'material_id','') is not null and (x->>'deduct')::numeric > 0
    group by 1 order by 1
  loop
    update public.lt_materials set qty = qty - r.d where id = r.mid and track and counted returning qty into v_qty;
    if found then
      insert into public.lt_stock_log(material_id, kind, delta, qty_after, batch_id, note, by_email)
      values (r.mid, 'prep', -r.d, v_qty, v_id, p->>'recipe_name', public.lt_email());
    end if;
  end loop;

  insert into public.lt_recipe_settings(recipe_id, shelf_days) values (p->>'recipe_id', v_days)
  on conflict (recipe_id) do update set shelf_days = excluded.shelf_days, updated_at = now();
  return v_id;
end $$;

-- 成品：卖出/用掉、报废、直接改成还剩几份
create or replace function public.lt_batch_change(p_batch uuid, p_kind text, p_qty numeric) returns numeric
language plpgsql set search_path = '' as $$
declare v_left numeric; v_new numeric;
begin
  if not public.lt_is_staff() then raise exception '没有权限'; end if;
  if p_qty is null or p_qty < 0 then raise exception '数量不对'; end if;
  select portions_left into v_left from public.lt_batches where id = p_batch and not cancelled for update;
  if not found then raise exception '找不到这批成品'; end if;
  if p_kind in ('use','waste') then
    if p_qty > v_left then raise exception '这批只剩 % 份', trim_scale(v_left); end if;
    v_new := v_left - p_qty;
  elsif p_kind = 'count' then v_new := p_qty;
  else raise exception '未知操作'; end if;
  update public.lt_batches set portions_left = v_new where id = p_batch;
  insert into public.lt_portion_log(batch_id, kind, delta, left_after, by_email)
  values (p_batch, p_kind, v_new - v_left, v_new, public.lt_email());
  return v_new;
end $$;

-- 撤销记错的备料：退回原料。之后已经重新盘过点的原料不退，以盘点数为准
create or replace function public.lt_cancel_batch(p_batch uuid) returns void
language plpgsql set search_path = '' as $$
declare b public.lt_batches; r record; v_qty numeric;
begin
  if not public.lt_is_staff() then raise exception '没有权限'; end if;
  select * into b from public.lt_batches where id = p_batch for update;
  if not found or b.cancelled then return; end if;
  if b.portions_left <> b.portions_made then raise exception '这批已经用过，不能撤销，请改剩余份数'; end if;
  update public.lt_batches set cancelled = true, portions_left = 0 where id = p_batch;
  for r in select material_id, -delta d, at from public.lt_stock_log where batch_id = p_batch and kind = 'prep' order by material_id loop
    if not exists (select 1 from public.lt_stock_log c where c.material_id = r.material_id and c.kind = 'count' and c.at > r.at) then
      update public.lt_materials set qty = qty + r.d where id = r.material_id returning qty into v_qty;
      insert into public.lt_stock_log(material_id, kind, delta, qty_after, batch_id, note, by_email)
      values (r.material_id, 'cancel', r.d, v_qty, p_batch, '撤销 ' || b.recipe_name, public.lt_email());
    end if;
  end loop;
end $$;

-- 原料：入库 in、报损 waste、盘点 count，可一次多种
create or replace function public.lt_stock_change(p_kind text, p_items jsonb, p_note text default '') returns int
language plpgsql set search_path = '' as $$
declare r record; v_old numeric; v_new numeric; n int := 0;
begin
  if not public.lt_is_staff() then raise exception '没有权限'; end if;
  if p_kind not in ('in','waste','count') then raise exception '未知操作'; end if;
  for r in select (x->>'material_id')::uuid mid, (x->>'qty')::numeric q from jsonb_array_elements(p_items) x order by 1 loop
    if r.q is null or r.q < 0 then raise exception '数量不对'; end if;
    select qty into v_old from public.lt_materials where id = r.mid for update;
    if not found then raise exception '找不到原料'; end if;
    v_new := case p_kind when 'in' then v_old + r.q when 'waste' then v_old - r.q else r.q end;
    update public.lt_materials set qty = v_new, counted = true,
      last_count_at = case when p_kind = 'count' then now() else last_count_at end where id = r.mid;
    insert into public.lt_stock_log(material_id, kind, delta, qty_after, note, by_email)
    values (r.mid, p_kind, v_new - v_old, v_new, coalesce(p_note,''), public.lt_email());
    n := n + 1;
  end loop;
  return n;
end $$;

-- 保存配方：旧页面是「先删光配料再写入」，中途断网会丢配料；这里要么全部成功，要么全部不变
create or replace function public.lt_save_recipe(p jsonb) returns text
language plpgsql set search_path = '' as $$
declare v_id text := nullif(p->>'id',''); v_n int;
begin
  if not public.lt_is_owner() then raise exception '只有老板账号可以改配方'; end if;
  if jsonb_array_length(coalesce(p->'items','[]')) = 0 then raise exception '至少要有一种配料'; end if;
  if v_id is null then
    insert into public.recipes_v2(category_id, making_steps, name, base_name, base_amount, yield_per_batch, sort_order)
    select c.id, coalesce(p->>'making_steps',''), p->>'name', p->>'base_name', (p->>'base_amount')::numeric, (p->>'yield_per_batch')::numeric,
      coalesce((select max(sort_order) from public.recipes_v2 r where r.category_id = c.id),0) + 1
    from public.recipe_categories_v2 c where c.id::text = p->>'category_id'
    returning id::text into v_id;
    if v_id is null then raise exception '找不到分类'; end if;
  else
    -- 没传制作流程就保留原来的，避免误清空
    update public.recipes_v2 r set making_steps = case when p ? 'making_steps' then p->>'making_steps' else r.making_steps end,
      category_id = coalesce((select c.id from public.recipe_categories_v2 c where c.id::text = p->>'category_id'), r.category_id), name = p->>'name', base_name = p->>'base_name',
      base_amount = (p->>'base_amount')::numeric, yield_per_batch = (p->>'yield_per_batch')::numeric where r.id::text = v_id;
    get diagnostics v_n = row_count;
    if v_n <> 1 then raise exception '找不到这个配方，或没有权限修改'; end if;
  end if;
  delete from public.recipe_items_v2 where recipe_id::text = v_id;
  insert into public.recipe_items_v2(recipe_id, item_name, amount, unit, note, sort_order)
  select r.id, x.v->>'item_name', (x.v->>'amount')::numeric, x.v->>'unit', coalesce(x.v->>'note',''), x.o - 1
  from jsonb_array_elements(p->'items') with ordinality x(v,o), public.recipes_v2 r where r.id::text = v_id;
  return v_id;
end $$;

-- 行级权限：只有批准过的人能看能写 -------------------------------------------
alter table public.lt_staff enable row level security;
alter table public.lt_recipe_settings enable row level security;
alter table public.lt_materials enable row level security;
alter table public.lt_batches enable row level security;
alter table public.lt_portion_log enable row level security;
alter table public.lt_stock_log enable row level security;

create policy lt_staff_read on public.lt_staff for select to authenticated using (user_id = auth.uid() or public.lt_is_owner());
create policy lt_staff_update on public.lt_staff for update to authenticated using (public.lt_is_owner() and user_id <> auth.uid()) with check (public.lt_is_owner());
create policy lt_staff_delete on public.lt_staff for delete to authenticated using (public.lt_is_owner() and user_id <> auth.uid());
create policy lt_settings_all on public.lt_recipe_settings for all to authenticated using (public.lt_is_staff()) with check (public.lt_is_staff());
create policy lt_materials_all on public.lt_materials for all to authenticated using (public.lt_is_staff()) with check (public.lt_is_staff());
create policy lt_batches_read on public.lt_batches for select to authenticated using (public.lt_is_staff());
create policy lt_batches_add on public.lt_batches for insert to authenticated with check (public.lt_is_staff());
create policy lt_batches_edit on public.lt_batches for update to authenticated using (public.lt_is_staff()) with check (public.lt_is_staff());
create policy lt_plog_read on public.lt_portion_log for select to authenticated using (public.lt_is_staff());
create policy lt_plog_add on public.lt_portion_log for insert to authenticated with check (public.lt_is_staff());
create policy lt_slog_read on public.lt_stock_log for select to authenticated using (public.lt_is_staff());
create policy lt_slog_add on public.lt_stock_log for insert to authenticated with check (public.lt_is_staff());

revoke all on public.lt_staff, public.lt_recipe_settings, public.lt_materials, public.lt_batches, public.lt_portion_log, public.lt_stock_log from anon, authenticated;
grant select, update, delete on public.lt_staff to authenticated;
grant select, insert, update on public.lt_recipe_settings, public.lt_materials, public.lt_batches to authenticated;
grant select, insert on public.lt_portion_log, public.lt_stock_log to authenticated;

revoke execute on function public.lt_role(), public.lt_is_staff(), public.lt_is_owner(), public.lt_email(), public.lt_request_access(),
  public.lt_make_batch(jsonb), public.lt_batch_change(uuid,text,numeric), public.lt_cancel_batch(uuid),
  public.lt_stock_change(text,jsonb,text), public.lt_save_recipe(jsonb) from public, anon;
grant execute on function public.lt_role(), public.lt_is_staff(), public.lt_is_owner(), public.lt_email(), public.lt_request_access(),
  public.lt_make_batch(jsonb), public.lt_batch_change(uuid,text,numeric), public.lt_cancel_batch(uuid),
  public.lt_stock_change(text,jsonb,text), public.lt_save_recipe(jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';
