create table public.line_group_config (
  id boolean primary key default true,
  group_id text not null,
  updated_at timestamptz not null default now(),
  constraint line_group_config_singleton check (id is true)
);

alter table public.line_group_config enable row level security;

revoke all on table public.line_group_config
  from public, anon, authenticated;
grant select, insert, update on table public.line_group_config
  to service_role;
