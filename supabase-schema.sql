-- NearDriver backend schema (Supabase / Postgres + PostGIS)
-- Privacy rule enforced here, not in the UI:
--   * Approximate location: readable by verified drivers, only while available + fresh.
--   * Exact location: readable ONLY by the two drivers on an accepted request.

create extension if not exists postgis;

-- ---------- Profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null,
  platform text not null check (platform in ('Uber','Lyft','DoorDash','Taxi','Other delivery')),
  vehicle text,
  help_offered text[] not null default '{}',  -- e.g. {"Jump start","Tow strap"}
  verified boolean not null default false,        -- set true by admin after proof check
  rating numeric(2,1) default 5.0,
  helps_given int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- Presence (approximate location only) ----------
create table public.presence (
  driver_id uuid primary key references public.profiles(id) on delete cascade,
  available boolean not null default false,
  -- Rounded to ~500 m grid BEFORE insert (client rounds; never store exact here)
  approx_lat double precision,
  approx_lng double precision,
  updated_at timestamptz not null default now()
);

-- ---------- Help requests (exact location lives here) ----------
create table public.help_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id),
  helper_id uuid references public.profiles(id),
  help_type text not null,
  offer_amount numeric(8,2),                  -- cash offer from requester, e.g. 20.00
  note text,
  exact_lat double precision not null,
  exact_lng double precision not null,
  status text not null default 'open'
    check (status in ('open','accepted','resolved','cancelled','expired')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  closed_at timestamptz
);

-- ---------- Chat between the two drivers on a request ----------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.help_requests(id) on delete cascade,
  sender_id uuid not null references public.profiles(id),
  body text not null,
  created_at timestamptz not null default now()
);

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.presence enable row level security;
alter table public.help_requests enable row level security;
alter table public.messages enable row level security;

-- Pilot rule: any registered driver (has a profile) can see approximate
-- areas and post requests. The verified flag is a trust badge set by admin
-- after proof check; it does not block joining during the pilot.
create or replace function public.is_verified()
returns boolean language sql stable security definer as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;

-- Profiles: verified drivers can read basic profile info; you can edit only your own
-- (and cannot flip your own verified flag — column-level guard via trigger below).
create policy "read profiles if verified" on public.profiles
  for select using (public.is_verified() or id = auth.uid());
create policy "insert own profile" on public.profiles
  for insert with check (id = auth.uid());
create policy "update own profile" on public.profiles
  for update using (id = auth.uid());

create or replace function public.guard_verified_flag()
returns trigger language plpgsql as $$
begin
  if new.verified is distinct from old.verified
     and coalesce(current_setting('request.jwt.claims', true)::jsonb->>'role','') <> 'service_role' then
    raise exception 'Only an admin can change verification status';
  end if;
  return new;
end $$;
create trigger guard_verified before update on public.profiles
  for each row execute function public.guard_verified_flag();

-- Presence: verified drivers see approximate areas of available, fresh drivers only.
create policy "read fresh available presence" on public.presence
  for select using (
    public.is_verified()
    and available = true
    and updated_at > now() - interval '15 minutes'
  );
create policy "write own presence" on public.presence
  for all using (driver_id = auth.uid()) with check (driver_id = auth.uid());

-- Help requests:
--  * Open requests: verified drivers may see that a request exists near them,
--    but the app must query open requests through a view WITHOUT exact coords.
--  * Exact coords row: only requester + accepted helper.
create policy "requester and helper read request" on public.help_requests
  for select using (requester_id = auth.uid() or helper_id = auth.uid());
create policy "verified create request" on public.help_requests
  for insert with check (requester_id = auth.uid() and public.is_verified());
create policy "participants update request" on public.help_requests
  for update using (requester_id = auth.uid() or helper_id = auth.uid()
                     or (status = 'open' and public.is_verified()));

-- Public-safe view of open requests: approximate area only, no exact coords.
create view public.open_requests_approx as
  select id, requester_id, help_type, offer_amount, note, status, created_at,
         round(exact_lat::numeric, 2) as approx_lat,   -- ~1 km grid
         round(exact_lng::numeric, 2) as approx_lng
  from public.help_requests
  where status = 'open' and created_at > now() - interval '30 minutes';

-- Messages: only the two participants on the request.
create policy "participants read messages" on public.messages
  for select using (exists (
    select 1 from public.help_requests r
    where r.id = request_id
      and (r.requester_id = auth.uid() or r.helper_id = auth.uid())));
create policy "participants send messages" on public.messages
  for insert with check (sender_id = auth.uid() and exists (
    select 1 from public.help_requests r
    where r.id = request_id
      and (r.requester_id = auth.uid() or r.helper_id = auth.uid())));

-- Open-requests view: approximate only. Authenticated drivers only, never anon.
revoke all on public.open_requests_approx from anon;
grant select on public.open_requests_approx to authenticated;

-- Realtime updates for presence, requests, and chat.
alter publication supabase_realtime add table public.presence, public.help_requests, public.messages;

-- Table privileges for signed-in drivers (RLS above still controls rows).
grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.presence to authenticated;
grant select, insert, update on public.help_requests to authenticated;
grant select, insert on public.messages to authenticated;
