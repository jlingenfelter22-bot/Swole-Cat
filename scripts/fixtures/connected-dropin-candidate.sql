-- D164 review-only drop-in promotion and recipient join.
begin;
alter table connected_identity_private.workout_lobbies add column mode text not null default 'prestart' check(mode in('prestart','dropin'));
alter table connected_identity_private.workout_lobbies add column join_state text check(join_state in('pending','joined','declined','cancelled'));
alter table connected_identity_private.workout_lobbies add column join_operation uuid;
alter table connected_identity_private.workout_lobbies add column join_revision bigint;
alter table connected_identity_private.workout_lobbies add constraint lobby_mode_consistent check(
 (mode='prestart' and join_state is null and join_operation is null and join_revision is null)
 or (mode='dropin' and join_state is not null and
 ((join_state='joined' and join_operation is not null and join_revision is not null) or
 (join_state<>'joined' and join_operation is null and join_revision is null))));
create table connected_identity_private.promotion_cancellations(
 owner_id uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 operation_id uuid not null, primary key(owner_id,operation_id)
);
alter table connected_identity_private.promotion_cancellations enable row level security;
revoke all on connected_identity_private.promotion_cancellations from public,anon,authenticated;

-- Shared graph access remains in lobby_access. Occupancy is per participant:
-- an unjoined guest is reserved only while the invite remains actionable.
create function connected_identity_private.dropin_pending(l connected_identity_private.workout_lobbies)
returns boolean language sql volatile security invoker set search_path='' as $drop$
 select l.mode='dropin' and l.status='started' and l.join_state='pending'
 and l.expires_at>clock_timestamp() and connected_identity_private.lobby_access(l)
 and exists(select 1 from connected_identity_private.workout_members m
 where m.session_id=l.lobby_id and m.owner_id=l.host_id and m.role='host' and m.status='active')
$drop$;
create function connected_identity_private.lobby_occupies(l connected_identity_private.workout_lobbies,a uuid)
returns boolean language sql volatile security invoker set search_path='' as $drop$
 select a in(l.host_id,l.guest_id) and connected_identity_private.lobby_access(l)
 and (l.mode='prestart' or exists(select 1 from connected_identity_private.workout_members m
 where m.session_id=l.lobby_id and m.owner_id=a) or (a=l.guest_id and connected_identity_private.dropin_pending(l)))
$drop$;
create or replace function connected_identity_private.invite_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; peer uuid; f uuid; l connected_identity_private.workout_lobbies%rowtype;
 now_at timestamptz; deadline timestamptz; day_no bigint; n integer;
begin
 actor:=connected_identity_private.social_write_actor();
 if p_operation is null then raise exception 'invalid operation' using errcode='22023'; end if;
 if exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=actor and operation_id=p_operation) then raise exception 'operation cancelled' using errcode='42501'; end if;
 perform connected_identity_private.validate_workout_plan(p_slots);
 select owner_id into peer from connected_identity_private.profiles where public_id=p_peer;
 f:=connected_identity_private.workout_invite_friendship(actor,peer);
 if f is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=actor and operation_id=p_operation;
 if found then
  if l.mode<>'prestart' or l.guest_id<>peer or l.slots is distinct from p_slots then raise exception 'operation reused' using errcode='22023'; end if;
  if not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
  return connected_identity_private.lobby_json(l,actor);
 end if;
 now_at:=clock_timestamp();
 if exists(select 1 from connected_identity_private.workout_lobbies x
   where connected_identity_private.lobby_occupies(x,actor) or connected_identity_private.lobby_occupies(x,peer))
 then raise exception 'invitation unavailable' using errcode='55000'; end if;
 if exists(select 1 from connected_identity_private.workout_lobbies x
   where ((x.host_id=actor and x.guest_id=peer) or (x.host_id=peer and x.guest_id=actor))
     and x.changed_at>now_at-interval '60 seconds')
 then raise exception 'try later' using errcode='54000'; end if;
 select least(now_at+interval '10 minutes',min(e.valid_until),min(t.valid_until)) into deadline
 from connected_identity_private.entitlements e join connected_identity_private.tester_allowlist t using(owner_id)
 where e.owner_id in(actor,peer);
 if deadline is null or deadline<=now_at then raise exception 'access denied' using errcode='42501'; end if;
 day_no:=floor(extract(epoch from now_at)/86400)::bigint;
 insert into connected_identity_private.workout_invite_budget as q(owner_id,day_bucket,used)
 values(actor,day_no,1) on conflict(owner_id) do update
 set day_bucket=excluded.day_bucket,used=case when q.day_bucket=excluded.day_bucket then q.used+1 else 1 end
 where q.day_bucket<>excluded.day_bucket or q.used<20 returning used into n;
 if not found then raise exception 'invitation limit' using errcode='54000'; end if;
 insert into connected_identity_private.workout_lobbies(host_id,guest_id,friendship_id,operation_id,slots,created_at,changed_at,expires_at)
 values(actor,peer,f,p_operation,p_slots,now_at,now_at,deadline) returning * into l;
 return connected_identity_private.lobby_json(l,actor);
end $lobby$;
create or replace function connected_identity_private.workout_lobbies()
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; result jsonb;
begin
 actor:=connected_identity_private.social_read_actor();
 if not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.lobby_json(l,actor) order by l.expires_at),'[]'::jsonb) into result
 from connected_identity_private.workout_lobbies l
 where l.mode='prestart' and connected_identity_private.lobby_occupies(l,actor);
 if jsonb_array_length(result)>1 then raise exception 'invitation limit' using errcode='54000'; end if;
 return result;
end $lobby$;
create or replace function connected_identity_private.preview_workout_invite(p_lobby uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
begin
 actor:=connected_identity_private.social_read_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and mode='prestart' and actor in(host_id,guest_id);
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 return jsonb_build_object('lobbyId',l.lobby_id,'revision',l.revision,'slots',l.slots);
end $lobby$;
create or replace function connected_identity_private.respond_workout(p_lobby uuid,p_revision bigint,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype; next_status text;
begin
 actor:=connected_identity_private.social_write_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and mode='prestart' and actor in(host_id,guest_id);
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 if p_action='accept' and actor=l.guest_id and l.status='pending' then next_status:='accepted';
 elsif p_action='decline' and actor=l.guest_id and l.status in ('pending','accepted') then next_status:='declined';
 elsif p_action='cancel' and actor=l.host_id and l.status in ('pending','accepted') then next_status:='cancelled';
 else raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='PT409'; end if;
 update connected_identity_private.workout_lobbies set status=next_status,revision=revision+1,changed_at=clock_timestamp()
 where lobby_id=p_lobby returning * into l;
 if next_status='accepted' then return connected_identity_private.lobby_json(l,actor); end if;
 return jsonb_build_object('status',next_status);
end $lobby$;
create or replace function connected_identity_private.start_workout(p_lobby uuid,p_revision bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $launch$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
 s connected_identity_private.workout_sessions%rowtype; now_at timestamptz; deadline timestamptz;
begin
 actor:=connected_identity_private.social_write_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and mode='prestart' and host_id=actor;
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
create function connected_identity_private.promote_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $drop$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
 s connected_identity_private.workout_sessions%rowtype; m connected_identity_private.workout_members%rowtype;
 receipt jsonb; now_at timestamptz; deadline timestamptz;
begin
 actor:=connected_identity_private.social_write_actor();
 if p_operation is null then raise exception 'invalid operation' using errcode='22023'; end if;
 if exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=actor and operation_id=p_operation)
 then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=actor and operation_id=p_operation;
 if found then
  if l.mode<>'dropin' or l.slots is distinct from p_slots or not exists(select 1 from connected_identity_private.profiles where owner_id=l.guest_id and public_id=p_peer)
  then raise exception 'operation reused' using errcode='22023'; end if;
  if not connected_identity_private.lobby_access(l) or l.join_state in('cancelled','declined') or
    (l.join_state='pending' and not connected_identity_private.dropin_pending(l))
  then raise exception 'access denied' using errcode='42501'; end if;
 else
  receipt:=connected_identity_private.invite_workout(p_peer,p_operation,p_slots);
  select * into strict l from connected_identity_private.workout_lobbies where lobby_id=(receipt->>'lobbyId')::uuid;
  now_at:=clock_timestamp();
  select least(now_at+interval '6 hours',min(e.valid_until),min(t.valid_until)) into deadline
  from connected_identity_private.entitlements e join connected_identity_private.tester_allowlist t using(owner_id)
  where e.owner_id in(l.host_id,l.guest_id);
  if deadline is null or deadline<=now_at or l.expires_at<=now_at then raise exception 'access denied' using errcode='42501'; end if;
  insert into connected_identity_private.workout_sessions(session_id,status,start_lobby_revision,slots,started_at,expires_at)
  values(l.lobby_id,'active',l.revision,l.slots,now_at,deadline);
  insert into connected_identity_private.workout_members(session_id,owner_id,role) values(l.lobby_id,actor,'host');
  update connected_identity_private.workout_lobbies set mode='dropin',status='started',join_state='pending',revision=revision+1,changed_at=now_at
  where lobby_id=l.lobby_id returning * into l;
 end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=l.lobby_id;
 select * into strict m from connected_identity_private.workout_members where session_id=s.session_id and owner_id=actor;
 if s.status<>'active' or m.status<>'active' then raise exception 'access denied' using errcode='42501'; end if;
 return jsonb_build_object('ownerId',actor,'operationId',p_operation,'sessionId',s.session_id,'participantId',m.participant_id,
 'remoteWorkoutId',m.association_id,'role',m.role,'status',m.status,'revision',s.revision,'planRevision',s.plan_revision,'slots',s.slots);
end $drop$;
create function connected_identity_private.dropin_invites()
returns jsonb language plpgsql volatile security definer set search_path='' as $drop$
declare actor uuid; result jsonb;
begin
 actor:=connected_identity_private.social_read_actor();
 if not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.lobby_json(l,actor)||jsonb_build_object('joinState',l.join_state) order by l.expires_at),'[]'::jsonb)
 into result from connected_identity_private.workout_lobbies l
 where l.mode='dropin' and connected_identity_private.lobby_occupies(l,actor);
 if jsonb_array_length(result)>1 then raise exception 'invitation limit' using errcode='54000'; end if;
 return result;
end $drop$;
create function connected_identity_private.join_dropin(p_lobby uuid,p_revision bigint,p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $drop$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype; s connected_identity_private.workout_sessions%rowtype;
 m connected_identity_private.workout_members%rowtype;
begin
 actor:=connected_identity_private.social_write_actor();
 if p_operation is null then raise exception 'invalid operation' using errcode='22023'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and guest_id=actor and mode='dropin';
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=l.lobby_id;
 if l.join_state='joined' then
  if l.join_operation is distinct from p_operation or l.join_revision is distinct from p_revision then raise exception 'access denied' using errcode='42501'; end if;
  select * into m from connected_identity_private.workout_members where session_id=s.session_id and owner_id=actor and status='active';
  if not found then raise exception 'access denied' using errcode='42501'; end if;
 else
  if not connected_identity_private.dropin_pending(l) then raise exception 'access denied' using errcode='42501'; end if;
  if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='PT409'; end if;
  if s.revision>=9997 then raise exception 'command capacity' using errcode='54000'; end if;
  perform connected_identity_private.validate_workout_plan(s.slots);
  insert into connected_identity_private.workout_members(session_id,owner_id,role,authority_revision)
  values(s.session_id,actor,'participant',s.revision+1) returning * into m;
  update connected_identity_private.workout_sessions set revision=revision+1 where session_id=s.session_id;
  update connected_identity_private.workout_lobbies set join_state='joined',join_operation=p_operation,join_revision=p_revision,revision=revision+1,changed_at=clock_timestamp()
  where lobby_id=p_lobby;
 end if;
 return jsonb_build_object('sessionId',s.session_id,'participantId',m.participant_id,'remoteWorkoutId',m.association_id);
end $drop$;
create function connected_identity_private.decline_dropin(p_lobby uuid,p_revision bigint)
returns boolean language plpgsql volatile security definer set search_path='' as $drop$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
begin
 actor:=connected_identity_private.social_write_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and guest_id=actor and mode='dropin';
 if not found or not connected_identity_private.dropin_pending(l) then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='PT409'; end if;
 update connected_identity_private.workout_lobbies set join_state='declined',revision=revision+1,changed_at=clock_timestamp() where lobby_id=p_lobby;
 return true;
end $drop$;
create function connected_identity_private.cancel_promotion(p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $drop$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
begin
 actor:=connected_identity_private.social_write_actor();
 if p_operation is null or not exists(select 1 from connected_identity_private.profiles where owner_id=actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=actor and operation_id=p_operation;
 if found then
  if l.mode<>'dropin' or l.join_state='joined' then raise exception 'access denied' using errcode='42501'; end if;
  if l.status='started' then
   update connected_identity_private.workout_lobbies set join_state='cancelled',status='cancelled',revision=revision+1,changed_at=clock_timestamp() where lobby_id=l.lobby_id;
   update connected_identity_private.workout_sessions set status='closed',revision=revision+1 where session_id=l.lobby_id and status='active';
  end if;
 end if;
 if not exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=actor and operation_id=p_operation) then
  if (select count(*) from connected_identity_private.promotion_cancellations where owner_id=actor)>=1000 then raise exception 'cancellation limit' using errcode='54000'; end if;
  insert into connected_identity_private.promotion_cancellations values(actor,p_operation);
 end if;
 return jsonb_build_object('ownerId',actor,'operationId',p_operation,'terminal',true);
end $drop$;
revoke all on function connected_identity_private.dropin_pending(connected_identity_private.workout_lobbies),
 connected_identity_private.lobby_occupies(connected_identity_private.workout_lobbies,uuid),
 connected_identity_private.promote_workout(uuid,uuid,jsonb),connected_identity_private.dropin_invites(),
 connected_identity_private.join_dropin(uuid,bigint,uuid),connected_identity_private.decline_dropin(uuid,bigint),connected_identity_private.cancel_promotion(uuid)
 from public,anon,authenticated;
create function connected_identity_api.promote_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $drop$ select connected_identity_private.promote_workout(p_peer,p_operation,p_slots) $drop$;
revoke all on function connected_identity_api.promote_workout(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function connected_identity_api.promote_workout(uuid,uuid,jsonb),connected_identity_private.promote_workout(uuid,uuid,jsonb) to authenticated;
create function connected_identity_api.dropin_invites()
returns jsonb language sql volatile security invoker set search_path='' as $drop$ select connected_identity_private.dropin_invites() $drop$;
revoke all on function connected_identity_api.dropin_invites() from public,anon,authenticated;
grant execute on function connected_identity_api.dropin_invites(),connected_identity_private.dropin_invites() to authenticated;
create function connected_identity_api.join_dropin(p_lobby uuid,p_revision bigint,p_operation uuid)
returns jsonb language sql volatile security invoker set search_path='' as $drop$ select connected_identity_private.join_dropin(p_lobby,p_revision,p_operation) $drop$;
revoke all on function connected_identity_api.join_dropin(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.join_dropin(uuid,bigint,uuid),connected_identity_private.join_dropin(uuid,bigint,uuid) to authenticated;
create function connected_identity_api.decline_dropin(p_lobby uuid,p_revision bigint)
returns boolean language sql volatile security invoker set search_path='' as $drop$ select connected_identity_private.decline_dropin(p_lobby,p_revision) $drop$;
revoke all on function connected_identity_api.decline_dropin(uuid,bigint) from public,anon,authenticated;
grant execute on function connected_identity_api.decline_dropin(uuid,bigint),connected_identity_private.decline_dropin(uuid,bigint) to authenticated;
create function connected_identity_api.cancel_promotion(p_operation uuid)
returns jsonb language sql volatile security invoker set search_path='' as $drop$ select connected_identity_private.cancel_promotion(p_operation) $drop$;
revoke all on function connected_identity_api.cancel_promotion(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.cancel_promotion(uuid),connected_identity_private.cancel_promotion(uuid) to authenticated;
commit;
