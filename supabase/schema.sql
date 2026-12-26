-- Chạy toàn bộ file này một lần trong Supabase: SQL Editor → New query → Run.

-- Mỗi bảng dữ liệu dùng cùng một cấu trúc: id, chủ sở hữu, nội dung JSON, cờ xóa mềm.
-- server_ts do server tự ghi, dùng làm mốc kéo dữ liệu (không phụ thuộc đồng hồ điện thoại).
do $$
declare t text;
begin
  foreach t in array array['categories','people','txns','settlements','events','groups'] loop
    execute format($f$
      create table if not exists public.%I (
        id text primary key,
        user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
        data jsonb not null,
        updated_at bigint not null,
        deleted boolean not null default false,
        server_ts timestamptz not null default now()
      )$f$, t);
    execute format('create index if not exists %I on public.%I (user_id, server_ts)', t || '_user_ts', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format($f$
      create policy "own rows" on public.%I for all
      using (user_id = auth.uid()) with check (user_id = auth.uid())$f$, t);
  end loop;
end $$;

create or replace function public.touch_server_ts() returns trigger language plpgsql as $$
begin
  new.server_ts := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['categories','people','txns','settlements','events','groups'] loop
    execute format('drop trigger if exists touch_%1$s on public.%1$I', t);
    execute format('create trigger touch_%1$s before insert or update on public.%1$I for each row execute function public.touch_server_ts()', t);
  end loop;
end $$;

-- Đếm lượt AI mỗi ngày (chỉ Edge Function ghi bằng service role, người dùng không đọc/ghi trực tiếp).
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
