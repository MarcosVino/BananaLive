-- 1) Configuração por servidor: exigir aprovação do dono nos links de convite (ligado por padrão)
alter table public.servers
  add column if not exists require_approval boolean not null default true;

-- 2) Pedidos de entrada por link
create table if not exists public.server_join_requests (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references public.servers(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  requester_nickname text not null default 'Macaco',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  constraint server_join_requests_unique unique (server_id, requester_id)
);

create index if not exists idx_server_join_requests_server_status
  on public.server_join_requests (server_id, status, requested_at desc);

create index if not exists idx_server_join_requests_requester
  on public.server_join_requests (requester_id, status);

alter table public.server_join_requests enable row level security;

revoke all on table public.server_join_requests from anon, public;
grant select, update, delete on table public.server_join_requests to authenticated;

drop policy if exists server_join_requests_select_owner_or_requester on public.server_join_requests;
create policy server_join_requests_select_owner_or_requester
  on public.server_join_requests
  for select
  to authenticated
  using (
    requester_id = (select auth.uid())
    or private.is_server_owner(server_id)
  );

drop policy if exists server_join_requests_update_owner on public.server_join_requests;
create policy server_join_requests_update_owner
  on public.server_join_requests
  for update
  to authenticated
  using (private.is_server_owner(server_id))
  with check (private.is_server_owner(server_id));

drop policy if exists server_join_requests_delete_requester_or_owner on public.server_join_requests;
create policy server_join_requests_delete_requester_or_owner
  on public.server_join_requests
  for delete
  to authenticated
  using (
    (requester_id = (select auth.uid()) and status in ('pending', 'rejected'))
    or private.is_server_owner(server_id)
  );

alter table public.server_join_requests replica identity full;
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'server_join_requests'
  ) then
    alter publication supabase_realtime add table public.server_join_requests;
  end if;
end $$;

-- 3) Atualiza criação de servidor para retornar require_approval
create or replace function public.create_server_with_channels(p_name text, p_accent_color text default '#f5c842')
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_clean_name text := btrim(coalesce(p_name, ''));
  v_color text := coalesce(nullif(btrim(p_accent_color), ''), '#f5c842');
  v_server_id uuid;
  v_invite text;
  v_prefix text;
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.';
  end if;
  if char_length(v_clean_name) < 2 or char_length(v_clean_name) > 40 then
    raise exception 'Nome do servidor precisa ter entre 2 e 40 caracteres.';
  end if;

  v_invite := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_prefix := 'srv-' || lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

  insert into public.servers (name, accent_color, invite_code, owner_id, require_approval)
  values (v_clean_name, v_color, v_invite, v_uid, true)
  returning id into v_server_id;

  insert into public.server_members (server_id, user_id, role)
  values (v_server_id, v_uid, 'owner');

  insert into public.server_channels (server_id, name, channel_kind, room_code, position, created_by)
  values
    (v_server_id, 'Sala Principal', 'stream', v_prefix || '-geral', 0, v_uid),
    (v_server_id, 'Jogos', 'game', v_prefix || '-jogos', 1, v_uid),
    (v_server_id, 'Cinema', 'movie', v_prefix || '-cinema', 2, v_uid);

  return jsonb_build_object(
    'id', v_server_id,
    'name', v_clean_name,
    'accent_color', v_color,
    'invite_code', v_invite,
    'require_approval', true
  );
end;
$function$;

-- 4) Solicitar entrada no servidor pelo link de convite
create or replace function public.request_server_join(p_invite_code text, p_nickname text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_code text := upper(btrim(coalesce(p_invite_code, '')));
  v_srv record;
  v_is_member boolean := false;
  v_nick text;
  v_existing record;
  v_req_id uuid;
begin
  if v_uid is null then
    raise exception 'Entre ou crie sua conta para pedir entrada neste servidor.';
  end if;
  if v_code = '' then
    raise exception 'Link ou código de convite vazio.';
  end if;

  select id, name, accent_color, invite_code, owner_id, require_approval
    into v_srv
  from public.servers
  where upper(invite_code) = v_code
  limit 1;

  if not found then
    raise exception 'Nenhum servidor encontrado com esse link.';
  end if;

  select exists (
    select 1
    from public.server_members sm
    where sm.server_id = v_srv.id
      and sm.user_id = v_uid
  ) into v_is_member;

  if v_srv.owner_id = v_uid and not v_is_member then
    insert into public.server_members (server_id, user_id, role)
    values (v_srv.id, v_uid, 'owner')
    on conflict (server_id, user_id) do nothing;
    v_is_member := true;
  end if;

  if v_is_member then
    return jsonb_build_object(
      'status', 'already_member',
      'server_id', v_srv.id,
      'server_name', v_srv.name,
      'accent_color', v_srv.accent_color
    );
  end if;

  if not v_srv.require_approval then
    insert into public.server_members (server_id, user_id, role)
    values (v_srv.id, v_uid, 'member')
    on conflict (server_id, user_id) do nothing;

    delete from public.server_join_requests
    where server_id = v_srv.id and requester_id = v_uid;

    return jsonb_build_object(
      'status', 'joined',
      'server_id', v_srv.id,
      'server_name', v_srv.name,
      'accent_color', v_srv.accent_color
    );
  end if;

  v_nick := coalesce(
    nullif(left(btrim(coalesce(p_nickname, '')), 40), ''),
    (select nullif(left(btrim(nickname), 40), '') from public.profiles where id = v_uid),
    'Macaco'
  );

  if nullif(btrim(coalesce(p_nickname, '')), '') is not null then
    insert into public.profiles (id, nickname, updated_at)
    values (v_uid, v_nick, now())
    on conflict (id) do update
      set nickname = coalesce(nullif(btrim(public.profiles.nickname), ''), excluded.nickname);
  end if;

  select id, status, resolved_at
    into v_existing
  from public.server_join_requests
  where server_id = v_srv.id and requester_id = v_uid;

  if found and v_existing.status = 'rejected' and v_existing.resolved_at > now() - interval '60 seconds' then
    return jsonb_build_object(
      'status', 'rejected',
      'server_id', v_srv.id,
      'server_name', v_srv.name,
      'accent_color', v_srv.accent_color,
      'request_id', v_existing.id
    );
  end if;

  insert into public.server_join_requests (
    server_id, requester_id, requester_nickname, status, requested_at, resolved_at, resolved_by
  )
  values (v_srv.id, v_uid, v_nick, 'pending', now(), null, null)
  on conflict (server_id, requester_id) do update
    set requester_nickname = excluded.requester_nickname,
        status = 'pending',
        requested_at = now(),
        resolved_at = null,
        resolved_by = null
  returning id into v_req_id;

  return jsonb_build_object(
    'status', 'pending',
    'server_id', v_srv.id,
    'server_name', v_srv.name,
    'accent_color', v_srv.accent_color,
    'request_id', v_req_id
  );
end;
$function$;

-- 5) Trava RPC antiga para versões antigas não pularem a aprovação do dono
create or replace function public.join_server_by_invite(p_invite_code text)
returns jsonb
language plpgsql
security invoker
set search_path to ''
as $function$
declare
  v_res jsonb;
begin
  v_res := public.request_server_join(p_invite_code, null);
  if (v_res ->> 'status') in ('already_member', 'joined') then
    return jsonb_build_object(
      'id', (v_res ->> 'server_id')::uuid,
      'name', v_res ->> 'server_name'
    );
  end if;
  if (v_res ->> 'status') = 'rejected' then
    raise exception 'Sua entrada neste servidor foi recusada pelo dono.';
  end if;
  raise exception 'Pedido enviado! Aguarde o dono aprovar sua entrada (atualize o app para acompanhar ao vivo).';
end;
$function$;

-- 6) Dono aprova ou recusa entrada
create or replace function public.resolve_server_join_request(p_request_id uuid, p_approve boolean)
returns jsonb
language plpgsql
security invoker
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_req record;
  v_next_status text := case when coalesce(p_approve, false) then 'approved' else 'rejected' end;
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.';
  end if;

  select r.id, r.server_id, r.requester_id, s.owner_id
    into v_req
  from public.server_join_requests r
  join public.servers s on s.id = r.server_id
  where r.id = p_request_id;

  if not found then
    raise exception 'Pedido não encontrado.';
  end if;
  if v_req.owner_id <> v_uid then
    raise exception 'Apenas o dono do servidor pode aprovar ou recusar entradas.';
  end if;

  update public.server_join_requests
  set status = v_next_status,
      resolved_at = now(),
      resolved_by = v_uid
  where id = p_request_id;

  if v_next_status = 'approved' then
    insert into public.server_members (server_id, user_id, role)
    values (v_req.server_id, v_req.requester_id, 'member')
    on conflict (server_id, user_id) do nothing;
  end if;

  return jsonb_build_object(
    'request_id', p_request_id,
    'server_id', v_req.server_id,
    'status', v_next_status
  );
end;
$function$;

-- 7) Listar pedidos pendentes para o dono
create or replace function public.list_pending_join_requests(p_server_id uuid default null)
returns table(
  id uuid,
  server_id uuid,
  server_name text,
  accent_color text,
  requester_id uuid,
  requester_nickname text,
  requested_at timestamptz
)
language plpgsql
stable
security invoker
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return;
  end if;

  return query
  select
    r.id,
    r.server_id,
    s.name as server_name,
    s.accent_color,
    r.requester_id,
    coalesce(nullif(btrim(r.requester_nickname), ''), 'Macaco') as requester_nickname,
    r.requested_at
  from public.server_join_requests r
  join public.servers s on s.id = r.server_id
  where s.owner_id = v_uid
    and r.status = 'pending'
    and (p_server_id is null or r.server_id = p_server_id)
  order by r.requested_at desc;
end;
$function$;

-- 8) Listar meus pedidos enviados (para tela de espera)
create or replace function public.list_my_join_requests()
returns table(
  id uuid,
  server_id uuid,
  server_name text,
  accent_color text,
  status text,
  requested_at timestamptz,
  resolved_at timestamptz
)
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return;
  end if;

  return query
  select
    r.id,
    r.server_id,
    s.name as server_name,
    s.accent_color,
    r.status,
    r.requested_at,
    r.resolved_at
  from public.server_join_requests r
  join public.servers s on s.id = r.server_id
  where r.requester_id = v_uid
    and r.status in ('pending', 'rejected')
    and (r.status = 'pending' or r.resolved_at > now() - interval '15 minutes')
    and not exists (
      select 1 from public.server_members sm
      where sm.server_id = r.server_id and sm.user_id = v_uid
    )
  order by r.requested_at desc;
end;
$function$;

-- 9) Cancelar meu pedido
create or replace function public.cancel_my_join_request(p_request_id uuid)
returns void
language plpgsql
security invoker
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return;
  end if;
  delete from public.server_join_requests
  where id = p_request_id
    and requester_id = v_uid;
end;
$function$;

-- 10) Dono ligar/desligar aprovação ou gerar novo link
create or replace function public.toggle_server_approval(p_server_id uuid, p_require boolean)
returns boolean
language plpgsql
security invoker
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_next boolean := coalesce(p_require, true);
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.';
  end if;
  update public.servers
  set require_approval = v_next
  where id = p_server_id and owner_id = v_uid;

  if not found then
    raise exception 'Apenas o dono pode alterar esta configuração.';
  end if;
  return v_next;
end;
$function$;

create or replace function public.regenerate_server_invite(p_server_id uuid)
returns text
language plpgsql
security invoker
set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_next text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
begin
  if v_uid is null then
    raise exception 'Usuário não autenticado.';
  end if;
  update public.servers
  set invite_code = v_next
  where id = p_server_id and owner_id = v_uid;

  if not found then
    raise exception 'Apenas o dono pode gerar um novo link.';
  end if;
  return v_next;
end;
$function$;

revoke all on function public.create_server_with_channels(text, text) from public, anon;
grant execute on function public.create_server_with_channels(text, text) to authenticated;

revoke all on function public.join_server_by_invite(text) from public, anon;
grant execute on function public.join_server_by_invite(text) to authenticated;

revoke all on function public.request_server_join(text, text) from public, anon;
grant execute on function public.request_server_join(text, text) to authenticated;

revoke all on function public.resolve_server_join_request(uuid, boolean) from public, anon;
grant execute on function public.resolve_server_join_request(uuid, boolean) to authenticated;

revoke all on function public.list_pending_join_requests(uuid) from public, anon;
grant execute on function public.list_pending_join_requests(uuid) to authenticated;

revoke all on function public.list_my_join_requests() from public, anon;
grant execute on function public.list_my_join_requests() to authenticated;

revoke all on function public.cancel_my_join_request(uuid) from public, anon;
grant execute on function public.cancel_my_join_request(uuid) to authenticated;

revoke all on function public.toggle_server_approval(uuid, boolean) from public, anon;
grant execute on function public.toggle_server_approval(uuid, boolean) to authenticated;

revoke all on function public.regenerate_server_invite(uuid) from public, anon;
grant execute on function public.regenerate_server_invite(uuid) to authenticated;

notify pgrst, 'reload schema';
