-- 分账网页原型的数据库结构
-- 用法：Supabase 后台 → SQL Editor → New query → 粘贴全部 → Run。
-- 可以重复运行：已经建过的表不会被清空，只会补上缺的部分。
--
-- 原型阶段的规则：不用登录，任何拿到活动链接的人都能查看、添加、修改、删除。
-- 不要放真实的敏感信息。

create extension if not exists pgcrypto;

-- 活动（账单）：每个活动有自己的链接（?b=活动id）
create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
-- 结算相关：status = active（进行中）/ settled（已结算）
alter table public.bills add column if not exists status text not null default 'active';
alter table public.bills add column if not exists settled_at timestamptz;
-- 结算时保存的结果：{ base, rates, transfers: [{ from, to, amount, paid }] }
alter table public.bills add column if not exists settlement jsonb;
do $$ begin
  alter table public.bills add constraint bills_status_check check (status in ('active', 'settled'));
exception when duplicate_object then null; end $$;

-- 成员：现在是手填名字，做小程序时对应一个微信账号
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  created_at timestamptz not null default now()
);
create index if not exists members_bill_id_idx on public.members(bill_id);

-- 支出：金额用货币的最小单位存整数（美元/人民币是分，韩元是元）
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000000),
  payer_id uuid not null,
  participant_ids uuid[] not null check (cardinality(participant_ids) between 1 and 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.expenses add column if not exists currency text not null default 'USD';
do $$ begin
  alter table public.expenses add constraint expenses_currency_check check (currency in ('USD', 'CNY', 'KRW'));
exception when duplicate_object then null; end $$;
create index if not exists expenses_bill_id_idx on public.expenses(bill_id);

-- 打开行级安全，再给匿名访问者开放读写（原型阶段）
alter table public.bills enable row level security;
alter table public.members enable row level security;
alter table public.expenses enable row level security;

drop policy if exists "prototype open access" on public.bills;
drop policy if exists "prototype open access" on public.members;
drop policy if exists "prototype open access" on public.expenses;
create policy "prototype open access" on public.bills for all to anon, authenticated using (true) with check (true);
create policy "prototype open access" on public.members for all to anon, authenticated using (true) with check (true);
create policy "prototype open access" on public.expenses for all to anon, authenticated using (true) with check (true);

grant select, insert, update, delete on public.bills, public.members, public.expenses to anon, authenticated;

-- 别人加账、结算、标记已付时，打开的页面会自动刷新
do $$ begin
  begin alter publication supabase_realtime add table public.bills; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.members; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.expenses; exception when duplicate_object then null; end;
end $$;
