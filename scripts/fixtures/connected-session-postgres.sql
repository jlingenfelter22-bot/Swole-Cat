-- Disposable PostgreSQL 16 fixture ONLY. Not a Supabase migration.
-- Run after connected-postgres-order-proof.py in connected_isolated_test.
-- auth.uid() is the preceding test's mock claim shim, not real JWT validation.
begin;
create role connected_fixture_owner nologin nosuperuser nobypassrls;
create schema connected_fixture_private authorization connected_fixture_owner;
create schema connected_fixture_api authorization connected_fixture_owner;
grant usage on schema auth to connected_fixture_owner;
grant execute on function auth.uid() to connected_fixture_owner;
set local role connected_fixture_owner;
revoke all on schema connected_fixture_private from public,anon,authenticated;
revoke all on schema connected_fixture_api from public,anon,authenticated;
grant usage on schema connected_fixture_api to authenticated;
alter default privileges revoke execute on functions from public;

create table connected_fixture_private.accounts(
 owner_id uuid primary key, eligible boolean not null
);
create table connected_fixture_private.relationships(
 owner_a uuid not null references connected_fixture_private.accounts,
 owner_b uuid not null references connected_fixture_private.accounts,
 friends boolean not null, blocked boolean not null,
 primary key(owner_a,owner_b), check(owner_a<owner_b)
);
create table connected_fixture_private.catalog(
 exercise_id text primary key, load_type text not null, measurement text not null
);
create table connected_fixture_private.sessions(
 session_id text primary key, host_id uuid not null references connected_fixture_private.accounts,
 revision bigint not null default 0 check(revision>=0),
 plan_revision bigint not null default 0 check(plan_revision>=0 and plan_revision<=revision),
 status text not null check(status in ('active','closed')),
 topic_generation bigint not null default 1,
 slots jsonb not null check(jsonb_typeof(slots)='array'),
 retired jsonb not null default '[]' check(jsonb_typeof(retired)='array')
);
create table connected_fixture_private.members(
 session_id text not null references connected_fixture_private.sessions,
 owner_id uuid not null references connected_fixture_private.accounts,
 participant_id text not null, workout_id text not null,
 role text not null check(role in ('host','editor','participant')),
 status text not null check(status in ('active','finished','removed')),
 authority_revision bigint not null default 0,
 departed boolean not null default false,
 primary key(session_id,owner_id),unique(session_id,participant_id),unique(session_id,workout_id)
);
create unique index fixture_one_host on connected_fixture_private.members(session_id) where role='host';
create table connected_fixture_private.events(
 session_id text not null references connected_fixture_private.sessions,
 revision bigint not null, actor uuid not null, kind text not null,
 primary key(session_id,revision)
);
-- Versioned, private structural history. Only the narrow authenticated
-- projection below exposes events, never actor identities or receipts.
create table connected_fixture_private.plan_events(
 session_id text not null references connected_fixture_private.sessions,
 plan_revision bigint not null check(plan_revision>0),
 revision bigint not null check(revision>0),
 kind text not null check(kind in ('replace_slot','reorder_slots','change_targets')),
 payload jsonb not null, before_value jsonb not null,
 primary key(session_id,plan_revision),unique(session_id,revision)
);
create table connected_fixture_private.receipts(
 session_id text not null references connected_fixture_private.sessions,
 actor uuid not null, operation_id text not null, command jsonb not null, receipt jsonb not null,
 primary key(session_id,actor,operation_id)
);
-- RLS as defense in depth. No policies and no direct client grants. The
-- non-login table owner intentionally accesses rows inside narrow definer
-- endpoints; explicit authorization is mandatory there.
alter table connected_fixture_private.accounts enable row level security;
alter table connected_fixture_private.relationships enable row level security;
alter table connected_fixture_private.catalog enable row level security;
alter table connected_fixture_private.sessions enable row level security;
alter table connected_fixture_private.members enable row level security;
alter table connected_fixture_private.events enable row level security;
alter table connected_fixture_private.receipts enable row level security;
alter table connected_fixture_private.plan_events enable row level security;
revoke all on all tables in schema connected_fixture_private from public,anon,authenticated;

create function connected_fixture_private.can_read(p_session text,p_actor uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select exists(
  select 1 from connected_fixture_private.sessions s
  join connected_fixture_private.members m on m.session_id=s.session_id and m.owner_id=p_actor
  join connected_fixture_private.accounts a on a.owner_id=m.owner_id and a.eligible
  where s.session_id=p_session and m.status in ('active','finished')
    and (m.owner_id=s.host_id or exists(
      select 1 from connected_fixture_private.relationships r
      where r.owner_a=least(m.owner_id,s.host_id) and r.owner_b=greatest(m.owner_id,s.host_id)
      and r.friends and not r.blocked))
    and not exists(
      select 1 from connected_fixture_private.members o
      join connected_fixture_private.relationships r
        on r.owner_a=least(m.owner_id,o.owner_id) and r.owner_b=greatest(m.owner_id,o.owner_id)
      where o.session_id=s.session_id and o.owner_id<>m.owner_id
        and o.status in ('active','finished') and r.blocked)
 )
$$;
create function connected_fixture_private.validate_slot(p jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if jsonb_typeof(p) is distinct from 'object' then raise exception 'invalid slot' using errcode='22023'; end if;
 if not (p ?& array['format','version','slotId','exerciseId','loadType','measurement','workingSets','min','max'])
    or (select count(*) from jsonb_object_keys(p))<>9
    or p->>'format' is distinct from 'swole-cat-connected-measurement'
    or p->'version' is distinct from '1'::jsonb
    or coalesce(p->>'slotId','') !~ '^[A-Za-z0-9_:-]{1,180}$'
    or coalesce(p->>'exerciseId','') !~ '^[A-Za-z0-9_:-]{1,180}$'
    or jsonb_typeof(p->'slotId') is distinct from 'string'
    or jsonb_typeof(p->'exerciseId') is distinct from 'string'
    or jsonb_typeof(p->'workingSets') is distinct from 'number'
    or jsonb_typeof(p->'min') is distinct from 'number'
    or jsonb_typeof(p->'max') is distinct from 'number'
    or p->>'workingSets' !~ '^[0-9]+$'
    or p->>'min' !~ '^[0-9]+$'
    or p->>'max' !~ '^[0-9]+$'
 then raise exception 'invalid slot' using errcode='22023'; end if;
 -- First backend spike deliberately limits catalog to rep-based movements.
 if (p->>'workingSets')::numeric not between 1 and 20
    or (p->>'min')::numeric not between 1 and 10000
    or (p->>'max')::numeric not between (p->>'min')::numeric and 10000
    or p->>'measurement' is distinct from 'reps'
    or not exists(select 1 from connected_fixture_private.catalog c
     where c.exercise_id=p->>'exerciseId' and c.load_type=p->>'loadType' and c.measurement=p->>'measurement')
 then raise exception 'invalid slot semantics' using errcode='22023'; end if;
end
$$;

-- Fixture-only definer endpoints. Fixed search path and fully qualified objects.
-- Always graph lock FIRST, then session row lock, then inspect current state.
create function connected_fixture_api.snapshot(p_session text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); s connected_fixture_private.sessions%rowtype; m connected_fixture_private.members%rowtype;
begin
 if v_actor is null then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 select * into s from connected_fixture_private.sessions where session_id=p_session for share;
 if not found or not connected_fixture_private.can_read(p_session,v_actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict m from connected_fixture_private.members where session_id=p_session and owner_id=v_actor;
 return jsonb_build_object('sessionId',s.session_id,'revision',s.revision,'planRevision',s.plan_revision,
  'status',s.status,'topicGeneration',s.topic_generation,'slots',s.slots,'retired',s.retired,
  'viewer',jsonb_build_object('participantId',m.participant_id,'role',m.role,'status',m.status,'workoutId',m.workout_id,'authorityRevision',m.authority_revision),
  'roster',(select jsonb_agg(jsonb_build_object('participantId',r.participant_id,'role',r.role,'status',r.status) order by r.participant_id)
   from connected_fixture_private.members r where r.session_id=p_session and r.status in ('active','finished') and not r.departed));
end
$$;
-- Separate snapshot contract so older replacement-only clients fail
-- closed on new structural changes rather than misinterpreting history.
create function connected_fixture_api.structure_snapshot(p_session text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare snap jsonb; history jsonb;
begin
 -- The existing snapshot obtains the graph and session share locks and
 -- checks membership; they remain held during the history projection.
 snap:=connected_fixture_api.snapshot(p_session);
 select coalesce(jsonb_agg(jsonb_build_object('planRevision',e.plan_revision,'revision',e.revision,'type',e.kind,'payload',e.payload,'before',e.before_value) order by e.plan_revision),'[]'::jsonb)
 into history from connected_fixture_private.plan_events e where e.session_id=p_session;
 return jsonb_build_object('version',2,'snapshot',snap,'planEvents',history);
end
$$;
create function connected_fixture_api.command(p_session text,p_operation text,p_expected bigint,p_kind text,p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); s connected_fixture_private.sessions%rowtype; m connected_fixture_private.members%rowtype;
 target connected_fixture_private.members%rowtype; prior connected_fixture_private.receipts%rowtype;
 request jsonb; result jsonb; next_revision bigint; old_slot jsonb; new_slot jsonb; host_active boolean; before_value jsonb; ordered_slots jsonb;
begin
 if v_actor is null then raise exception 'access denied' using errcode='42501'; end if;
 if p_session is null or p_session !~ '^[A-Za-z0-9_:-]{1,180}$' or p_operation is null or p_operation !~ '^[A-Za-z0-9_:-]{1,180}$'
  or p_expected is null or p_expected<0 or p_expected>=9007199254740990
  or p_kind is null or p_kind not in ('replace_slot','reorder_slots','change_targets','grant_editor','revoke_editor','remove_member','finish_self','close')
  or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>32768
 then raise exception 'invalid command' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 select * into s from connected_fixture_private.sessions where session_id=p_session for update;
 if not found or not connected_fixture_private.can_read(p_session,v_actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict m from connected_fixture_private.members where session_id=p_session and owner_id=v_actor;
 request:=jsonb_build_object('expectedRevision',p_expected,'type',p_kind,'payload',p_payload);
 select * into prior from connected_fixture_private.receipts where session_id=p_session and receipts.actor=v_actor and operation_id=p_operation;
 if found then
  -- New structural command replay requires current editor authority,
  -- not merely possession of an old accepted operation ID.
  if p_kind in ('reorder_slots','change_targets') and (m.status<>'active' or m.role not in ('host','editor') or s.status<>'active' or not exists(select 1 from connected_fixture_private.members h join connected_fixture_private.accounts a on a.owner_id=h.owner_id and a.eligible where h.session_id=p_session and h.owner_id=s.host_id and h.role='host' and h.status='active')) then raise exception 'access denied' using errcode='42501'; end if;
  if prior.command is distinct from request then raise exception 'operation identity reused' using errcode='22023'; end if;
  return prior.receipt;
 end if;
 if s.revision<>p_expected then raise exception 'stale revision' using errcode='40001'; end if;
 if s.status<>'active' or s.revision>=10000 then raise exception 'invalid session state' using errcode='22023'; end if;
 next_revision:=s.revision+1;
 select exists(select 1 from connected_fixture_private.members h
  join connected_fixture_private.accounts a on a.owner_id=h.owner_id and a.eligible
  where h.session_id=p_session and h.owner_id=s.host_id and h.role='host' and h.status='active') into host_active;
 if p_kind in ('replace_slot','reorder_slots','change_targets') and s.plan_revision>=998 then raise exception 'plan history capacity' using errcode='54000'; end if;
 if p_kind='replace_slot' then
  if m.status<>'active' or m.role not in ('host','editor') or not host_active then raise exception 'access denied' using errcode='42501'; end if;
  if not (p_payload ?& array['oldSlotId','slot']) or (select count(*) from jsonb_object_keys(p_payload))<>2
    or jsonb_typeof(p_payload->'oldSlotId') is distinct from 'string'
  then raise exception 'invalid payload' using errcode='22023'; end if;
  new_slot:=p_payload->'slot';
  perform connected_fixture_private.validate_slot(new_slot);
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
  perform connected_fixture_private.validate_slot(new_slot);
  if new_slot=old_slot then raise exception 'targets unchanged' using errcode='22023'; end if;
  before_value:=old_slot;
  s.slots:=(select jsonb_agg(case when x->>'slotId'=old_slot->>'slotId' then new_slot else x end order by ord) from jsonb_array_elements(s.slots) with ordinality t(x,ord));
  s.plan_revision:=s.plan_revision+1;
 elsif p_kind in ('grant_editor','revoke_editor','remove_member') then
  if m.role<>'host' or m.status<>'active' then raise exception 'access denied' using errcode='42501'; end if;
  if not (p_payload ? 'participantId') or (select count(*) from jsonb_object_keys(p_payload))<>1
   or jsonb_typeof(p_payload->'participantId') is distinct from 'string' then raise exception 'invalid payload' using errcode='22023'; end if;
  select * into target from connected_fixture_private.members where session_id=p_session and participant_id=p_payload->>'participantId';
  if not found or target.role='host' or target.status<>'active'
   or (p_kind='grant_editor' and target.role<>'participant') or (p_kind='revoke_editor' and target.role<>'editor')
  then raise exception 'access denied' using errcode='42501'; end if;
  update connected_fixture_private.members set role=case p_kind when 'grant_editor' then 'editor' when 'revoke_editor' then 'participant' else role end,
   status=case when p_kind='remove_member' then 'removed' else status end,authority_revision=next_revision
   where session_id=p_session and owner_id=target.owner_id;
  if p_kind='remove_member' then s.topic_generation:=s.topic_generation+1; end if;
 elsif p_kind='finish_self' then
  if m.status<>'active' or p_payload is distinct from jsonb_build_object('workoutId',m.workout_id) then raise exception 'access denied' using errcode='42501'; end if;
  update connected_fixture_private.members set status='finished',authority_revision=next_revision where session_id=p_session and owner_id=v_actor;
  -- A departed host cannot issue close. The last active member finishing
  -- closes that orphaned session atomically, without touching personal logs.
  if exists(select 1 from connected_fixture_private.members h where h.session_id=p_session and h.role='host' and (h.status='removed' or h.departed))
   and not exists(select 1 from connected_fixture_private.members where session_id=p_session and status='active') then
   s.status:='closed';s.topic_generation:=s.topic_generation+1;
  end if;
 elsif p_kind='close' then
  if m.role<>'host' or m.status<>'finished' or p_payload is distinct from '{}'::jsonb
   or exists(select 1 from connected_fixture_private.members where session_id=p_session and status='active')
  then raise exception 'access denied' using errcode='42501'; end if;
  s.status:='closed';
 end if;
 update connected_fixture_private.sessions set revision=next_revision,plan_revision=s.plan_revision,slots=s.slots,
  retired=s.retired,status=s.status,topic_generation=s.topic_generation where session_id=p_session;
 result:=jsonb_build_object('operationId',p_operation,'acceptedRevision',next_revision,'planRevision',s.plan_revision,'resultCode','accepted');
 insert into connected_fixture_private.events values(p_session,next_revision,v_actor,p_kind);
 if p_kind in ('replace_slot','reorder_slots','change_targets') then
  insert into connected_fixture_private.plan_events values(p_session,s.plan_revision,next_revision,p_kind,p_payload,before_value);
 end if;
 insert into connected_fixture_private.receipts values(p_session,v_actor,p_operation,request,result);
 return result;
end
$$;
revoke all on all functions in schema connected_fixture_private from public,anon,authenticated;
revoke all on all functions in schema connected_fixture_api from public,anon,authenticated;
grant execute on function connected_fixture_api.snapshot(text) to authenticated;
grant execute on function connected_fixture_api.structure_snapshot(text) to authenticated;
grant execute on function connected_fixture_api.command(text,text,bigint,text,jsonb) to authenticated;
commit;
