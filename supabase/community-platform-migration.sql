-- AvastFallTCG Community + profile enhancements. Safe to rerun.
alter table public.profiles add column if not exists bio text not null default '';
alter table public.profiles add column if not exists player_status text not null default '';
alter table public.profiles add column if not exists profile_frame text not null default 'default';
alter table public.profiles add column if not exists profile_background text not null default 'default';
alter table public.profiles add column if not exists profile_settings jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists show_statistics boolean not null default true;
alter table public.profiles add column if not exists show_posts boolean not null default true;

create table if not exists public.community_posts (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 post_type text not null default 'general' check(post_type in ('deck_showcase','general','strategy','card_review','deck_guide','match_result','player_news')),
 title text not null default '',
 content text not null default '',
 image_url text,
 public_deck_id uuid references public.public_decks(id) on delete set null,
 status text not null default 'published' check(status in ('published','hidden','removed','draft')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists community_posts_feed_idx on public.community_posts(status,created_at desc);
create index if not exists community_posts_user_idx on public.community_posts(user_id,created_at desc);
create index if not exists community_posts_type_idx on public.community_posts(post_type,created_at desc);

create table if not exists public.community_comments (
 id uuid primary key default gen_random_uuid(),
 post_id uuid not null references public.community_posts(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 parent_comment_id uuid references public.community_comments(id) on delete cascade,
 content text not null check(length(content) between 1 and 3000),
 status text not null default 'published' check(status in ('published','hidden','removed')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists community_comments_post_idx on public.community_comments(post_id,created_at);
create index if not exists community_comments_parent_idx on public.community_comments(parent_comment_id);

create table if not exists public.community_post_reactions (
 post_id uuid not null references public.community_posts(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 reaction_type text not null default 'like' check(reaction_type in ('like')),
 created_at timestamptz not null default now(),
 primary key(post_id,user_id)
);
create table if not exists public.community_comment_reactions (
 comment_id uuid not null references public.community_comments(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 reaction_type text not null default 'like' check(reaction_type in ('like')),
 created_at timestamptz not null default now(),
 primary key(comment_id,user_id)
);
create table if not exists public.community_bookmarks (
 user_id uuid not null references auth.users(id) on delete cascade,
 post_id uuid not null references public.community_posts(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(user_id,post_id)
);
create table if not exists public.community_reports (
 id uuid primary key default gen_random_uuid(),
 reporter_id uuid not null references auth.users(id) on delete cascade,
 target_type text not null check(target_type in ('post','comment','deck','player')),
 target_id text not null,
 reason text not null,
 details text not null default '',
 status text not null default 'open' check(status in ('open','reviewing','resolved','dismissed')),
 created_at timestamptz not null default now(),
 resolved_by uuid references auth.users(id),
 resolved_at timestamptz
);
create index if not exists community_reports_status_idx on public.community_reports(status,created_at desc);
create table if not exists public.community_admin_audit (
 id bigint generated always as identity primary key,
 admin_id uuid not null references auth.users(id),
 action text not null,
 target_type text not null,
 target_id text not null,
 reason text not null default '',
 created_at timestamptz not null default now()
);
create table if not exists public.community_deck_views (
 public_deck_id uuid not null references public.public_decks(id) on delete cascade,
 viewer_id uuid not null references auth.users(id) on delete cascade,
 viewed_at timestamptz not null default now(),
 primary key(public_deck_id,viewer_id)
);
create index if not exists community_deck_views_viewed_idx on public.community_deck_views(public_deck_id,viewed_at desc);

-- Existing server uses service_role for API operations; direct client access remains denied.
alter table public.community_posts enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_post_reactions enable row level security;
alter table public.community_comment_reactions enable row level security;
alter table public.community_bookmarks enable row level security;
alter table public.community_reports enable row level security;
alter table public.community_admin_audit enable row level security;
alter table public.community_deck_views enable row level security;
grant all on public.community_posts,public.community_comments,public.community_post_reactions,
 public.community_comment_reactions,public.community_bookmarks,public.community_reports,
 public.community_admin_audit,public.community_deck_views to service_role;
grant usage,select on all sequences in schema public to service_role;

-- Supabase Storage public delivery bucket; writes are performed only by the authenticated app server.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('avastfall-community','avastfall-community',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=true,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];

create or replace function public.af_community_deck_view(deck_uuid uuid, viewer_uuid uuid)
returns void language sql security definer set search_path=public as $$
 insert into public.community_deck_views(public_deck_id,viewer_id,viewed_at)
 values(deck_uuid,viewer_uuid,now())
 on conflict(public_deck_id,viewer_id) do update set viewed_at=excluded.viewed_at;
$$;
revoke all on function public.af_community_deck_view(uuid,uuid) from public,anon,authenticated;
grant execute on function public.af_community_deck_view(uuid,uuid) to service_role;
notify pgrst,'reload schema';

alter table public.public_decks add column if not exists cover_url text;

create table if not exists public.community_deck_shares (
 public_deck_id uuid not null references public.public_decks(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 shared_at timestamptz not null default now(),
 primary key(public_deck_id,user_id)
);
alter table public.community_deck_shares enable row level security;
grant all on public.community_deck_shares to service_role;

create or replace function public.af_community_post_stats(post_ids uuid[], viewer_uuid uuid)
returns table(post_id uuid, like_count bigint, comment_count bigint, liked boolean, bookmarked boolean)
language sql stable security definer set search_path=public as $$
 select p.id,
   (select count(*) from public.community_post_reactions r where r.post_id=p.id),
   (select count(*) from public.community_comments c where c.post_id=p.id and c.status='published'),
   exists(select 1 from public.community_post_reactions r where r.post_id=p.id and r.user_id=viewer_uuid),
   exists(select 1 from public.community_bookmarks b where b.post_id=p.id and b.user_id=viewer_uuid)
 from unnest(post_ids) as p(id);
$$;
revoke all on function public.af_community_post_stats(uuid[],uuid) from public,anon,authenticated;
grant execute on function public.af_community_post_stats(uuid[],uuid) to service_role;

alter table public.profiles add column if not exists community_suspended_until timestamptz;
alter table public.profiles add column if not exists community_suspension_reason text not null default '';

alter table public.public_decks add column if not exists status text not null default 'published' check(status in ('published','hidden','removed'));

alter table public.community_posts add column if not exists likes_count bigint not null default 0;
alter table public.community_posts add column if not exists comments_count bigint not null default 0;
alter table public.community_posts add column if not exists trending_score bigint generated always as (likes_count + comments_count * 2) stored;
create index if not exists community_posts_popular_idx on public.community_posts(status,likes_count desc,created_at desc);
create index if not exists community_posts_comments_idx on public.community_posts(status,comments_count desc,created_at desc);
create index if not exists community_posts_trending_idx on public.community_posts(status,trending_score desc,created_at desc);
create index if not exists community_comments_user_time_idx on public.community_comments(user_id,created_at desc);
update public.community_posts p set likes_count=(select count(*) from public.community_post_reactions r where r.post_id=p.id),
 comments_count=(select count(*) from public.community_comments c where c.post_id=p.id and c.status='published');

create or replace function public.af_update_post_reaction_count()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='INSERT' then update public.community_posts set likes_count=likes_count+1 where id=new.post_id; return new;
 elsif tg_op='DELETE' then update public.community_posts set likes_count=greatest(0,likes_count-1) where id=old.post_id; return old;
 end if; return null;
end; $$;
drop trigger if exists community_post_reaction_count_trigger on public.community_post_reactions;
create trigger community_post_reaction_count_trigger after insert or delete on public.community_post_reactions
for each row execute function public.af_update_post_reaction_count();

create or replace function public.af_update_post_comment_count()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='INSERT' then
  if new.status='published' then update public.community_posts set comments_count=comments_count+1 where id=new.post_id; end if; return new;
 elsif tg_op='DELETE' then
  if old.status='published' then update public.community_posts set comments_count=greatest(0,comments_count-1) where id=old.post_id; end if; return old;
 elsif tg_op='UPDATE' then
  if old.status='published' and new.status<>'published' then update public.community_posts set comments_count=greatest(0,comments_count-1) where id=old.post_id;
  elsif old.status<>'published' and new.status='published' then update public.community_posts set comments_count=comments_count+1 where id=new.post_id; end if; return new;
 end if; return null;
end; $$;
drop trigger if exists community_comment_count_trigger on public.community_comments;
create trigger community_comment_count_trigger after insert or update or delete on public.community_comments
for each row execute function public.af_update_post_comment_count();

revoke all on function public.af_update_post_reaction_count() from public,anon,authenticated;
revoke all on function public.af_update_post_comment_count() from public,anon,authenticated;

alter table public.profiles add column if not exists player_code text default ('AF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)));
alter table public.profiles alter column player_code set default ('AF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)));
update public.profiles set player_code='AF-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)) where player_code is null or player_code='';
create unique index if not exists profiles_player_code_idx on public.profiles(player_code);

alter table public.public_decks add column if not exists favorites_count bigint not null default 0;
alter table public.public_decks add column if not exists views_count bigint not null default 0;
alter table public.public_decks add column if not exists shares_count bigint not null default 0;
alter table public.public_decks add column if not exists comments_count bigint not null default 0;
alter table public.public_decks add column if not exists trending_score bigint generated always as (favorites_count + comments_count * 2) stored;
update public.public_decks d set
 favorites_count=(select count(*) from public.deck_favorites f where f.public_deck_id=d.id),
 views_count=(select count(*) from public.community_deck_views v where v.public_deck_id=d.id),
 shares_count=(select count(*) from public.community_deck_shares s where s.public_deck_id=d.id),
 comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=d.id and p.status='published');
create index if not exists public_decks_popular_idx on public.public_decks(status,favorites_count desc,created_at desc);
create index if not exists public_decks_comments_idx on public.public_decks(status,comments_count desc,created_at desc);
create index if not exists public_decks_trending_idx on public.public_decks(status,trending_score desc,created_at desc);

create or replace function public.af_update_deck_favorite_count()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='INSERT' then update public.public_decks set favorites_count=favorites_count+1 where id=new.public_deck_id;return new;
 elsif tg_op='DELETE' then update public.public_decks set favorites_count=greatest(0,favorites_count-1) where id=old.public_deck_id;return old;
 end if;return null;
end; $$;
drop trigger if exists community_deck_favorite_count_trigger on public.deck_favorites;
create trigger community_deck_favorite_count_trigger after insert or delete on public.deck_favorites
for each row execute function public.af_update_deck_favorite_count();

create or replace function public.af_update_deck_view_count()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='INSERT' then update public.public_decks set views_count=views_count+1 where id=new.public_deck_id;return new;
 elsif tg_op='DELETE' then update public.public_decks set views_count=greatest(0,views_count-1) where id=old.public_deck_id;return old;
 end if;return null;
end; $$;
drop trigger if exists community_deck_view_count_trigger on public.community_deck_views;
create trigger community_deck_view_count_trigger after insert or delete on public.community_deck_views
for each row execute function public.af_update_deck_view_count();

create or replace function public.af_update_deck_share_count()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='INSERT' then update public.public_decks set shares_count=shares_count+1 where id=new.public_deck_id;return new;
 elsif tg_op='DELETE' then update public.public_decks set shares_count=greatest(0,shares_count-1) where id=old.public_deck_id;return old;
 end if;return null;
end; $$;
drop trigger if exists community_deck_share_count_trigger on public.community_deck_shares;
create trigger community_deck_share_count_trigger after insert or delete on public.community_deck_shares
for each row execute function public.af_update_deck_share_count();

revoke all on function public.af_update_deck_favorite_count() from public,anon,authenticated;
revoke all on function public.af_update_deck_view_count() from public,anon,authenticated;
revoke all on function public.af_update_deck_share_count() from public,anon,authenticated;

create or replace function public.af_sync_deck_comment_count_from_post()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='DELETE' then
  if old.public_deck_id is not null then update public.public_decks set comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=old.public_deck_id and p.status='published') where id=old.public_deck_id;end if;return old;
 end if;
 if old.public_deck_id is not null and old.public_deck_id is distinct from new.public_deck_id then update public.public_decks set comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=old.public_deck_id and p.status='published') where id=old.public_deck_id;end if;
 if new.public_deck_id is not null then update public.public_decks set comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=new.public_deck_id and p.status='published') where id=new.public_deck_id;end if;
 return new;
end; $$;

-- Backward-compatible function name for databases that may still have an older
-- trigger referencing af_sync_deck_comment_count(). Keep it until legacy triggers
-- have been removed; both names perform the same synchronization.
create or replace function public.af_sync_deck_comment_count()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='DELETE' then
  if old.public_deck_id is not null then update public.public_decks set comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=old.public_deck_id and p.status='published') where id=old.public_deck_id;end if;return old;
 end if;
 if old.public_deck_id is not null and old.public_deck_id is distinct from new.public_deck_id then update public.public_decks set comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=old.public_deck_id and p.status='published') where id=old.public_deck_id;end if;
 if new.public_deck_id is not null then update public.public_decks set comments_count=(select coalesce(sum(p.comments_count),0) from public.community_posts p where p.public_deck_id=new.public_deck_id and p.status='published') where id=new.public_deck_id;end if;
 return new;
end; $$;
drop trigger if exists community_post_deck_comment_count_trigger on public.community_posts;
create trigger community_post_deck_comment_count_trigger after insert or update or delete on public.community_posts
for each row execute function public.af_sync_deck_comment_count_from_post();
revoke all on function public.af_sync_deck_comment_count_from_post() from public,anon,authenticated;

alter table public.public_decks enable row level security;
alter table public.deck_favorites enable row level security;
grant all on public.public_decks,public.deck_favorites to service_role;

revoke all on function public.af_sync_deck_comment_count() from public,anon,authenticated;
