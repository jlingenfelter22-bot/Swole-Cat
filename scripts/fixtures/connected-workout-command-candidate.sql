-- D163 review-only command lifecycle. No personal history writes.
begin;
alter table connected_identity_private.workout_lobbies drop constraint workout_lobbies_status_check;
alter table connected_identity_private.workout_lobbies add constraint workout_lobbies_status_check
 check(status in ('pending','accepted','declined','cancelled','revoked','started','closed'));
alter table connected_identity_private.workout_sessions drop constraint workout_sessions_status_check;
alter table connected_identity_private.workout_sessions add constraint workout_sessions_status_check check(status in('active','revoked','closed'));
alter table connected_identity_private.workout_sessions add column retired jsonb not null default '[]'::jsonb;
alter table connected_identity_private.workout_members drop constraint workout_members_role_check;
alter table connected_identity_private.workout_members add constraint workout_members_role_check check(role in('host','participant','editor'));
alter table connected_identity_private.workout_members drop constraint workout_members_status_check;
alter table connected_identity_private.workout_members add constraint workout_members_status_check check(status in('active','finished'));
create table connected_identity_private.workout_command_receipts(
 session_id uuid not null references connected_identity_private.workout_sessions(session_id) on delete cascade,
 actor uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 operation_id text not null check(operation_id collate "C" ~ '^[A-Za-z0-9_:-]{1,180}$'),
 command jsonb not null,receipt jsonb not null,
 primary key(session_id,actor,operation_id)
);
create index workout_command_receipts_actor_idx on connected_identity_private.workout_command_receipts(actor);
create table connected_identity_private.workout_plan_events(
 session_id uuid not null references connected_identity_private.workout_sessions(session_id) on delete cascade,
 plan_revision bigint not null,revision bigint not null,
 kind text not null check(kind in('replace_slot','reorder_slots','change_targets')),
 payload jsonb not null,before_value jsonb not null,
 primary key(session_id,plan_revision),unique(session_id,revision)
);
alter table connected_identity_private.workout_command_receipts enable row level security;
alter table connected_identity_private.workout_plan_events enable row level security;
revoke all on connected_identity_private.workout_command_receipts,connected_identity_private.workout_plan_events from public,anon,authenticated;

-- Closed snapshots are available only to original participants while the
-- original relationship and fixed session access horizon remain valid.
create function connected_identity_private.session_readable(p_session uuid,p_actor uuid)
returns boolean language sql volatile security invoker set search_path='' as $cmd$
 select exists(select 1 from connected_identity_private.workout_lobbies l
 join connected_identity_private.workout_sessions s on s.session_id=l.lobby_id
 join connected_identity_private.workout_members m on m.session_id=s.session_id and m.owner_id=p_actor
 where l.lobby_id=p_session and p_actor in(l.host_id,l.guest_id)
 and ((l.status='started' and s.status='active') or (l.status='closed' and s.status='closed'))
 and s.expires_at>clock_timestamp()
 and connected_identity_private.workout_invite_friendship(l.host_id,l.guest_id) is not distinct from l.friendship_id)
$cmd$;
-- Preserve permanent revocation even for closed snapshots/receipts. A new
-- friendship or entitlement never resurrects old read authority.
create or replace function connected_identity_private.revoke_prestart_friend()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if old.status<>'accepted' or (new.status='accepted' and new.request_id=old.request_id) then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where friendship_id=old.request_id and status in ('pending','accepted','started','closed');
 return null;
end $lobby$;
create or replace function connected_identity_private.revoke_prestart_profile()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if old.opted_in and not new.opted_in then
  update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
  where new.owner_id in(host_id,guest_id) and status in ('pending','accepted','started','closed');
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
 where old.owner_id in(host_id,guest_id) and status in ('pending','accepted','started','closed');
 return null;
end $lobby$;
create or replace function connected_identity_private.revoke_prestart_rollout()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if new.enabled and old.enabled and new.expected_issuer is not distinct from old.expected_issuer then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where status in ('pending','accepted','started','closed');
 return null;
end $lobby$;
create or replace function connected_identity_private.revoke_started_session()
returns trigger language plpgsql security definer set search_path='' as $launch$
begin
 if old.status in('started','closed') and new.status='revoked' then
  update connected_identity_private.workout_sessions set status='revoked',revision=revision+1
  where session_id=new.lobby_id and status in('active','closed');
 end if;
 return null;
end $launch$;
create or replace function connected_identity_private.workout_snapshot(p_session uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $cmd$
declare actor uuid; s connected_identity_private.workout_sessions%rowtype; m connected_identity_private.workout_members%rowtype;
begin
 actor:=connected_identity_private.social_read_actor();
 if not connected_identity_private.session_readable(p_session,actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 select * into strict m from connected_identity_private.workout_members where session_id=p_session and owner_id=actor;
 return jsonb_build_object('sessionId',s.session_id,'revision',s.revision,'planRevision',s.plan_revision,
 'status',s.status,'slots',s.slots,'viewer',jsonb_build_object('participantId',m.participant_id,
 'workoutId',m.association_id,'role',m.role,'status',m.status,'authorityRevision',m.authority_revision));
end $cmd$;
create function connected_identity_private.workout_participants(p_session uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $cmd$
declare actor uuid; s connected_identity_private.workout_sessions%rowtype; self_id uuid; roster jsonb;
begin
 actor:=connected_identity_private.social_read_actor();
 if not connected_identity_private.session_readable(p_session,actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 select participant_id into strict self_id from connected_identity_private.workout_members where session_id=p_session and owner_id=actor;
 select jsonb_agg(jsonb_build_object('participantId',participant_id,'role',role,'status',status) order by participant_id)
 into roster from connected_identity_private.workout_members where session_id=p_session;
 return jsonb_build_object('sessionId',s.session_id,'revision',s.revision,'status',s.status,'selfParticipantId',self_id,'roster',roster);
end $cmd$;
create function connected_identity_private.workout_command(p_session uuid,p_operation text,p_expected bigint,p_kind text,p_payload jsonb)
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
revoke all on function connected_identity_private.session_readable(uuid,uuid),
 connected_identity_private.workout_participants(uuid),connected_identity_private.workout_command(uuid,text,bigint,text,jsonb) from public,anon,authenticated;
create function connected_identity_api.workout_participants(p_session uuid)
returns jsonb language sql volatile security invoker set search_path='' as $cmd$ select connected_identity_private.workout_participants(p_session) $cmd$;
create function connected_identity_api.workout_command(p_session uuid,p_operation text,p_expected bigint,p_kind text,p_payload jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $cmd$ select connected_identity_private.workout_command(p_session,p_operation,p_expected,p_kind,p_payload) $cmd$;
revoke all on function connected_identity_api.workout_participants(uuid),connected_identity_api.workout_command(uuid,text,bigint,text,jsonb) from public,anon,authenticated;
grant execute on function connected_identity_api.workout_participants(uuid),connected_identity_api.workout_command(uuid,text,bigint,text,jsonb),
 connected_identity_private.workout_participants(uuid),connected_identity_private.workout_command(uuid,text,bigint,text,jsonb) to authenticated;
commit;
