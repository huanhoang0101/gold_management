-- Nhắc lịch bằng thông báo đẩy. Chạy MỘT lần trong Supabase: SQL Editor → New query → Run (chạy lại cũng an toàn).
-- Trước đó: Database → Extensions: bật "pg_cron" và "pg_net".

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Thiết bị đã bật thông báo (app tự ghi, mỗi người chỉ thấy của mình).
create table if not exists public.push_subs (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  lead_min int not null default 15,
  tz text not null default 'Asia/Tokyo',
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
drop policy if exists "own subs" on public.push_subs;
create policy "own subs" on public.push_subs for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Lời nhắc đã gửi (chống gửi trùng) và cấu hình nội bộ: chỉ Edge Function (service role) truy cập, không có policy cho người dùng.
create table if not exists public.push_sent (
  sub_id text not null,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (sub_id, key)
);
alter table public.push_sent enable row level security;
create table if not exists public.push_config (key text primary key, value text not null);
alter table public.push_config enable row level security;
insert into public.push_config (key, value)
  values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (key) do nothing;

-- Mỗi phút gọi hàm notify; mã cron được đọc từ bảng ngay trong database, không phải dán ở đâu cả.
select cron.unschedule('notify-events') where exists (select 1 from cron.job where jobname = 'notify-events');
select cron.schedule('notify-events', '* * * * *', $job$
  select net.http_post(
    url := 'https://mleocildyzugnokbjpqs.supabase.co/functions/v1/notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.push_config where key = 'cron_secret')),
    body := '{}'::jsonb
  );
$job$);
