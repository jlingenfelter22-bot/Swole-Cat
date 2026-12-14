-- Phase 04b disposable DB fixture ONLY; synthetic auth, no deployment.
begin;
set local role connected_fixture_owner;
alter table connected_identity_private.workout_lobbies add column mode text not null default 'prestart' check(mode in ('prestart','dropin'));
alter table connected_identity_private.workout_lobbies add column join_state text check(join_state in ('pending','joined','cancelled','declined'));
alter table connected_identity_private.workout_lobbies add column join_operation uuid;
create table connected_identity_private.promotion_cancellations(
 owner_id uuid not null references connected_identity_private.profiles(owner_id),
 operation_id uuid not null, primary key(owner_id,operation_id)
);
alter table connected_identity_private.promotion_cancellations enable row level security;
revoke all on connected_identity_private.promotion_cancellations from public,anon,authenticated;
create table connected_identity_private.join_cancellations(
 owner_id uuid not null references connected_identity_private.profiles(owner_id),
 lobby_id uuid not null references connected_identity_private.workout_lobbies(lobby_id),
 operation_id uuid not null, primary key(owner_id,lobby_id,operation_id)
);
alter table connected_identity_private.join_cancellations enable row level security;
revoke all on connected_identity_private.join_cancellations from public,anon,authenticated;

-- A pending invitation reserves its recipient only while it can be
-- accepted. A declined/expired invite or departed participant must not
-- prevent that person from training with somebody else. The host's own
-- unresolved membership still occupies the host until terminal cleanup.
create or replace function connected_identity_private.lobby_occupies(l connected_identity_private.workout_lobbies,a uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select a in(l.host_id,l.guest_id) and connected_identity_private.lobby_access(l)
 and case when l.mode='prestart' then
  (l.status<>'started' or exists(select 1 from connected_fixture_private.sessions s where s.session_id=l.lobby_id::text and s.status='active'))
 else exists(select 1 from connected_fixture_private.sessions s where s.session_id=l.lobby_id::text and s.status='active')
 and (
  exists(select 1 from connected_fixture_private.members m where m.session_id=l.lobby_id::text and m.owner_id=a and m.status in('active','finished') and not m.departed)
  or (a=l.guest_id and l.join_state='pending' and l.expires_at>clock_timestamp()
   and exists(select 1 from connected_fixture_private.members h where h.session_id=l.lobby_id::text and h.owner_id=l.host_id and h.status='active' and not h.departed))
 )
 end
$$;

-- Only actually joined members receive session snapshots. Pending drop-in
-- guests see an invite, not a session or the host's plan.
create or replace function connected_fixture_private.can_read(p_session text,p_actor uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare l connected_identity_private.workout_lobbies%rowtype;
begin
 select * into l from connected_identity_private.workout_lobbies where lobby_id::text=p_session;
 if not found then return connected_fixture_private.legacy_can_read(p_session,p_actor); end if;
 return l.status='started' and p_actor in(l.host_id,l.guest_id)
 and connected_identity_private.lobby_access(l)
 and (l.mode='prestart' or p_actor=l.host_id or l.join_state='joined')
 and exists(select 1 from connected_fixture_private.members m where m.session_id=p_session and m.owner_id=p_actor and m.status in('active','finished') and not m.departed);
end $$;
-- Separate projection for drop-in invitations, so old prestart controller
-- never misinterprets a pending invitation as an already joined workout.
create or replace function connected_identity_api.workout_lobbies()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if a is null or not connected_identity_private.social_active(a) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.lobby_json(l,a) order by l.expires_at),'[]'::jsonb) into result
 from connected_identity_private.workout_lobbies l where a in(l.host_id,l.guest_id) and l.mode='prestart'
 and connected_identity_private.lobby_access(l)
 and (l.status<>'started' or exists(select 1 from connected_fixture_private.sessions s where s.session_id=l.lobby_id::text and s.status='active'));
 return result;
end $$;
create function connected_identity_api.promote_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype; s connected_fixture_private.sessions%rowtype; m connected_fixture_private.members%rowtype; r jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null or p_operation is null or not connected_identity_private.social_active(a) then raise exception 'access denied' using errcode='42501'; end if;
 if exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=a and operation_id=p_operation) then raise exception 'operation cancelled' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=a and operation_id=p_operation;
 if found then
  if l.mode<>'dropin' or l.slots is distinct from p_slots or not exists(select 1 from connected_identity_private.profiles where owner_id=l.guest_id and public_id=p_peer) then raise exception 'operation reused' using errcode='22023'; end if;
  if not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 else
  -- Reuse validated friend/plan/one-active-lobby checks and operation key.
  r:=connected_identity_api.invite_workout(p_peer,p_operation,p_slots);
  select * into strict l from connected_identity_private.workout_lobbies where lobby_id=(r->>'lobbyId')::uuid;
  insert into connected_fixture_private.accounts(owner_id,eligible) values(l.host_id,true),(l.guest_id,true)
   on conflict(owner_id) do update set eligible=true;
  insert into connected_fixture_private.sessions(session_id,host_id,status,slots) values(l.lobby_id::text,a,'active',l.slots);
  insert into connected_fixture_private.members(session_id,owner_id,participant_id,workout_id,role,status)
   values(l.lobby_id::text,a,gen_random_uuid()::text,gen_random_uuid()::text,'host','active');
  update connected_identity_private.workout_lobbies set mode='dropin',status='started',join_state='pending',revision=revision+1 where lobby_id=l.lobby_id returning * into l;
 end if;
 select * into strict s from connected_fixture_private.sessions where session_id=l.lobby_id::text for update;
 select * into strict m from connected_fixture_private.members where session_id=s.session_id and owner_id=a;
 if s.status<>'active' or m.status<>'active' or l.join_state in ('cancelled','declined') or (l.join_state='pending' and l.expires_at<=clock_timestamp()) then raise exception 'access denied' using errcode='42501'; end if;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'sessionId',s.session_id,'participantId',m.participant_id,'remoteWorkoutId',m.workout_id,'role',m.role,'status',m.status,'revision',s.revision,'planRevision',s.plan_revision,'slots',s.slots);
end $$;
create function connected_identity_api.dropin_invites()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if a is null or not connected_identity_private.social_active(a) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.lobby_json(l,a)||jsonb_build_object('joinState',l.join_state) order by l.expires_at),'[]'::jsonb) into result
 from connected_identity_private.workout_lobbies l join connected_fixture_private.sessions s on s.session_id=l.lobby_id::text
 where a in(l.host_id,l.guest_id) and l.mode='dropin' and connected_identity_private.lobby_access(l) and s.status='active'
 and ((l.join_state='joined' and exists(select 1 from connected_fixture_private.members m where m.session_id=s.session_id and m.owner_id=a and m.status in ('active','finished') and not m.departed)) or (l.join_state='pending' and l.expires_at>clock_timestamp() and exists(select 1 from connected_fixture_private.members h where h.session_id=s.session_id and h.owner_id=l.host_id and h.status='active')));
 return result;
end $$;
create function connected_identity_api.join_dropin(p_lobby uuid,p_revision bigint,p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype; s connected_fixture_private.sessions%rowtype; m connected_fixture_private.members%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null or p_operation is null then raise exception 'access denied' using errcode='42501'; end if;
 if exists(select 1 from connected_identity_private.join_cancellations where owner_id=a and lobby_id=p_lobby and operation_id=p_operation) then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and guest_id=a and mode='dropin' for update;
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_fixture_private.sessions where session_id=l.lobby_id::text for update;
 if s.status<>'active' then raise exception 'access denied' using errcode='42501'; end if;
 if l.join_state='joined' and l.join_operation=p_operation and p_revision=l.revision-1 then
  select * into m from connected_fixture_private.members where session_id=s.session_id and owner_id=a and status='active';
  if not found then raise exception 'access denied' using errcode='42501'; end if;
  return jsonb_build_object('sessionId',s.session_id,'participantId',m.participant_id,'remoteWorkoutId',m.workout_id);
 end if;
 if l.join_state<>'pending' or l.expires_at<=clock_timestamp() or not exists(select 1 from connected_fixture_private.members h where h.session_id=s.session_id and h.owner_id=l.host_id and h.status='active') then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='40001'; end if;
 insert into connected_fixture_private.members(session_id,owner_id,participant_id,workout_id,role,status,authority_revision)
 values(s.session_id,a,gen_random_uuid()::text,gen_random_uuid()::text,'participant','active',s.revision+1) returning * into m;
 update connected_fixture_private.sessions set revision=revision+1 where session_id=s.session_id;
 insert into connected_fixture_private.events values(s.session_id,s.revision+1,a,'join_dropin');
 update connected_identity_private.workout_lobbies set join_state='joined',join_operation=p_operation,revision=revision+1 where lobby_id=p_lobby;
 return jsonb_build_object('sessionId',s.session_id,'participantId',m.participant_id,'remoteWorkoutId',m.workout_id);
end $$;
-- Cancel even before delayed creation. Never cancel a joined session using
-- this endpoint; existing membership/finish lifecycle must be used instead.
create function connected_identity_api.cancel_promotion(p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null or p_operation is null or not exists(select 1 from connected_identity_private.profiles where owner_id=a) then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=a and operation_id=p_operation for update;
 if found then
  if l.mode<>'dropin' or l.join_state='joined' then raise exception 'access denied' using errcode='42501'; end if;
  update connected_identity_private.workout_lobbies set join_state='cancelled',status='cancelled',revision=revision+1 where lobby_id=l.lobby_id and status<>'cancelled';
  update connected_fixture_private.sessions set status='closed',revision=revision+1,topic_generation=topic_generation+1 where session_id=l.lobby_id::text and status='active';
 end if;
 insert into connected_identity_private.promotion_cancellations values(a,p_operation) on conflict do nothing;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'terminal',true);
end $$;
create function connected_identity_api.decline_dropin(p_lobby uuid,p_revision bigint)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and guest_id=a and mode='dropin' for update;
 if not found or l.join_state<>'pending' then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='40001'; end if;
 update connected_identity_private.workout_lobbies set join_state='declined',revision=revision+1 where lobby_id=p_lobby;
 return true;
end $$;
-- Own operation status only. No peer identity, plan or private data.
-- Unknown is not cancellation proof and cannot unblock a local journal.
create function connected_identity_api.promotion_status(p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype; found_lobby boolean; st text;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if a is null or p_operation is null or not exists(select 1 from connected_identity_private.profiles where owner_id=a) then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=a and operation_id=p_operation and mode='dropin';
 found_lobby:=found;
 if exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=a and operation_id=p_operation) then st:='cancelled';
 elsif not found_lobby then st:='unknown';
 elsif l.join_state='joined' then st:='joined';
 elsif l.status='revoked' or not connected_identity_private.lobby_access(l) then st:='unavailable';
 elsif l.join_state='declined' then st:='declined';
 elsif l.expires_at<=clock_timestamp() then st:='expired';
 elsif not exists(select 1 from connected_fixture_private.sessions s join connected_fixture_private.members m on m.session_id=s.session_id and m.owner_id=a where s.session_id=l.lobby_id::text and s.status='active' and m.status='active') then st:='ended';
 else st:='pending';
 end if;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'sessionId',case when found_lobby then l.lobby_id else null end,'status',st);
end $$;
revoke all on function connected_identity_api.promotion_status(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.promotion_status(uuid) to authenticated;
-- Read-only, same-revision participation projection. The existing
-- snapshot authorization/locks apply; no peer account, workout or reason
-- for loss of access is disclosed. This is not a terminal cleanup proof.
create function connected_identity_api.participation_snapshot(p_session text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); snap jsonb; l connected_identity_private.workout_lobbies%rowtype; peer connected_fixture_private.members%rowtype; st text;
begin
 snap:=connected_fixture_api.snapshot(p_session);
 select * into l from connected_identity_private.workout_lobbies where lobby_id::text=p_session and mode='dropin';
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 select * into peer from connected_fixture_private.members where session_id=p_session and owner_id=case when l.host_id=a then l.guest_id else l.host_id end;
 if found then
  if peer.departed then st:='left';
  elsif peer.status='removed' then st:='removed';
  else st:=peer.status;
  end if;
 elsif l.join_state='joined' then raise exception 'inconsistent membership' using errcode='55000';
 elsif l.join_state='declined' then st:='declined';
 elsif l.join_state='cancelled' then st:='ended';
 elsif snap->>'status'='closed' or snap->'viewer'->>'status'<>'active' then st:='ended';
 elsif l.expires_at<=clock_timestamp() then st:='expired';
 else st:='pending';
 end if;
 return jsonb_build_object('sessionId',p_session,'revision',snap->'revision','planRevision',snap->'planRevision','status',snap->'status','selfParticipantId',snap->'viewer'->'participantId','roster',snap->'roster','peerStatus',st);
end $$;
revoke all on function connected_identity_api.participation_snapshot(text) from public,anon,authenticated;
grant execute on function connected_identity_api.participation_snapshot(text) to authenticated;
-- Self-service departure is deliberately narrower than ordinary session
-- access. A revoked/expired member may still end their own participation.
-- Membership identity is immutable and terminal status is monotonic, so
-- replay of the same self identity cannot leave a different workout.
create function connected_identity_api.leave_session(p_session text,p_participant text,p_workout text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); s connected_fixture_private.sessions%rowtype; m connected_fixture_private.members%rowtype; next_revision bigint;
begin
 if a is null or p_session is null or p_participant is null or p_workout is null or length(p_session)>180 or length(p_participant)>180 or length(p_workout)>180 then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 -- Scope to real drop-in membership; no lookup of another user's data.
 select * into m from connected_fixture_private.members where session_id=p_session and owner_id=a and participant_id=p_participant and workout_id=p_workout;
 if not found or not exists(select 1 from connected_identity_private.workout_lobbies l where l.lobby_id::text=p_session and l.mode='dropin') then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_fixture_private.sessions where session_id=p_session for update;
 if m.status='active' or (m.status='finished' and not m.departed) then
  next_revision:=s.revision+1;
  update connected_fixture_private.members set status=case when status='active' then 'removed' else status end,departed=true,authority_revision=next_revision where session_id=p_session and owner_id=a;
  if m.status='active' then m.status:='removed'; end if;
  insert into connected_fixture_private.events values(p_session,next_revision,a,'leave_self');
  update connected_fixture_private.sessions set revision=next_revision,topic_generation=topic_generation+1,
   status=case when not exists(select 1 from connected_fixture_private.members where session_id=p_session and status='active') then 'closed' else status end
   where session_id=p_session;
 elsif s.status='active' and not exists(select 1 from connected_fixture_private.members where session_id=p_session and status='active') then
  -- A previously finished/removed member may release an orphaned
  -- session if every member is terminal. No other member is modified.
  next_revision:=s.revision+1;
  update connected_fixture_private.sessions set status='closed',revision=next_revision,topic_generation=topic_generation+1 where session_id=p_session;
  insert into connected_fixture_private.events values(p_session,next_revision,a,'close_terminal');
 end if;
 return jsonb_build_object('ownerId',a,'sessionId',p_session,'participantId',m.participant_id,'remoteWorkoutId',m.workout_id,'status',m.status);
end $$;
-- Release precisely one saved recipient join operation, including when
-- the acceptance receipt was lost or the join never reached the server.
-- The graph fence serializes this with join_dropin and membership changes.
-- Never cancel the host or a different accepted join operation.
create function connected_identity_api.cancel_join(p_lobby uuid,p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype; m connected_fixture_private.members%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null or p_lobby is null or p_operation is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and guest_id=a and mode='dropin' for update;
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 if not exists(select 1 from connected_identity_private.join_cancellations where owner_id=a and lobby_id=p_lobby and operation_id=p_operation) then
  if l.join_state='joined' and l.join_operation=p_operation then
   select * into m from connected_fixture_private.members where session_id=l.lobby_id::text and owner_id=a;
   if not found then raise exception 'access denied' using errcode='42501'; end if;
   perform connected_identity_api.leave_session(m.session_id,m.participant_id,m.workout_id);
  elsif l.join_state='joined' then
   -- Another join won. Never release that membership using this key.
   raise exception 'access denied' using errcode='42501';
  end if;
  insert into connected_identity_private.join_cancellations values(a,p_lobby,p_operation);
 end if;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'sessionId',p_lobby,'terminal',true);
end $$;
revoke all on function connected_identity_api.cancel_join(uuid,uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.cancel_join(uuid,uuid) to authenticated;
revoke all on function connected_identity_api.leave_session(text,text,text) from public,anon,authenticated;
grant execute on function connected_identity_api.leave_session(text,text,text) to authenticated;
revoke all on function connected_identity_api.promote_workout(uuid,uuid,jsonb),connected_identity_api.dropin_invites(),connected_identity_api.join_dropin(uuid,bigint,uuid),connected_identity_api.cancel_promotion(uuid),connected_identity_api.decline_dropin(uuid,bigint) from public,anon,authenticated;
grant execute on function connected_identity_api.promote_workout(uuid,uuid,jsonb),connected_identity_api.dropin_invites(),connected_identity_api.join_dropin(uuid,bigint,uuid),connected_identity_api.cancel_promotion(uuid),connected_identity_api.decline_dropin(uuid,bigint) to authenticated;
commit;
