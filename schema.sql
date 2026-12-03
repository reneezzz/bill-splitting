-- 分账网页原型的数据库结构
-- 用法：Supabase 后台 → SQL Editor → New query → 粘贴全部 → Run。只需运行一次。
--
-- 原型阶段的规则：不用登录，任何拿到账单链接的人都能查看、添加、修改、删除。
-- 不要放真实的敏感信息。

create extension if not exists pgcrypto;

-- 账单：每个账单有自己的链接（?b=账单id）
create table if not exists public.bills (
  id uuid primary key default gen_random_uuid(),
  name text not null default '新账单' check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);

-- 成员：现在是手填名字，做小程序时对应一个微信账号
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 30),
  created_at timestamptz not null default now()
);
create index if not exists members_bill_id_idx on public.members(bill_id);

-- 账目：金额用「分」存整数；participant_ids 是参与这笔账的成员 id
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 100000000),
  payer_id uuid not null,
  participant_ids uuid[] not null check (cardinality(participant_ids) between 1 and 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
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

-- 别人加账时，打开的页面会自动刷新
do $$
begin
  begin
    alter publication supabase_realtime add table public.members;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.expenses;
  exception when duplicate_object then null;
  end;
end $$;
