-- Vicina Social · schema (account unico con Vicina: stesso auth.users e profiles)
create schema if not exists private;

-- ── Profilo social ────────────────────────────────────────────────
create table if not exists public.social_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  handle text unique not null check (handle ~ '^[a-z0-9_.]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 40),
  bio text check (char_length(bio) <= 160),
  avatar_path text,
  dob date not null,                 -- copia presa da profiles all'iscrizione, non modificabile
  verified_at timestamptz,           -- scansione 3D del volto completata
  share_location boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.social_profiles enable row level security;

create or replace function private.s_band(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when sp.dob is null then 'minor'
              when age(current_date, sp.dob) >= interval '18 years' then 'adult'
              else 'minor' end
  from social_profiles sp where sp.id = u $$;

create or replace function private.s_verified(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select verified_at is not null from social_profiles where id = u), false) $$;

-- ── Amicizie e blocchi ────────────────────────────────────────────
create table if not exists public.friendships (
  requester uuid not null references public.social_profiles(id) on delete cascade,
  addressee uuid not null references public.social_profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
alter table public.friendships enable row level security;

create table if not exists public.blocks (
  blocker uuid not null references public.social_profiles(id) on delete cascade,
  blocked uuid not null references public.social_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);
alter table public.blocks enable row level security;

create or replace function private.s_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from friendships f where f.status = 'accepted'
    and ((f.requester = a and f.addressee = b) or (f.requester = b and f.addressee = a))) $$;

create or replace function private.s_blocked(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from blocks k where (k.blocker = a and k.blocked = b) or (k.blocker = b and k.blocked = a)) $$;

-- ── Post, mi piace, commenti ──────────────────────────────────────
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references public.social_profiles(id) on delete cascade,
  body text check (char_length(body) <= 2000),
  media_path text,
  visibility text not null default 'friends' check (visibility in ('public','friends')),
  created_at timestamptz not null default now(),
  check (body is not null or media_path is not null)
);
create index if not exists posts_author_idx on public.posts(author, created_at desc);
create index if not exists posts_created_idx on public.posts(created_at desc);
alter table public.posts enable row level security;

create or replace function private.s_can_see_post(p uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from posts x where x.id = p and (
    x.author = u or (not private.s_blocked(x.author, u) and
      (x.visibility = 'public' or private.s_friends(x.author, u))))) $$;

create table if not exists public.likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.social_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.likes enable row level security;

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author uuid not null references public.social_profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists comments_post_idx on public.comments(post_id, created_at);
alter table public.comments enable row level security;

-- ── Storie (24 ore, solo amici) ───────────────────────────────────
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references public.social_profiles(id) on delete cascade,
  media_path text not null,
  caption text check (char_length(caption) <= 120),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index if not exists stories_author_idx on public.stories(author, expires_at);
alter table public.stories enable row level security;

-- ── Eventi (crearli richiede la scansione 3D) ─────────────────────
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  creator uuid not null references public.social_profiles(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 80),
  body text check (char_length(body) <= 1500),
  place_name text not null check (char_length(place_name) <= 120),
  lat double precision, lng double precision,
  starts_at timestamptz not null,
  ends_at timestamptz,
  max_people int check (max_people is null or max_people between 2 and 500),
  adults_only boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists events_start_idx on public.events(starts_at);
alter table public.events enable row level security;

create table if not exists public.event_members (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.social_profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
alter table public.event_members enable row level security;

-- ── Posizione in tempo reale (solo amici, solo se attiva) ─────────
create table if not exists public.live_locations (
  user_id uuid primary key references public.social_profiles(id) on delete cascade,
  lat double precision not null, lng double precision not null,
  accuracy real,
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours'
);
alter table public.live_locations enable row level security;

-- ── Messaggi diretti con richieste ────────────────────────────────
create table if not exists public.dm_threads (
  id uuid primary key default gen_random_uuid(),
  a uuid not null references public.social_profiles(id) on delete cascade,
  b uuid not null references public.social_profiles(id) on delete cascade,
  status text not null default 'request' check (status in ('request','active','declined')),
  requested_by uuid not null references public.social_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  check (a < b),
  unique (a, b)
);
alter table public.dm_threads enable row level security;

create table if not exists public.dm_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references public.dm_threads(id) on delete cascade,
  sender uuid not null references public.social_profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists dm_messages_thread_idx on public.dm_messages(thread_id, id);
alter table public.dm_messages enable row level security;

-- ── Segnalazioni ──────────────────────────────────────────────────
create table if not exists public.reports (
  id bigint generated always as identity primary key,
  reporter uuid not null references public.social_profiles(id) on delete cascade,
  kind text not null check (kind in ('user','post','comment','story','event','message')),
  target text not null,
  reason text not null check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);
alter table public.reports enable row level security;
-- Vicina Social · regole (RLS, trigger, funzioni)

-- Profili: un minore non è visibile agli adulti che non sono amici
-- (salvo che l'adulto abbia già una conversazione con lui).
create or replace function private.s_can_see_profile(p uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p = u or (
    not private.s_blocked(p, u) and (
      private.s_band(p) = 'adult' or private.s_band(u) = 'minor'
      or private.s_friends(p, u)
      or exists(select 1 from dm_threads t where (t.a = least(p,u) and t.b = greatest(p,u)) and t.status = 'active')
      or exists(select 1 from friendships f where f.requester = p and f.addressee = u)
    )) $$;

drop policy if exists "sp: leggo" on public.social_profiles;
create policy "sp: leggo" on public.social_profiles for select to authenticated
  using (private.s_can_see_profile(id, auth.uid()));
drop policy if exists "sp: modifico il mio" on public.social_profiles;
create policy "sp: modifico il mio" on public.social_profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists "sp: elimino il mio" on public.social_profiles;
create policy "sp: elimino il mio" on public.social_profiles for delete to authenticated
  using (id = auth.uid());

-- data di nascita e verifica non si cambiano dal client
create or replace function private.s_profile_guard() returns trigger
language plpgsql as $$
begin
  new.dob := old.dob;
  if coalesce(current_setting('social.verify', true), '') <> '1' then
    new.verified_at := old.verified_at;
  end if;
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists s_profile_guard on public.social_profiles;
create trigger s_profile_guard before update on public.social_profiles
  for each row execute function private.s_profile_guard();

-- iscrizione: età presa dal profilo Vicina, minimo 14 anni
create or replace function public.social_join(p_handle text, p_name text) returns public.social_profiles
language plpgsql security definer set search_path = public as $$
declare d date; r social_profiles;
begin
  if auth.uid() is null then raise exception 'non autenticato'; end if;
  select dob into d from profiles where id = auth.uid();
  if d is null then raise exception 'DOB_MISSING'; end if;
  if age(current_date, d) < interval '14 years' then raise exception 'UNDER_14'; end if;
  insert into social_profiles(id, handle, display_name, dob)
    values (auth.uid(), lower(p_handle), p_name, d)
    on conflict (id) do update set display_name = excluded.display_name
    returning * into r;
  return r;
end $$;

-- verifica volto: il controllo avviene sul telefono, qui si salva solo l'esito
create or replace function public.social_verify(p_score real, p_points int) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare t timestamptz;
begin
  if p_score is null or p_score < 0.8 or p_points is null or p_points < 400 then
    raise exception 'VERIFY_FAILED';
  end if;
  perform set_config('social.verify', '1', true);
  update social_profiles set verified_at = now() where id = auth.uid() returning verified_at into t;
  if t is null then raise exception 'NO_PROFILE'; end if;
  return t;
end $$;

create or replace function public.social_me() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', sp.id, 'handle', sp.handle, 'display_name', sp.display_name,
    'bio', sp.bio, 'avatar_path', sp.avatar_path, 'verified_at', sp.verified_at,
    'share_location', sp.share_location, 'band', private.s_band(sp.id))
  from social_profiles sp where sp.id = auth.uid() $$;

-- banda d'età visibile per gli altri profili (solo 'adult'/'minor')
create or replace function public.social_band(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when private.s_can_see_profile(u, auth.uid()) then private.s_band(u) end $$;

-- ── Amicizie ──────────────────────────────────────────────────────
drop policy if exists "fr: leggo le mie" on public.friendships;
create policy "fr: leggo le mie" on public.friendships for select to authenticated
  using (auth.uid() in (requester, addressee));
drop policy if exists "fr: accetto" on public.friendships;
create policy "fr: accetto" on public.friendships for update to authenticated
  using (addressee = auth.uid()) with check (addressee = auth.uid() and status = 'accepted');
drop policy if exists "fr: tolgo" on public.friendships;
create policy "fr: tolgo" on public.friendships for delete to authenticated
  using (auth.uid() in (requester, addressee));

create or replace function public.social_friend_request(p_to uuid) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or p_to = me then raise exception 'NON_VALIDO'; end if;
  if private.s_blocked(me, p_to) then raise exception 'BLOCKED'; end if;
  if private.s_band(p_to) = 'minor' and private.s_band(me) = 'adult' and not private.s_verified(me) then
    raise exception 'ADULT_NOT_VERIFIED';
  end if;
  -- se l'altro mi aveva già chiesto l'amicizia, accetto
  update friendships set status = 'accepted' where requester = p_to and addressee = me;
  if found then return 'accepted'; end if;
  insert into friendships(requester, addressee) values (me, p_to) on conflict do nothing;
  return 'pending';
end $$;

-- ── Blocchi ───────────────────────────────────────────────────────
drop policy if exists "bl: leggo i miei" on public.blocks;
create policy "bl: leggo i miei" on public.blocks for select to authenticated using (blocker = auth.uid());
drop policy if exists "bl: blocco" on public.blocks;
create policy "bl: blocco" on public.blocks for insert to authenticated with check (blocker = auth.uid());
drop policy if exists "bl: sblocco" on public.blocks;
create policy "bl: sblocco" on public.blocks for delete to authenticated using (blocker = auth.uid());

create or replace function private.s_after_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from friendships where (requester = new.blocker and addressee = new.blocked) or (requester = new.blocked and addressee = new.blocker);
  update dm_threads set status = 'declined' where a = least(new.blocker,new.blocked) and b = greatest(new.blocker,new.blocked);
  delete from event_members m using events e where m.event_id = e.id and e.creator = new.blocker and m.user_id = new.blocked;
  return new;
end $$;
drop trigger if exists s_after_block on public.blocks;
create trigger s_after_block after insert on public.blocks for each row execute function private.s_after_block();

-- ── Post ──────────────────────────────────────────────────────────
create or replace function private.s_post_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if private.s_band(new.author) = 'minor' then new.visibility := 'friends'; end if;
  return new;
end $$;
drop trigger if exists s_post_guard on public.posts;
create trigger s_post_guard before insert or update on public.posts for each row execute function private.s_post_guard();

drop policy if exists "po: leggo" on public.posts;
create policy "po: leggo" on public.posts for select to authenticated
  using (author = auth.uid() or (not private.s_blocked(author, auth.uid())
         and (visibility = 'public' or private.s_friends(author, auth.uid()))));
drop policy if exists "po: scrivo" on public.posts;
create policy "po: scrivo" on public.posts for insert to authenticated with check (author = auth.uid());
drop policy if exists "po: modifico" on public.posts;
create policy "po: modifico" on public.posts for update to authenticated using (author = auth.uid()) with check (author = auth.uid());
drop policy if exists "po: elimino" on public.posts;
create policy "po: elimino" on public.posts for delete to authenticated using (author = auth.uid());

drop policy if exists "li: leggo" on public.likes;
create policy "li: leggo" on public.likes for select to authenticated using (private.s_can_see_post(post_id, auth.uid()));
drop policy if exists "li: metto" on public.likes;
create policy "li: metto" on public.likes for insert to authenticated with check (user_id = auth.uid() and private.s_can_see_post(post_id, auth.uid()));
drop policy if exists "li: tolgo" on public.likes;
create policy "li: tolgo" on public.likes for delete to authenticated using (user_id = auth.uid());

drop policy if exists "co: leggo" on public.comments;
create policy "co: leggo" on public.comments for select to authenticated
  using (private.s_can_see_post(post_id, auth.uid()) and not private.s_blocked(author, auth.uid()));
drop policy if exists "co: scrivo" on public.comments;
create policy "co: scrivo" on public.comments for insert to authenticated
  with check (author = auth.uid() and private.s_can_see_post(post_id, auth.uid()));
drop policy if exists "co: elimino" on public.comments;
create policy "co: elimino" on public.comments for delete to authenticated
  using (author = auth.uid() or exists(select 1 from posts p where p.id = post_id and p.author = auth.uid()));

-- ── Storie ────────────────────────────────────────────────────────
drop policy if exists "st: leggo" on public.stories;
create policy "st: leggo" on public.stories for select to authenticated
  using (author = auth.uid() or (expires_at > now() and private.s_friends(author, auth.uid())
         and not private.s_blocked(author, auth.uid())));
drop policy if exists "st: pubblico" on public.stories;
create policy "st: pubblico" on public.stories for insert to authenticated
  with check (author = auth.uid() and expires_at <= now() + interval '25 hours');
drop policy if exists "st: elimino" on public.stories;
create policy "st: elimino" on public.stories for delete to authenticated using (author = auth.uid());

-- ── Eventi ────────────────────────────────────────────────────────
drop policy if exists "ev: leggo" on public.events;
create policy "ev: leggo" on public.events for select to authenticated
  using (creator = auth.uid() or (not private.s_blocked(creator, auth.uid())
         and (not adults_only or private.s_band(auth.uid()) = 'adult')));
drop policy if exists "ev: creo (verificato)" on public.events;
create policy "ev: creo (verificato)" on public.events for insert to authenticated
  with check (creator = auth.uid() and private.s_verified(auth.uid()) and starts_at > now() - interval '1 hour');
drop policy if exists "ev: modifico" on public.events;
create policy "ev: modifico" on public.events for update to authenticated using (creator = auth.uid()) with check (creator = auth.uid());
drop policy if exists "ev: elimino" on public.events;
create policy "ev: elimino" on public.events for delete to authenticated using (creator = auth.uid());

create or replace function private.s_can_see_event(e uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from events x where x.id = e and (x.creator = u or (not private.s_blocked(x.creator, u)
    and (not x.adults_only or private.s_band(u) = 'adult')))) $$;

drop policy if exists "em: leggo" on public.event_members;
create policy "em: leggo" on public.event_members for select to authenticated
  using (private.s_can_see_event(event_id, auth.uid()));
drop policy if exists "em: mi unisco" on public.event_members;
create policy "em: mi unisco" on public.event_members for insert to authenticated
  with check (user_id = auth.uid() and private.s_can_see_event(event_id, auth.uid())
    and coalesce((select e.max_people > (select count(*) from event_members m where m.event_id = e.id)
                  from events e where e.id = event_id), true));
drop policy if exists "em: esco" on public.event_members;
create policy "em: esco" on public.event_members for delete to authenticated
  using (user_id = auth.uid() or exists(select 1 from events e where e.id = event_id and e.creator = auth.uid()));

-- ── Posizione ─────────────────────────────────────────────────────
drop policy if exists "ll: vedo amici" on public.live_locations;
create policy "ll: vedo amici" on public.live_locations for select to authenticated
  using (user_id = auth.uid() or (expires_at > now() and private.s_friends(user_id, auth.uid())
    and not private.s_blocked(user_id, auth.uid())
    and exists(select 1 from social_profiles sp where sp.id = user_id and sp.share_location)));
drop policy if exists "ll: aggiorno la mia" on public.live_locations;
create policy "ll: aggiorno la mia" on public.live_locations for insert to authenticated
  with check (user_id = auth.uid() and expires_at <= now() + interval '8 hours');
drop policy if exists "ll: aggiorno la mia 2" on public.live_locations;
create policy "ll: aggiorno la mia 2" on public.live_locations for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and expires_at <= now() + interval '8 hours');
drop policy if exists "ll: tolgo la mia" on public.live_locations;
create policy "ll: tolgo la mia" on public.live_locations for delete to authenticated using (user_id = auth.uid());

-- spegnere la condivisione cancella subito la posizione
create or replace function private.s_loc_off() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.share_location and not new.share_location then delete from live_locations where user_id = new.id; end if;
  return new;
end $$;
drop trigger if exists s_loc_off on public.social_profiles;
create trigger s_loc_off after update of share_location on public.social_profiles for each row execute function private.s_loc_off();

-- ── Messaggi ──────────────────────────────────────────────────────
drop policy if exists "dt: leggo le mie" on public.dm_threads;
create policy "dt: leggo le mie" on public.dm_threads for select to authenticated using (auth.uid() in (a, b));

-- apre (o trova) la conversazione. Tra non amici parte come richiesta.
-- Un adulto può scrivere a un minore solo se è verificato, e solo come richiesta.
create or replace function public.social_dm_open(p_to uuid) returns public.dm_threads
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); t dm_threads;
begin
  if me is null or p_to = me then raise exception 'NON_VALIDO'; end if;
  if not exists(select 1 from social_profiles where id = p_to) then raise exception 'NON_VALIDO'; end if;
  if private.s_blocked(me, p_to) then raise exception 'BLOCKED'; end if;
  select * into t from dm_threads where a = least(me,p_to) and b = greatest(me,p_to);
  if found then
    if t.status = 'declined' and t.requested_by = me then raise exception 'DECLINED'; end if;
    if t.status = 'declined' then
      update dm_threads set status = 'request', requested_by = me, last_at = now() where id = t.id returning * into t;
    end if;
    return t;
  end if;
  if private.s_band(p_to) = 'minor' and private.s_band(me) = 'adult' and not private.s_verified(me) then
    raise exception 'ADULT_NOT_VERIFIED';
  end if;
  insert into dm_threads(a, b, requested_by, status)
    values (least(me,p_to), greatest(me,p_to), me,
            case when private.s_friends(me,p_to) and not (private.s_band(p_to) = 'minor' and private.s_band(me) = 'adult')
                 then 'active' else 'request' end)
    returning * into t;
  return t;
end $$;

-- il destinatario accetta o rifiuta
create or replace function public.social_dm_respond(p_thread uuid, p_accept boolean) returns text
language plpgsql security definer set search_path = public as $$
declare t dm_threads;
begin
  select * into t from dm_threads where id = p_thread and auth.uid() in (a,b) and requested_by <> auth.uid() and status = 'request';
  if not found then raise exception 'NON_VALIDO'; end if;
  update dm_threads set status = case when p_accept then 'active' else 'declined' end where id = p_thread;
  return case when p_accept then 'active' else 'declined' end;
end $$;

drop policy if exists "dm: leggo" on public.dm_messages;
create policy "dm: leggo" on public.dm_messages for select to authenticated
  using (exists(select 1 from dm_threads t where t.id = thread_id and auth.uid() in (t.a, t.b)));
drop policy if exists "dm: scrivo" on public.dm_messages;
create policy "dm: scrivo" on public.dm_messages for insert to authenticated
  with check (sender = auth.uid() and exists(select 1 from dm_threads t where t.id = thread_id
    and auth.uid() in (t.a, t.b) and not private.s_blocked(t.a, t.b)
    and (t.status = 'active' or (t.status = 'request' and t.requested_by = auth.uid()))));

-- in una richiesta: un solo messaggio, solo testo, contatti e link nascosti
create or replace function private.s_dm_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare t dm_threads;
begin
  select * into t from dm_threads where id = new.thread_id;
  if t.status = 'request' then
    if exists(select 1 from dm_messages m where m.thread_id = new.thread_id and m.sender = new.sender) then
      raise exception 'REQUEST_PENDING';
    end if;
    new.body := regexp_replace(new.body, '(https?://|www\.)\S+', '[link nascosto]', 'gi');
    new.body := regexp_replace(new.body, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[contatto nascosto]', 'g');
    new.body := regexp_replace(new.body, '(\+?\d[\d\s.-]{7,}\d)', '[numero nascosto]', 'g');
    new.body := regexp_replace(new.body, '(^|\s)@[A-Za-z0-9_.]{2,}', '\1[contatto nascosto]', 'g');
  end if;
  update dm_threads set last_at = now() where id = new.thread_id;
  return new;
end $$;
drop trigger if exists s_dm_guard on public.dm_messages;
create trigger s_dm_guard before insert on public.dm_messages for each row execute function private.s_dm_guard();

-- ── Segnalazioni ──────────────────────────────────────────────────
drop policy if exists "rp: segnalo" on public.reports;
create policy "rp: segnalo" on public.reports for insert to authenticated with check (reporter = auth.uid());

-- ── Feed (post visibili + conteggi) ───────────────────────────────
create or replace function public.social_feed(p_before timestamptz default now(), p_limit int default 20)
returns table(id uuid, author uuid, body text, media_path text, visibility text, created_at timestamptz,
              likes bigint, comments bigint, liked boolean, handle text, display_name text, avatar_path text, verified boolean)
language sql stable security invoker set search_path = public as $$
  select p.id, p.author, p.body, p.media_path, p.visibility, p.created_at,
    (select count(*) from likes l where l.post_id = p.id),
    (select count(*) from comments c where c.post_id = p.id),
    exists(select 1 from likes l where l.post_id = p.id and l.user_id = auth.uid()),
    sp.handle, sp.display_name, sp.avatar_path, sp.verified_at is not null
  from posts p left join social_profiles sp on sp.id = p.author
  where p.created_at < p_before
  order by p.created_at desc limit least(p_limit, 50) $$;

-- ── Storage foto (bucket privato, URL firmati) ────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('social', 'social', false, 8388608, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create or replace function private.s_photo_ok(n text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare f text := split_part(n, '/', 1);
begin
  if f !~ '^[0-9a-f-]{36}$' then return false; end if;
  return private.s_can_see_profile(f::uuid, auth.uid());
end $$;

drop policy if exists "social: carico le mie foto" on storage.objects;
create policy "social: carico le mie foto" on storage.objects for insert to authenticated
  with check (bucket_id = 'social' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "social: vedo le foto" on storage.objects;
create policy "social: vedo le foto" on storage.objects for select to authenticated
  using (bucket_id = 'social' and private.s_photo_ok(name));
drop policy if exists "social: cancello le mie foto" on storage.objects;
create policy "social: cancello le mie foto" on storage.objects for delete to authenticated
  using (bucket_id = 'social' and (storage.foldername(name))[1] = auth.uid()::text);

-- ── Permessi funzioni ─────────────────────────────────────────────
revoke all on function public.social_join(text,text), public.social_verify(real,int), public.social_me(),
  public.social_band(uuid), public.social_friend_request(uuid), public.social_dm_open(uuid),
  public.social_dm_respond(uuid,boolean), public.social_feed(timestamptz,int) from public, anon;
grant execute on function public.social_join(text,text), public.social_verify(real,int), public.social_me(),
  public.social_band(uuid), public.social_friend_request(uuid), public.social_dm_open(uuid),
  public.social_dm_respond(uuid,boolean), public.social_feed(timestamptz,int) to authenticated;
grant usage on schema private to authenticated;

-- ── Realtime ──────────────────────────────────────────────────────
do $$ begin
  begin alter publication supabase_realtime add table public.dm_messages; exception when others then null; end;
  begin alter publication supabase_realtime add table public.dm_threads; exception when others then null; end;
  begin alter publication supabase_realtime add table public.live_locations; exception when others then null; end;
end $$;
alter function private.s_profile_guard() set search_path = public;
