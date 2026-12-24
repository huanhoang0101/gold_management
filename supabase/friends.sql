-- Chạy file này MỘT LẦN trong Supabase: SQL Editor → New query → dán → Run.
-- (Chạy sau supabase/schema.sql. Chạy lại nhiều lần vẫn an toàn.)
--
-- Nguyên tắc riêng tư:
--  * Mỗi người chỉ đọc được hồ sơ của mình và của bạn bè đã kết bạn.
--  * Mỗi người chỉ đọc được các yêu cầu do mình gửi hoặc gửi cho mình.
--  * Dữ liệu chi tiêu/lịch của bạn KHÔNG bao giờ được chia sẻ. Bạn bè chỉ thấy nội dung của từng yêu cầu bạn gửi.
--  * Kết bạn, trả lời và hủy yêu cầu đều đi qua hàm kiểm tra quyền, không sửa trực tiếp vào bảng.

-- ---------- Hồ sơ và mã mời ----------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 40),
  invite_code text not null unique,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- ---------- Quan hệ bạn bè (luôn lưu user_a < user_b) ----------
create table if not exists public.friendships (
  user_a uuid not null references auth.users(id) on delete cascade,
  user_b uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
alter table public.friendships enable row level security;

drop policy if exists "see own friendships" on public.friendships;
create policy "see own friendships" on public.friendships for select
  using (auth.uid() = user_a or auth.uid() = user_b);

create or replace function public.are_friends(a uuid, b uuid)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.friendships where user_a = least(a, b) and user_b = greatest(a, b));
$$;

drop policy if exists "read own or friend profile" on public.profiles;
create policy "read own or friend profile" on public.profiles for select
  using (user_id = auth.uid() or public.are_friends(auth.uid(), user_id));

-- ---------- Yêu cầu chia tiền / báo thanh toán ----------
create table if not exists public.share_requests (
  id text primary key,
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('split', 'settle')),
  payload jsonb not null check (octet_length(payload::text) < 4000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index if not exists share_requests_to_idx on public.share_requests (to_user, updated_at);
create index if not exists share_requests_from_idx on public.share_requests (from_user, updated_at);
alter table public.share_requests enable row level security;

drop policy if exists "see own requests" on public.share_requests;
create policy "see own requests" on public.share_requests for select
  using (from_user = auth.uid() or to_user = auth.uid());

-- Chỉ được gửi cho bạn bè, và luôn bắt đầu ở trạng thái chờ. Không có chính sách sửa/xóa trực tiếp.
drop policy if exists "send request to friend" on public.share_requests;
create policy "send request to friend" on public.share_requests for insert
  with check (from_user = auth.uid() and status = 'pending' and public.are_friends(from_user, to_user));

-- ---------- Hàm (RPC) ----------
create or replace function public.ensure_profile(p_name text default '')
returns public.profiles language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.profiles;
  code text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into r from public.profiles where user_id = me;
  if not found then
    loop
      code := upper(substr(md5(random()::text || clock_timestamp()::text || me::text), 1, 8));
      exit when not exists (select 1 from public.profiles where invite_code = code);
    end loop;
    insert into public.profiles (user_id, display_name, invite_code)
      values (me, left(coalesce(nullif(btrim(p_name), ''), 'Tôi'), 40), code)
      returning * into r;
  elsif nullif(btrim(p_name), '') is not null and left(btrim(p_name), 40) <> r.display_name then
    update public.profiles set display_name = left(btrim(p_name), 40) where user_id = me returning * into r;
  end if;
  return r;
end $$;

create or replace function public.add_friend(p_code text)
returns table (friend_id uuid, friend_name text)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  f public.profiles;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into f from public.profiles where invite_code = upper(btrim(p_code));
  if not found then raise exception 'invalid code'; end if;
  if f.user_id = me then raise exception 'self'; end if;
  insert into public.friendships (user_a, user_b)
    values (least(me, f.user_id), greatest(me, f.user_id)) on conflict do nothing;
  return query select f.user_id, f.display_name;
end $$;

create or replace function public.list_friends()
returns table (friend_id uuid, friend_name text, since timestamptz)
language sql security definer stable set search_path = public as $$
  select case when fs.user_a = auth.uid() then fs.user_b else fs.user_a end,
         p.display_name, fs.created_at
  from public.friendships fs
  join public.profiles p on p.user_id = case when fs.user_a = auth.uid() then fs.user_b else fs.user_a end
  where auth.uid() = fs.user_a or auth.uid() = fs.user_b;
$$;

create or replace function public.respond_request(p_id text, p_accept boolean)
returns text language plpgsql security definer set search_path = public as $$
declare s text;
begin
  update public.share_requests
     set status = case when p_accept then 'accepted' else 'rejected' end, updated_at = now()
   where id = p_id and to_user = auth.uid() and status = 'pending'
   returning status into s;
  if s is null then raise exception 'not pending'; end if;
  return s;
end $$;

create or replace function public.cancel_request(p_id text)
returns text language plpgsql security definer set search_path = public as $$
declare s text;
begin
  update public.share_requests set status = 'cancelled', updated_at = now()
   where id = p_id and from_user = auth.uid() and status = 'pending'
   returning status into s;
  if s is null then raise exception 'not pending'; end if;
  return s;
end $$;

-- Chỉ người dùng đã đăng nhập mới gọi được các hàm này.
revoke all on function public.ensure_profile(text), public.add_friend(text), public.list_friends(),
  public.respond_request(text, boolean), public.cancel_request(text), public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.ensure_profile(text), public.add_friend(text), public.list_friends(),
  public.respond_request(text, boolean), public.cancel_request(text), public.are_friends(uuid, uuid) to authenticated;
