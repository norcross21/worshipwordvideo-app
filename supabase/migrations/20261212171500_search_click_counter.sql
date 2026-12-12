-- Privacy-preserving cumulative search-engine click counter (Google + Bing + other search)
-- powering the subtle public search-clicks badge on worshipwordvideo.org.
-- No IP address, account ID, email, search query or personal data is collected.
-- Master administrator visits are excluded inside the database.

create table if not exists public.search_engine_clicks_daily (
  engine text not null check (engine in ('google', 'bing', 'other_search')),
  click_date date not null default ((now() at time zone 'utc')::date),
  click_count bigint not null default 1 check (click_count >= 0),
  primary key (engine, click_date)
);

create index if not exists idx_search_engine_clicks_daily_date
  on public.search_engine_clicks_daily (click_date desc);

create table if not exists public.search_engine_click_dedupe (
  session_id uuid primary key,
  recorded_at timestamptz not null default now()
);

create index if not exists idx_search_engine_click_dedupe_recorded
  on public.search_engine_click_dedupe (recorded_at);

alter table public.search_engine_clicks_daily enable row level security;
alter table public.search_engine_click_dedupe enable row level security;

revoke all on table public.search_engine_clicks_daily from public, anon, authenticated;
revoke all on table public.search_engine_click_dedupe from public, anon, authenticated;

-- Seed verified official baseline from Google Search Console (1,039 clicks)
-- and Bing Webmaster Tools (154 clicks) through 2026-12-11. Idempotent.
insert into public.search_engine_clicks_daily (engine, click_date, click_count)
values
  ('google', date '2026-12-11', 1039),
  ('bing', date '2026-12-11', 154)
on conflict (engine, click_date) do nothing;

create or replace function public.record_search_click(
  requested_engine text,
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
  if requested_engine is null or requested_engine not in ('google', 'bing', 'other_search') then
    raise exception 'invalid search engine' using errcode = '22023';
  end if;

  if current_user_id is not null and exists (
    select 1
    from public.app_admins
    where app_admins.user_id = current_user_id
      and app_admins.role = 'master_admin'
  ) then
    return;
  end if;

  -- Count at most one search referral per browser session.
  insert into public.search_engine_click_dedupe (session_id)
  values (requested_session_id)
  on conflict do nothing;

  get diagnostics inserted_rows = row_count;
  if inserted_rows = 0 then
    return;
  end if;

  insert into public.search_engine_clicks_daily (engine, click_date, click_count)
  values (requested_engine, (now() at time zone 'utc')::date, 1)
  on conflict (engine, click_date)
  do update set click_count = public.search_engine_clicks_daily.click_count + 1;

  delete from public.search_engine_click_dedupe
  where recorded_at < now() - interval '24 hours';
end;
$$;

revoke all on function public.record_search_click(text, uuid) from public;
grant execute on function public.record_search_click(text, uuid) to anon, authenticated;

-- Extend get_popular_videos so the homepage gets both Top 10 video clicks and
-- combined Google + Bing search click totals in a single cached RPC call.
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
  ),
  search_totals as (
    select
      coalesce(sum(click_count) filter (where engine = 'google'), 0)::bigint as google_clicks,
      coalesce(sum(click_count) filter (where engine = 'bing'), 0)::bigint as bing_clicks,
      coalesce(sum(click_count) filter (where engine = 'other_search'), 0)::bigint as other_clicks,
      coalesce(sum(click_count), 0)::bigint as total_search_clicks
    from public.search_engine_clicks_daily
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
    ),
    'searchClicks', jsonb_build_object(
      'total', search_totals.total_search_clicks,
      'google', search_totals.google_clicks,
      'bing', search_totals.bing_clicks,
      'other', search_totals.other_clicks
    )
  )
  into result
  from overall, search_totals;

  return result;
end;
$$;

revoke all on function public.get_popular_videos(integer, integer) from public;
grant execute on function public.get_popular_videos(integer, integer) to anon, authenticated;

comment on table public.search_engine_clicks_daily is
  'Anonymous daily aggregate search-engine arrival counts (Google, Bing, other search) seeded from verified Search Console & Bing Webmaster Tools totals. Contains no personal data.';
