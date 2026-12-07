-- 0001_tables.sql — the seven tables of CONTRACT 4.2, their checks and indexes,
-- and the updated_at trigger on items.
--
-- Every table lives in schema public, belongs to one auth user (on delete cascade)
-- and has row-level security switched on here, at creation, so no table is ever
-- readable without a policy. Grants and the five policies are in 0002_rls.sql.
-- No extension is needed: gen_random_uuid() is built into Postgres 17.

-- settings: one row per user; a missing row reads as these defaults.
create table public.settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  day_start_min int not null default 480,
  day_end_min int not null default 1200,
  suggestion_dismissed_on date,
  last_rollover_on date,
  constraint settings_day_window_check
    check (day_start_min >= 0 and day_end_min <= 1440 and day_start_min < day_end_min)
);
alter table public.settings enable row level security;

-- people: names are unique per user ignoring case.
create table public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  -- digits only, country code first, no plus (CONTRACT 4.6: 8 to 15 digits)
  phone_e164 text check (phone_e164 ~ '^[0-9]{8,15}$'),
  created_at timestamptz not null default now(),
  -- target of the items (user_id, person_id) foreign key: an item can only name
  -- a person of the same user
  constraint people_user_id_id_key unique (user_id, id)
);
create unique index people_user_lower_name_key on public.people (user_id, lower(name));
alter table public.people enable row level security;

-- items: do / decide / chase.
create table public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('do', 'decide', 'chase')),
  title text not null check (char_length(title) between 1 and 140),
  short_title text check (char_length(short_title) <= 24),
  status text not null default 'open' check (status in ('open', 'done', 'dropped')),
  person_id uuid,
  due_date date,
  est_minutes int check (est_minutes between 5 and 480),
  window_label text check (char_length(window_label) <= 24),
  day date,
  slot smallint check (slot between 1 and 3),
  slip_count int not null default 0 check (slip_count >= 0),
  needs_choice boolean not null default false,
  decision text check (decision in ('yes', 'no')),
  source text not null default 'app' check (source in ('app', 'assistant', 'connector')),
  chase_count int not null default 0 check (chase_count >= 0),
  last_chased_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz,
  constraint items_person_fkey
    foreign key (user_id, person_id) references public.people (user_id, id),
  -- a day and a slot are set together or not at all
  constraint items_day_slot_check check ((day is null) = (slot is null)),
  -- only a do item may hold a slot
  constraint items_slot_kind_check check (slot is null or kind = 'do'),
  -- a chase always names a person and a due date
  constraint items_chase_check check (kind <> 'chase' or (person_id is not null and due_date is not null))
);
-- three slots a day: a second item in the same (user, day, slot) is a unique violation (23505)
create unique index items_user_day_slot_key on public.items (user_id, day, slot) where day is not null;
-- covers the (user_id, person_id) foreign key and the per-person lists
create index items_user_person_idx on public.items (user_id, person_id);
-- bucket reads filter by user and status
create index items_user_status_idx on public.items (user_id, status);
alter table public.items enable row level security;

-- messages: the thread, plus one brief and one close per day.
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  origin text not null default 'chat' check (origin in ('chat', 'brief', 'close', 'connector', 'system')),
  blocks jsonb not null,
  day date,
  usage jsonb,
  created_at timestamptz not null default now()
);
create index messages_user_created_idx on public.messages (user_id, created_at desc);
-- a second (user, origin, day) message is a unique violation (23505): "already sent today"
create unique index messages_user_origin_day_key on public.messages (user_id, origin, day) where day is not null;
alter table public.messages enable row level security;

-- calendar_blocks: busy minutes only; no titles are stored.
create table public.calendar_blocks (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  start_min int not null,
  end_min int not null,
  synced_at timestamptz not null default now(),
  primary key (user_id, day, start_min, end_min)
);
alter table public.calendar_blocks enable row level security;

-- devices: push tokens (server only; no policy).
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  apns_token text not null unique,
  env text not null check (env in ('development', 'production')),
  updated_at timestamptz not null default now()
);
create index devices_user_idx on public.devices (user_id);
alter table public.devices enable row level security;

-- connector_tokens: only the SHA-256 hex of a token is kept (server only; no policy).
create table public.connector_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label text not null default '',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index connector_tokens_user_idx on public.connector_tokens (user_id);
alter table public.connector_tokens enable row level security;

-- updated_at on items follows every update. Runs as the caller (not security definer).
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

create trigger items_set_updated_at
  before update on public.items
  for each row execute function public.set_updated_at();
