-- MY STREET — audio/video calling (DM + verified street group).
-- Run after the existing migrations. Safe to re-run (if not exists).

begin;

create table if not exists public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  call_type text not null check (call_type in ('audio','video')),
  context_type text not null check (context_type in ('dm','street')),
  room_name text not null,
  caller_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid references public.profiles(id) on delete cascade,
  street_id uuid references public.communities(id) on delete cascade,
  status text not null default 'ringing' check (status in ('ringing','accepted','declined','missed','ended','expired')),
  started_at timestamptz,
  accepted_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists call_sessions_caller on public.call_sessions (caller_id, created_at desc);
create index if not exists call_sessions_recipient on public.call_sessions (recipient_id, created_at desc);
create index if not exists call_sessions_street on public.call_sessions (street_id, created_at desc);

grant select, insert, update on public.call_sessions to authenticated;
grant all on public.call_sessions to service_role;
alter table public.call_sessions enable row level security;

-- DM calls: only the two participants.
create policy "dm participants read call" on public.call_sessions for select to authenticated
  using (
    context_type = 'dm' and (caller_id = auth.uid() or recipient_id = auth.uid())
  );
create policy "street members read call" on public.call_sessions for select to authenticated
  using (
    context_type = 'street' and street_id is not null and exists (
      select 1 from public.memberships m where m.user_id = auth.uid() and m.community_id = street_id
    )
  );
create policy "caller creates call" on public.call_sessions for insert to authenticated
  with check (caller_id = auth.uid());
create policy "participants update call" on public.call_sessions for update to authenticated
  using (
    caller_id = auth.uid() or recipient_id = auth.uid() or (
      context_type = 'street' and street_id is not null and exists (
        select 1 from public.memberships m where m.user_id = auth.uid() and m.community_id = street_id
      )
    )
  );

create table if not exists public.call_participants (
  id uuid primary key default gen_random_uuid(),
  call_session_id uuid not null references public.call_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  participant_status text not null default 'joined' check (participant_status in ('invited','joined','left','missed')),
  video_enabled boolean not null default false,
  unique (call_session_id, user_id)
);
create index if not exists call_participants_session on public.call_participants (call_session_id);

grant select, insert, update on public.call_participants to authenticated;
grant all on public.call_participants to service_role;
alter table public.call_participants enable row level security;

create policy "participants read" on public.call_participants for select to authenticated
  using (
    exists (
      select 1 from public.call_sessions cs
      where cs.id = call_session_id and (
        (cs.context_type = 'dm' and (cs.caller_id = auth.uid() or cs.recipient_id = auth.uid()))
        or (cs.context_type = 'street' and cs.street_id is not null and exists (
             select 1 from public.memberships m where m.user_id = auth.uid() and m.community_id = cs.street_id
           ))
      )
    )
  );
create policy "self join" on public.call_participants for insert to authenticated
  with check (user_id = auth.uid());
create policy "self update" on public.call_participants for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Live ringing: the browser listens for new calls addressed to it.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'call_sessions'
  ) then
    alter publication supabase_realtime add table public.call_sessions;
  end if;
end $$;

commit;
