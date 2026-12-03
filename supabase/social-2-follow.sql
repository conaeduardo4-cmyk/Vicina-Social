-- Vicina Social 1.1 · follower (reciproco = amici), storie in evidenza, musica nelle storie

create table if not exists public.follows (
  follower uuid not null references public.social_profiles(id) on delete cascade,
  followee uuid not null references public.social_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, followee),
  check (follower <> followee)
);
create index if not exists follows_followee_idx on public.follows(followee);
alter table public.follows enable row level security;

create or replace function private.s_follows(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from follows f where f.follower = a and f.followee = b) $$;

-- amici = si seguono a vicenda
create or replace function private.s_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from follows f where f.follower = a and f.followee = b)
     and exists(select 1 from follows f where f.follower = b and f.followee = a) $$;

-- un minore è visibile a un adulto che non è amico solo se è il minore a seguirlo (o se avete già una chat)
create or replace function private.s_can_see_profile(p uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p = u or (
    not private.s_blocked(p, u) and (
      private.s_band(p) = 'adult' or private.s_band(u) = 'minor'
      or exists(select 1 from follows f where f.follower = p and f.followee = u)
      or exists(select 1 from dm_threads t where (t.a = least(p,u) and t.b = greatest(p,u)) and t.status = 'active')
    )) $$;

drop policy if exists "fo: leggo i miei" on public.follows;
create policy "fo: leggo i miei" on public.follows for select to authenticated using (auth.uid() in (follower, followee));
drop policy if exists "fo: smetto" on public.follows;
create policy "fo: smetto" on public.follows for delete to authenticated using (auth.uid() in (follower, followee));

-- seguire: un adulto può seguire un minorenne solo se ha verificato il volto
create or replace function public.social_follow(p_to uuid) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or p_to = me or not exists(select 1 from social_profiles where id = p_to) then raise exception 'NON_VALIDO'; end if;
  if private.s_blocked(me, p_to) then raise exception 'BLOCKED'; end if;
  if private.s_band(p_to) = 'minor' and private.s_band(me) = 'adult' and not private.s_verified(me) then raise exception 'ADULT_NOT_VERIFIED'; end if;
  insert into follows(follower, followee) values (me, p_to) on conflict do nothing;
  return case when private.s_follows(p_to, me) then 'friends' else 'following' end;
end $$;

-- numeri del profilo e «seguito da»
create or replace function public.social_profile_stats(u uuid) returns json
language sql stable security definer set search_path = public as $$
  select case when not private.s_can_see_profile(u, auth.uid()) then null else json_build_object(
    'posts', (select count(*) from posts p where p.author = u),
    'followers', (select count(*) from follows f where f.followee = u),
    'following', (select count(*) from follows f where f.follower = u),
    'i_follow', private.s_follows(auth.uid(), u),
    'follows_me', private.s_follows(u, auth.uid()),
    'followed_by', (select coalesce(json_agg(x.handle), '[]'::json) from (
        select sp.handle from follows a join follows b on b.follower = a.followee and b.followee = u
        join social_profiles sp on sp.id = a.followee
        where a.follower = auth.uid() and a.followee <> u and private.s_can_see_profile(sp.id, auth.uid()) limit 2) x),
    'followed_by_n', (select count(*) from follows a join follows b on b.follower = a.followee and b.followee = u
        where a.follower = auth.uid() and a.followee <> u)
  ) end $$;

-- elenco follower / seguiti (solo i profili che chi guarda può vedere)
create or replace function public.social_follow_list(u uuid, p_kind text) returns table(id uuid, handle text, display_name text, avatar_path text, verified boolean)
language sql stable security definer set search_path = public as $$
  select sp.id, sp.handle, sp.display_name, sp.avatar_path, sp.verified_at is not null
  from follows f join social_profiles sp on sp.id = case when p_kind = 'followers' then f.follower else f.followee end
  where private.s_can_see_profile(u, auth.uid())
    and (case when p_kind = 'followers' then f.followee else f.follower end) = u
    and private.s_can_see_profile(sp.id, auth.uid())
  order by f.created_at desc limit 300 $$;

-- blocco: toglie anche i follow
create or replace function private.s_after_block() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from follows where (follower = new.blocker and followee = new.blocked) or (follower = new.blocked and followee = new.blocker);
  update dm_threads set status = 'declined' where a = least(new.blocker,new.blocked) and b = greatest(new.blocker,new.blocked);
  delete from event_members m using events e where m.event_id = e.id and e.creator = new.blocker and m.user_id = new.blocked;
  return new;
end $$;

drop function if exists public.social_friend_request(uuid);
drop table if exists public.friendships;

-- ── storie: musica e pubblico ─────────────────────────────────────
alter table public.stories add column if not exists music jsonb;

create table if not exists public.highlights (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.social_profiles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 20),
  cover_path text,
  created_at timestamptz not null default now()
);
alter table public.highlights enable row level security;
create table if not exists public.highlight_items (
  highlight_id uuid not null references public.highlights(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (highlight_id, story_id)
);
alter table public.highlight_items enable row level security;

-- chi può vedere le storie di un autore: i follower (se l'autore è minorenne, solo gli amici)
create or replace function private.s_story_audience(a uuid, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select a = u or (not private.s_blocked(a, u) and
    case when private.s_band(a) = 'minor' then private.s_friends(a, u) else private.s_follows(u, a) end) $$;

drop policy if exists "st: leggo" on public.stories;
create policy "st: leggo" on public.stories for select to authenticated
  using (author = auth.uid() or (private.s_story_audience(author, auth.uid()) and (expires_at > now()
    or exists(select 1 from highlight_items hi where hi.story_id = stories.id))));

drop policy if exists "hl: leggo" on public.highlights;
create policy "hl: leggo" on public.highlights for select to authenticated using (private.s_story_audience(owner, auth.uid()));
drop policy if exists "hl: creo" on public.highlights;
create policy "hl: creo" on public.highlights for insert to authenticated with check (owner = auth.uid());
drop policy if exists "hl: modifico" on public.highlights;
create policy "hl: modifico" on public.highlights for update to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists "hl: elimino" on public.highlights;
create policy "hl: elimino" on public.highlights for delete to authenticated using (owner = auth.uid());

drop policy if exists "hi: leggo" on public.highlight_items;
create policy "hi: leggo" on public.highlight_items for select to authenticated
  using (exists(select 1 from highlights h where h.id = highlight_id and private.s_story_audience(h.owner, auth.uid())));
drop policy if exists "hi: aggiungo" on public.highlight_items;
create policy "hi: aggiungo" on public.highlight_items for insert to authenticated
  with check (exists(select 1 from highlights h where h.id = highlight_id and h.owner = auth.uid())
    and exists(select 1 from stories s where s.id = story_id and s.author = auth.uid()));
drop policy if exists "hi: tolgo" on public.highlight_items;
create policy "hi: tolgo" on public.highlight_items for delete to authenticated
  using (exists(select 1 from highlights h where h.id = highlight_id and h.owner = auth.uid()));

-- ── feed: i miei post e quelli di chi seguo ───────────────────────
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
    and (p.author = auth.uid() or exists(select 1 from follows f where f.follower = auth.uid() and f.followee = p.author))
  order by p.created_at desc limit least(p_limit, 50) $$;

revoke all on function public.social_follow(uuid), public.social_profile_stats(uuid), public.social_follow_list(uuid,text) from public, anon;
grant execute on function public.social_follow(uuid), public.social_profile_stats(uuid), public.social_follow_list(uuid,text) to authenticated;

-- correzioni dopo le prove: niente ricorsione tra storie e in evidenza; il feed non dipende dall'ora del telefono
create or replace function private.s_in_highlight(st uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from highlight_items hi where hi.story_id = st) $$;
create or replace function private.s_story_owner(st uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select author from stories where id = st $$;
drop policy if exists "st: leggo" on public.stories;
create policy "st: leggo" on public.stories for select to authenticated
  using (author = auth.uid() or (private.s_story_audience(author, auth.uid()) and (expires_at > now() or private.s_in_highlight(id))));
drop policy if exists "hi: aggiungo" on public.highlight_items;
create policy "hi: aggiungo" on public.highlight_items for insert to authenticated
  with check (exists(select 1 from highlights h where h.id = highlight_id and h.owner = auth.uid())
    and private.s_story_owner(story_id) = auth.uid());
-- social_feed: p_before default null (prima pagina senza limite di ora)
