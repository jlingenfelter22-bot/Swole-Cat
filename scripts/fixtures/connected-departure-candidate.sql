-- D165 review-only session departure and interrupted join recovery.
begin;
alter table connected_identity_private.workout_members drop constraint workout_members_status_check;
alter table connected_identity_private.workout_members add constraint workout_members_status_check check(status in('active','finished','removed'));
alter table connected_identity_private.workout_members add column departed boolean not null default false;
alter table connected_identity_private.workout_members add constraint workout_member_departure_consistent check(
 (not departed and status in('active','finished')) or (departed and status in('removed','finished')));
create table connected_identity_private.join_cancellations(
 owner_id uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 lobby_id uuid not null references connected_identity_private.workout_lobbies(lobby_id) on delete cascade,
 operation_id uuid not null,primary key(owner_id,lobby_id,operation_id)
);
create index join_cancellations_lobby_idx on connected_identity_private.join_cancellations(lobby_id);
alter table connected_identity_private.join_cancellations enable row level security;
revoke all on connected_identity_private.join_cancellations from public,anon,authenticated;

create or replace function connected_identity_private.session_readable(p_session uuid,p_actor uuid)
returns boolean language sql volatile security invoker set search_path='' as $cmd$
 select exists(select 1 from connected_identity_private.workout_lobbies l
 join connected_identity_private.workout_sessions s on s.session_id=l.lobby_id
 join connected_identity_private.workout_members m on m.session_id=s.session_id and m.owner_id=p_actor
 where l.lobby_id=p_session and p_actor in(l.host_id,l.guest_id)
 and not m.departed and m.status in('active','finished')
 and ((l.status='started' and s.status='active') or (l.status='closed' and s.status='closed'))
 and s.expires_at>clock_timestamp()
 and connected_identity_private.workout_invite_friendship(l.host_id,l.guest_id) is not distinct from l.friendship_id)
$cmd$;
create or replace function connected_identity_private.lobby_occupies(l connected_identity_private.workout_lobbies,a uuid)
returns boolean language sql volatile security invoker set search_path='' as $drop$
 select a in(l.host_id,l.guest_id) and connected_identity_private.lobby_access(l)
 and ((l.mode='prestart' and l.status in('pending','accepted'))
 or exists(select 1 from connected_identity_private.workout_members m where m.session_id=l.lobby_id and m.owner_id=a and not m.departed)
 or (a=l.guest_id and connected_identity_private.dropin_pending(l)))
$drop$;
create or replace function connected_identity_private.join_dropin(p_lobby uuid,p_revision bigint,p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $drop$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype; s connected_identity_private.workout_sessions%rowtype;
 m connected_identity_private.workout_members%rowtype;
begin
 actor:=connected_identity_private.social_write_actor();
 if p_operation is null then raise exception 'invalid operation' using errcode='22023'; end if;
 if exists(select 1 from connected_identity_private.join_cancellations where owner_id=actor and lobby_id=p_lobby and operation_id=p_operation) then raise exception 'access denied' using errcode='42501'; end if;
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
create or replace function connected_identity_private.workout_command(p_session uuid,p_operation text,p_expected bigint,p_kind text,p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $cmd$
declare actor_id uuid; s connected_identity_private.workout_sessions%rowtype; m connected_identity_private.workout_members%rowtype;
 target connected_identity_private.workout_members%rowtype; prior connected_identity_private.workout_command_receipts%rowtype;
 request jsonb; result jsonb; next_revision bigint; old_slot jsonb; new_slot jsonb; host_active boolean; before_value jsonb; ordered_slots jsonb;
begin
 actor_id:=connected_identity_private.social_write_actor();
 if p_session is null or p_operation is null or p_operation collate "C" !~ '^[A-Za-z0-9_:-]{1,180}$'
 or p_expected is null or p_expected<1 or p_expected>=9007199254740990
 or p_kind is null or p_kind not in ('replace_slot','reorder_slots','change_targets','grant_editor','revoke_editor','finish_self','close')
 or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>32768
 then raise exception 'invalid command' using errcode='22023'; end if;
 if not connected_identity_private.session_readable(p_session,actor_id) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 select * into strict m from connected_identity_private.workout_members where session_id=p_session and owner_id=actor_id;
 select exists(select 1 from connected_identity_private.workout_members h where h.session_id=p_session and h.role='host' and h.status='active') into host_active;
 request:=jsonb_build_object('expectedRevision',p_expected,'type',p_kind,'payload',p_payload);
 select * into prior from connected_identity_private.workout_command_receipts r where r.session_id=p_session and r.actor=actor_id and r.operation_id=p_operation;
 if found then
  if prior.command is distinct from request then raise exception 'operation identity reused' using errcode='22023'; end if;
  if p_kind in ('replace_slot','reorder_slots','change_targets') and (m.status<>'active' or m.role not in('host','editor') or not host_active or s.status<>'active')
  then raise exception 'access denied' using errcode='42501'; end if;
  return prior.receipt;
 end if;
 if s.status<>'active' then raise exception 'access denied' using errcode='42501'; end if;
 if s.revision<>p_expected then raise exception 'stale revision' using errcode='PT409'; end if;
 -- Reserve terminal capacity even after heavy plan activity. Up to 9996
 -- non-finish/close revisions; three terminal transitions remain available.
 if s.revision>=10000 or (s.revision>=9997 and p_kind not in('finish_self','close')) then raise exception 'command capacity' using errcode='54000'; end if;
 if p_kind in ('replace_slot','reorder_slots','change_targets') and s.plan_revision>=998 then raise exception 'plan history capacity' using errcode='54000'; end if;
 next_revision:=s.revision+1;
 if p_kind='replace_slot' then
  if m.status<>'active' or m.role not in ('host','editor') or not host_active then raise exception 'access denied' using errcode='42501'; end if;
  if not (p_payload ?& array['oldSlotId','slot']) or (select count(*) from jsonb_object_keys(p_payload))<>2
    or jsonb_typeof(p_payload->'oldSlotId') is distinct from 'string'
  then raise exception 'invalid payload' using errcode='22023'; end if;
  new_slot:=p_payload->'slot';
  perform connected_identity_private.validate_workout_plan(jsonb_build_array(new_slot));
  select x into old_slot from jsonb_array_elements(s.slots) x where x->>'slotId'=p_payload->>'oldSlotId';
  if old_slot is null or exists(select 1 from jsonb_array_elements(s.slots) x where x->>'slotId'=new_slot->>'slotId')
    or exists(select 1 from jsonb_array_elements(s.retired) x where x->'slot'->>'slotId'=new_slot->>'slotId')
    or jsonb_array_length(s.retired)>=998
  then raise exception 'invalid slot identity' using errcode='22023'; end if;
  s.slots:=(select jsonb_agg(case when x->>'slotId'=old_slot->>'slotId' then new_slot else x end order by ord)
    from jsonb_array_elements(s.slots) with ordinality as t(x,ord));
  before_value:=old_slot;
  s.retired:=s.retired||jsonb_build_array(jsonb_build_object('slot',old_slot,'retiredRevision',next_revision,'replacedBy',new_slot->>'slotId'));
  s.plan_revision:=s.plan_revision+1;
 elsif p_kind='reorder_slots' then
  if m.status<>'active' or m.role not in ('host','editor') or not host_active then raise exception 'access denied' using errcode='42501'; end if;
  if not (p_payload ? 'slotIds') or (select count(*) from jsonb_object_keys(p_payload))<>1 or jsonb_typeof(p_payload->'slotIds') is distinct from 'array' then raise exception 'invalid order' using errcode='22023'; end if;
  if jsonb_array_length(p_payload->'slotIds')<>jsonb_array_length(s.slots)
   or exists(select 1 from jsonb_array_elements(p_payload->'slotIds') x where jsonb_typeof(x)<>'string')
   or (select count(distinct x) from jsonb_array_elements(p_payload->'slotIds') x)<>jsonb_array_length(s.slots)
   or exists(select 1 from jsonb_array_elements_text(p_payload->'slotIds') x where not exists(select 1 from jsonb_array_elements(s.slots) z where z->>'slotId'=x))
  then raise exception 'invalid order' using errcode='22023'; end if;
  select jsonb_agg(x->'slotId' order by ord) into before_value from jsonb_array_elements(s.slots) with ordinality t(x,ord);
  select jsonb_agg(z order by ord) into ordered_slots from jsonb_array_elements_text(p_payload->'slotIds') with ordinality t(x,ord) join lateral (select z from jsonb_array_elements(s.slots) z where z->>'slotId'=x) q on true;
  if ordered_slots is null or ordered_slots=s.slots then raise exception 'order unchanged' using errcode='22023'; end if;
  s.slots:=ordered_slots;s.plan_revision:=s.plan_revision+1;
 elsif p_kind='change_targets' then
  if m.status<>'active' or m.role not in ('host','editor') or not host_active then raise exception 'access denied' using errcode='42501'; end if;
  if not (p_payload ?& array['slotId','workingSets','min','max']) or (select count(*) from jsonb_object_keys(p_payload))<>4 or jsonb_typeof(p_payload->'slotId') is distinct from 'string' then raise exception 'invalid targets' using errcode='22023'; end if;
  select x into old_slot from jsonb_array_elements(s.slots) x where x->>'slotId'=p_payload->>'slotId';
  if old_slot is null then raise exception 'unknown slot' using errcode='22023'; end if;
  new_slot:=old_slot||jsonb_build_object('workingSets',p_payload->'workingSets','min',p_payload->'min','max',p_payload->'max');
  perform connected_identity_private.validate_workout_plan(jsonb_build_array(new_slot));
  if new_slot=old_slot then raise exception 'targets unchanged' using errcode='22023'; end if;
  before_value:=old_slot;
  s.slots:=(select jsonb_agg(case when x->>'slotId'=old_slot->>'slotId' then new_slot else x end order by ord) from jsonb_array_elements(s.slots) with ordinality t(x,ord));
  s.plan_revision:=s.plan_revision+1;

 elsif p_kind in ('grant_editor','revoke_editor') then
  if m.role<>'host' or m.status<>'active' then raise exception 'access denied' using errcode='42501'; end if;
  if not (p_payload ? 'participantId') or (select count(*) from jsonb_object_keys(p_payload))<>1 or jsonb_typeof(p_payload->'participantId') is distinct from 'string'
  then raise exception 'invalid payload' using errcode='22023'; end if;
  select * into target from connected_identity_private.workout_members where session_id=p_session and participant_id::text=p_payload->>'participantId';
  if not found or target.status<>'active' or (p_kind='grant_editor' and target.role<>'participant') or (p_kind='revoke_editor' and target.role<>'editor')
  then raise exception 'access denied' using errcode='42501'; end if;
  update connected_identity_private.workout_members set role=case p_kind when 'grant_editor' then 'editor' else 'participant' end,authority_revision=next_revision
  where session_id=p_session and owner_id=target.owner_id;
 elsif p_kind='finish_self' then
  if m.status<>'active' or p_payload is distinct from jsonb_build_object('workoutId',m.association_id) then raise exception 'access denied' using errcode='42501'; end if;
  update connected_identity_private.workout_members set status='finished',authority_revision=next_revision where session_id=p_session and owner_id=actor_id;
  if exists(select 1 from connected_identity_private.workout_members where session_id=p_session and role='host' and departed)
    and not exists(select 1 from connected_identity_private.workout_members where session_id=p_session and status='active') then
   s.status:='closed';
   update connected_identity_private.workout_lobbies set status='closed',revision=revision+1,changed_at=clock_timestamp() where lobby_id=p_session;
  end if;
 elsif p_kind='close' then
  if m.role<>'host' or m.status<>'finished' or p_payload is distinct from '{}'::jsonb
   or exists(select 1 from connected_identity_private.workout_members where session_id=p_session and status='active')
  then raise exception 'access denied' using errcode='42501'; end if;
  s.status:='closed';
  update connected_identity_private.workout_lobbies set status='closed',revision=revision+1,changed_at=clock_timestamp() where lobby_id=p_session;
 end if;
 update connected_identity_private.workout_sessions set revision=next_revision,plan_revision=s.plan_revision,slots=s.slots,retired=s.retired,status=s.status where session_id=p_session;
 result:=jsonb_build_object('operationId',p_operation,'acceptedRevision',next_revision,'planRevision',s.plan_revision,'resultCode','accepted');
 if p_kind in ('replace_slot','reorder_slots','change_targets') then
  insert into connected_identity_private.workout_plan_events values(p_session,s.plan_revision,next_revision,p_kind,p_payload,before_value);
 end if;
 insert into connected_identity_private.workout_command_receipts values(p_session,actor_id,p_operation,request,result);
 return result;
end $cmd$;

-- Own immutable association only, even after entitlement loss or expiry.
-- Auth session, issuer and rollout still required. Never return peer data.
create function connected_identity_private.leave_session(p_session uuid,p_participant uuid,p_workout uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $leave$
declare a uuid; s connected_identity_private.workout_sessions%rowtype; m connected_identity_private.workout_members%rowtype; r bigint;
begin
 a:=connected_identity_private.social_write_actor();
 select * into m from connected_identity_private.workout_members where session_id=p_session and owner_id=a and participant_id=p_participant and association_id=p_workout;
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 if not m.departed then
  r:=s.revision+1;
  update connected_identity_private.workout_members set status=case when status='active' then 'removed' else status end,
   departed=true,authority_revision=r where session_id=p_session and owner_id=a returning * into m;
  if s.status='active' and not exists(select 1 from connected_identity_private.workout_members where session_id=p_session and status='active') then
   s.status:='closed';
   update connected_identity_private.workout_lobbies set status='closed',revision=revision+1,changed_at=clock_timestamp() where lobby_id=p_session and status='started';
  end if;
  update connected_identity_private.workout_sessions set revision=r,status=s.status where session_id=p_session;
 end if;
 return jsonb_build_object('ownerId',a,'sessionId',p_session,'participantId',m.participant_id,'remoteWorkoutId',m.association_id,'status',m.status);
end $leave$;
create function connected_identity_private.cancel_join(p_lobby uuid,p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $leave$
declare a uuid; l connected_identity_private.workout_lobbies%rowtype; m connected_identity_private.workout_members%rowtype;
begin
 a:=connected_identity_private.social_write_actor();
 if p_operation is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and guest_id=a and mode='dropin';
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 if not exists(select 1 from connected_identity_private.join_cancellations where owner_id=a and lobby_id=p_lobby and operation_id=p_operation) then
  if (select count(*) from connected_identity_private.join_cancellations where owner_id=a)>=1000 then raise exception 'cancellation limit' using errcode='54000'; end if;
  if l.join_state='joined' then
   if l.join_operation is distinct from p_operation then raise exception 'access denied' using errcode='42501'; end if;
   select * into strict m from connected_identity_private.workout_members where session_id=p_lobby and owner_id=a;
   perform connected_identity_private.leave_session(m.session_id,m.participant_id,m.association_id);
  end if;
  insert into connected_identity_private.join_cancellations values(a,p_lobby,p_operation);
 end if;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'sessionId',p_lobby,'terminal',true);
end $leave$;
create function connected_identity_private.promotion_status(p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $leave$
declare a uuid; l connected_identity_private.workout_lobbies%rowtype; found_lobby boolean; st text;
begin
 a:=connected_identity_private.social_read_actor();
 if p_operation is null or not exists(select 1 from connected_identity_private.profiles where owner_id=a) then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=a and operation_id=p_operation and mode='dropin';
 found_lobby:=found;
 if exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=a and operation_id=p_operation) then st:='cancelled';
 elsif not found_lobby then st:='unknown';
 elsif not connected_identity_private.lobby_access(l) then st:='unavailable';
 elsif l.join_state='joined' then st:='joined';
 elsif l.join_state='declined' then st:='declined';
 elsif l.expires_at<=clock_timestamp() then st:='expired';
 elsif not connected_identity_private.dropin_pending(l) then st:='ended';
 else st:='pending';
 end if;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'sessionId',case when found_lobby then l.lobby_id else null end,'status',st);
end $leave$;
revoke all on function connected_identity_private.leave_session(uuid,uuid,uuid) from public,anon,authenticated;
create function connected_identity_api.leave_session(p_session uuid,p_participant uuid,p_workout uuid)
returns jsonb language sql volatile security invoker set search_path='' as $leave$ select connected_identity_private.leave_session(p_session,p_participant,p_workout) $leave$;
revoke all on function connected_identity_api.leave_session(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.leave_session(uuid,uuid,uuid),connected_identity_private.leave_session(uuid,uuid,uuid) to authenticated;
revoke all on function connected_identity_private.cancel_join(uuid,uuid) from public,anon,authenticated;
create function connected_identity_api.cancel_join(p_lobby uuid,p_operation uuid)
returns jsonb language sql volatile security invoker set search_path='' as $leave$ select connected_identity_private.cancel_join(p_lobby,p_operation) $leave$;
revoke all on function connected_identity_api.cancel_join(uuid,uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.cancel_join(uuid,uuid),connected_identity_private.cancel_join(uuid,uuid) to authenticated;
revoke all on function connected_identity_private.promotion_status(uuid) from public,anon,authenticated;
create function connected_identity_api.promotion_status(p_operation uuid)
returns jsonb language sql volatile security invoker set search_path='' as $leave$ select connected_identity_private.promotion_status(p_operation) $leave$;
revoke all on function connected_identity_api.promotion_status(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.promotion_status(uuid),connected_identity_private.promotion_status(uuid) to authenticated;
commit;
