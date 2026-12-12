-- Privacy-preserving aggregate click counts for the public "Top 10 Most Clicked"
-- worship videos chart on the homepage.
-- No IP address, account ID, email, search text or playlist name is collected.
-- Master administrator clicks are excluded inside the database.

create table if not exists public.video_click_daily (
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  click_date date not null default ((now() at time zone 'utc')::date),
  click_count bigint not null default 1 check (click_count >= 0),
  primary key (youtube_id, click_date)
);

create index if not exists idx_video_click_daily_date_count
  on public.video_click_daily (click_date desc, click_count desc);

create table if not exists public.video_click_dedupe (
  session_id uuid not null,
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  recorded_at timestamptz not null default now(),
  primary key (session_id, youtube_id)
);

create index if not exists idx_video_click_dedupe_recorded
  on public.video_click_dedupe (recorded_at);

alter table public.video_click_daily enable row level security;
alter table public.video_click_dedupe enable row level security;

revoke all on table public.video_click_daily from public, anon, authenticated;
revoke all on table public.video_click_dedupe from public, anon, authenticated;

create or replace function public.record_video_click(
  requested_youtube_id text,
  requested_session_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  inserted_rows integer := 0;
begin
  if requested_youtube_id is null or requested_youtube_id !~ '^[A-Za-z0-9_-]{11}$' then
    raise exception 'invalid youtube video id' using errcode = '22023';
  end if;

  if current_user_id is not null and exists (
    select 1
    from public.app_admins
    where app_admins.user_id = current_user_id
      and app_admins.role = 'master_admin'
  ) then
    return;
  end if;

  -- Count at most one click per video per in-memory browser session.
  insert into public.video_click_dedupe (session_id, youtube_id)
  values (requested_session_id, requested_youtube_id)
  on conflict do nothing;

  get diagnostics inserted_rows = row_count;
  if inserted_rows = 0 then
    return;
  end if;

  insert into public.video_click_daily (youtube_id, click_date, click_count)
  values (requested_youtube_id, (now() at time zone 'utc')::date, 1)
  on conflict (youtube_id, click_date)
  do update set click_count = public.video_click_daily.click_count + 1;

  -- Prune expired dedupe markers (24h) and old daily counts (13 months).
  delete from public.video_click_dedupe
  where recorded_at < now() - interval '24 hours';

  delete from public.video_click_daily
  where click_date < ((now() at time zone 'utc')::date - interval '13 months')::date;
end;
$$;

revoke all on function public.record_video_click(text, uuid) from public;
grant execute on function public.record_video_click(text, uuid) to anon, authenticated;

create or replace function public.get_popular_videos(
  requested_days integer default 30,
  requested_limit integer default 10
)
returns jsonb
language plpgsql
security definer
set search_path = ''
stable
as $$
declare
  clamped_days integer := greatest(1, least(coalesce(requested_days, 30), 90));
  clamped_limit integer := greatest(1, least(coalesce(requested_limit, 10), 20));
  start_date date := ((now() at time zone 'utc')::date - (clamped_days - 1));
  result jsonb;
begin
  with ranked as (
    select
      youtube_id,
      sum(click_count)::bigint as clicks
    from public.video_click_daily
    where click_date >= start_date
    group by youtube_id
    having sum(click_count) > 0
    order by sum(click_count) desc, youtube_id asc
    limit clamped_limit
  ),
  overall as (
    select coalesce(sum(click_count), 0)::bigint as total_clicks
    from public.video_click_daily
    where click_date >= start_date
  )
  select jsonb_build_object(
    'windowDays', clamped_days,
    'totalClicks', overall.total_clicks,
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object('youtubeId', ranked.youtube_id, 'clicks', ranked.clicks)
          order by ranked.clicks desc, ranked.youtube_id asc
        )
        from ranked
      ),
      '[]'::jsonb
    )
  )
  into result
  from overall;

  return result;
end;
$$;

revoke all on function public.get_popular_videos(integer, integer) from public;
grant execute on function public.get_popular_videos(integer, integer) to anon, authenticated;

comment on table public.video_click_daily is
  'Anonymous daily aggregate click counts per public YouTube video ID to display the public Top 10 popular worship videos chart. Contains no personal data and expires after 13 months.';
