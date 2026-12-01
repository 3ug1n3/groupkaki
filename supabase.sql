-- GroupKaki database schema. Paste into Supabase > SQL Editor > Run.
create extension if not exists "pgcrypto";

create table groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  subject text,
  due_date date,
  brief text,
  created_at timestamptz default now()
);

create table members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references groups(id) on delete cascade,
  name text not null,
  created_at timestamptz default now()
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references groups(id) on delete cascade,
  title text not null,
  owner_id uuid references members(id) on delete set null,
  deadline date,
  status text not null default 'todo' check (status in ('todo','doing','done')),
  created_at timestamptz default now()
);

-- Hackathon mode: anyone with the group link can read/write.
alter table groups enable row level security;
alter table members enable row level security;
alter table tasks enable row level security;
create policy "open" on groups for all using (true) with check (true);
create policy "open" on members for all using (true) with check (true);
create policy "open" on tasks for all using (true) with check (true);
