-- Review-only D162 host launch, dependent on D161. No personal workout writes.
begin;
alter table connected_identity_private.workout_lobbies drop constraint workout_lobbies_status_check;
alter table connected_identity_private.workout_lobbies add constraint workout_lobbies_status_check
 check(status in ('pending','accepted','declined','cancelled','revoked','started'));
create table connected_identity_private.workout_sessions(
 session_id uuid primary key references connected_identity_private.workout_lobbies(lobby_id) on delete cascade,
 status text not null check(status in ('active','revoked')),
 revision bigint not null default 1 check(revision between 1 and 9007199254740990),
 plan_revision bigint not null default 1 check(plan_revision between 1 and revision),
 start_lobby_revision bigint not null check(start_lobby_revision>0),
 slots jsonb not null,
 started_at timestamptz not null,
 expires_at timestamptz not null check(expires_at>started_at and expires_at<=started_at+interval '6 hours')
);
create table connected_identity_private.workout_members(
 session_id uuid not null references connected_identity_private.workout_sessions(session_id) on delete cascade,
 owner_id uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 participant_id uuid not null unique default gen_random_uuid(),
 association_id uuid not null unique default gen_random_uuid(),
 role text not null check(role in('host','participant')),
 status text not null default 'active' check(status='active'),
 authority_revision bigint not null default 1 check(authority_revision>0),
 primary key(session_id,owner_id),unique(session_id,role)
);
create index workout_members_owner_idx on connected_identity_private.workout_members(owner_id);
alter table connected_identity_private.workout_sessions enable row level security;
alter table connected_identity_private.workout_members enable row level security;
revoke all on connected_identity_private.workout_sessions,connected_identity_private.workout_members from public,anon,authenticated;

create or replace function connected_identity_private.lobby_access(l connected_identity_private.workout_lobbies)
returns boolean language sql volatile security invoker set search_path='' as $lobby$
 select connected_identity_private.workout_invite_friendship(l.host_id,l.guest_id) is not distinct from l.friendship_id
 and ((l.status in ('pending','accepted') and l.expires_at>clock_timestamp())
 or (l.status='started' and exists(select 1 from connected_identity_private.workout_sessions s
  where s.session_id=l.lobby_id and s.status='active' and s.expires_at>clock_timestamp())))
$lobby$;
create or replace function connected_identity_private.revoke_prestart_friend()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if old.status<>'accepted' or (new.status='accepted' and new.request_id=old.request_id) then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where friendship_id=old.request_id and status in ('pending','accepted','started');
 return null;
end $lobby$;
create or replace function connected_identity_private.revoke_prestart_profile()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if old.opted_in and not new.opted_in then
  update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
  where new.owner_id in(host_id,guest_id) and status in ('pending','accepted','started');
 end if;
 return null;
end $lobby$;
create or replace function connected_identity_private.revoke_prestart_access()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if new.enabled and old.enabled and old.valid_until>clock_timestamp()
    and new.valid_until>=old.valid_until then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where old.owner_id in(host_id,guest_id) and status in ('pending','accepted','started');
 return null;
end $lobby$;
create or replace function connected_identity_private.revoke_prestart_rollout()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if new.enabled and old.enabled and new.expected_issuer is not distinct from old.expected_issuer then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where status in ('pending','accepted','started');
 return null;
end $lobby$;
create function connected_identity_private.revoke_started_session()
returns trigger language plpgsql security definer set search_path='' as $launch$
begin
 if old.status='started' and new.status='revoked' then
  update connected_identity_private.workout_sessions set status='revoked',revision=revision+1
  where session_id=new.lobby_id and status='active';
 end if;
 return null;
end $launch$;
create trigger revoke_started_session after update of status on connected_identity_private.workout_lobbies
 for each row execute function connected_identity_private.revoke_started_session();

create function connected_identity_private.start_workout(p_lobby uuid,p_revision bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $launch$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
 s connected_identity_private.workout_sessions%rowtype; now_at timestamptz; deadline timestamptz;
begin
 actor:=connected_identity_private.social_write_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and host_id=actor;
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 if l.status='started' then
  select * into strict s from connected_identity_private.workout_sessions where session_id=l.lobby_id;
  if p_revision is distinct from s.start_lobby_revision then raise exception 'stale revision' using errcode='PT409'; end if;
  return jsonb_build_object('sessionId',s.session_id,'status','started');
 end if;
 if l.status<>'accepted' then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='PT409'; end if;
 perform connected_identity_private.validate_workout_plan(l.slots);
 now_at:=clock_timestamp();
 select least(now_at+interval '6 hours',min(e.valid_until),min(t.valid_until)) into deadline
 from connected_identity_private.entitlements e join connected_identity_private.tester_allowlist t using(owner_id)
 where e.owner_id in(l.host_id,l.guest_id);
 if deadline is null or deadline<=now_at or l.expires_at<=now_at then raise exception 'access denied' using errcode='42501'; end if;
 insert into connected_identity_private.workout_sessions(session_id,status,start_lobby_revision,slots,started_at,expires_at)
 values(l.lobby_id,'active',l.revision,l.slots,now_at,deadline);
 insert into connected_identity_private.workout_members(session_id,owner_id,role)
 values(l.lobby_id,l.host_id,'host'),(l.lobby_id,l.guest_id,'participant');
 update connected_identity_private.workout_lobbies set status='started',revision=revision+1,changed_at=now_at where lobby_id=l.lobby_id;
 return jsonb_build_object('sessionId',l.lobby_id,'status','started');
end $launch$;
create function connected_identity_private.workout_snapshot(p_session uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $launch$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
 s connected_identity_private.workout_sessions%rowtype; m connected_identity_private.workout_members%rowtype;
begin
 actor:=connected_identity_private.social_read_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_session and actor in(host_id,guest_id);
 if not found or l.status<>'started' or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 select * into m from connected_identity_private.workout_members where session_id=p_session and owner_id=actor;
 if not found or s.status<>'active' or s.expires_at<=clock_timestamp() then raise exception 'access denied' using errcode='42501'; end if;
 return jsonb_build_object('sessionId',s.session_id,'revision',s.revision,'planRevision',s.plan_revision,
 'status',s.status,'slots',s.slots,'viewer',jsonb_build_object('participantId',m.participant_id,
 'workoutId',m.association_id,'role',m.role,'status',m.status,'authorityRevision',m.authority_revision));
end $launch$;
revoke all on function connected_identity_private.revoke_started_session(),
 connected_identity_private.start_workout(uuid,bigint),connected_identity_private.workout_snapshot(uuid)
 from public,anon,authenticated;
create function connected_identity_api.start_workout(p_lobby uuid,p_revision bigint)
returns jsonb language sql volatile security invoker set search_path='' as $launch$ select connected_identity_private.start_workout(p_lobby,p_revision) $launch$;
create function connected_identity_api.workout_snapshot(p_session uuid)
returns jsonb language sql volatile security invoker set search_path='' as $launch$ select connected_identity_private.workout_snapshot(p_session) $launch$;
revoke all on function connected_identity_api.start_workout(uuid,bigint),connected_identity_api.workout_snapshot(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.start_workout(uuid,bigint),connected_identity_api.workout_snapshot(uuid),
 connected_identity_private.start_workout(uuid,bigint),connected_identity_private.workout_snapshot(uuid) to authenticated;
commit;
