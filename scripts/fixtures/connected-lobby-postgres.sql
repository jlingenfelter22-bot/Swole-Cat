-- Phase 03a disposable PostgreSQL only. No deployed Supabase endpoints.
begin;
set local role connected_fixture_owner;
create table connected_identity_private.workout_lobbies(
 lobby_id uuid primary key default gen_random_uuid(),
 host_id uuid not null references connected_identity_private.profiles(owner_id),
 guest_id uuid not null references connected_identity_private.profiles(owner_id),
 friendship_id uuid not null,
 operation_id uuid not null,
 slots jsonb not null,
 revision bigint not null default 1,
 status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','started','revoked')),
 expires_at timestamptz not null default clock_timestamp()+interval '10 minutes',
 unique(host_id,operation_id),check(host_id<>guest_id)
);
alter table connected_identity_private.workout_lobbies enable row level security;
revoke all on connected_identity_private.workout_lobbies from public,anon,authenticated;
create function connected_identity_private.lobby_access(l connected_identity_private.workout_lobbies)
returns boolean language sql volatile security invoker set search_path='' as $$
 select l.status in ('pending','accepted','started')
 and (l.status='started' or l.expires_at>clock_timestamp())
 and connected_identity_private.social_active(l.host_id)
 and connected_identity_private.social_active(l.guest_id)
 and not connected_identity_private.pair_blocked(l.host_id,l.guest_id)
 and exists(select 1 from connected_identity_private.friendships f
 where f.pair_a=least(l.host_id,l.guest_id) and f.pair_b=greatest(l.host_id,l.guest_id)
 and f.request_id=l.friendship_id and f.status='accepted')
$$;
create function connected_identity_private.lobby_json(l connected_identity_private.workout_lobbies,a uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('lobbyId',l.lobby_id,'revision',l.revision,'status',l.status,
 'direction',case when a=l.host_id then 'outgoing' else 'incoming' end,
 'expiresAt',l.expires_at,'peer',jsonb_build_object('publicId',p.public_id,'handle',p.handle,'displayName',p.display_name))
 from connected_identity_private.profiles p where p.owner_id=case when a=l.host_id then l.guest_id else l.host_id end
$$;
-- A friendship loss or opt-out permanently invalidates its existing lobbies.
-- Never reactivate an old invite by re-friending or enabling a profile.
create function connected_identity_private.revoke_lobbies_friend()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.status='accepted' and (new.status<>'accepted' or new.request_id<>old.request_id) then
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1
 where friendship_id=old.request_id and status in ('pending','accepted','started');
 end if;
 return new;
end $$;
create trigger revoke_workout_lobbies_friend after update on connected_identity_private.friendships
for each row execute function connected_identity_private.revoke_lobbies_friend();
create function connected_identity_private.revoke_lobbies_profile()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.opted_in and not new.opted_in then
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1
 where new.owner_id in(host_id,guest_id) and status in ('pending','accepted','started');
 end if;
 return new;
end $$;
create trigger revoke_workout_lobbies_profile after update of opted_in on connected_identity_private.profiles
for each row execute function connected_identity_private.revoke_lobbies_profile();
create function connected_identity_private.revoke_lobbies_entitlement()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if not new.enabled or not old.enabled or old.valid_until<=clock_timestamp() or new.valid_until<=clock_timestamp() then
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1
 where new.owner_id in(host_id,guest_id) and status in ('pending','accepted','started');
 end if;
 return new;
end $$;
create trigger revoke_workout_lobbies_entitlement after update on connected_identity_private.entitlements
for each row execute function connected_identity_private.revoke_lobbies_entitlement();

-- Occupancy is distinct from read authorization. Legacy prestart lobbies
-- retain their original one-outstanding/live rule until drop-in is installed.
create function connected_identity_private.lobby_occupies(l connected_identity_private.workout_lobbies,a uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select a in(l.host_id,l.guest_id) and connected_identity_private.lobby_access(l)
 and (l.status<>'started' or exists(select 1 from connected_fixture_private.sessions s where s.session_id=l.lobby_id::text and s.status='active'))
$$;
revoke all on function connected_identity_private.lobby_occupies(connected_identity_private.workout_lobbies,uuid) from public,anon,authenticated;

create function connected_identity_api.invite_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); b uuid; f uuid; l connected_identity_private.workout_lobbies%rowtype; slot jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null or not connected_identity_private.social_active(a) then raise exception 'access denied' using errcode='42501'; end if;
 if p_operation is null or jsonb_typeof(p_slots) is distinct from 'array' or octet_length(p_slots::text)>32768
 then raise exception 'invalid plan' using errcode='22023'; end if;
 if jsonb_array_length(p_slots) not between 1 and 80 then raise exception 'invalid plan' using errcode='22023'; end if;
 for slot in select value from jsonb_array_elements(p_slots) loop
 perform connected_fixture_private.validate_slot(slot);
 end loop;
 if (select count(distinct x->>'slotId') from jsonb_array_elements(p_slots) x)<>jsonb_array_length(p_slots)
 then raise exception 'duplicate slot' using errcode='22023'; end if;
 select owner_id into b from connected_identity_private.profiles where public_id=p_peer;
 select request_id into f from connected_identity_private.friendships
 where pair_a=least(a,b) and pair_b=greatest(a,b) and status='accepted';
 if b is null or b=a or f is null or not connected_identity_private.social_active(b) or connected_identity_private.pair_blocked(a,b)
 then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=a and operation_id=p_operation;
 if found then
  if l.guest_id<>b or l.slots is distinct from p_slots then raise exception 'operation reused' using errcode='22023'; end if;
  if not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
  return connected_identity_private.lobby_json(l,a);
 end if;
 -- Initial slice: one outstanding/live co-op per account, no parallel lobby.
 if exists(select 1 from connected_identity_private.workout_lobbies q
 where connected_identity_private.lobby_occupies(q,a) or connected_identity_private.lobby_occupies(q,b))
 then raise exception 'workout already pending or active' using errcode='55000'; end if;
 insert into connected_identity_private.workout_lobbies(host_id,guest_id,friendship_id,operation_id,slots)
 values(a,b,f,p_operation,p_slots) returning * into l;
 return connected_identity_private.lobby_json(l,a);
end $$;
create function connected_identity_api.workout_lobbies()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if a is null or not connected_identity_private.social_active(a) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.lobby_json(l,a) order by l.expires_at),'[]'::jsonb) into result
 from connected_identity_private.workout_lobbies l where a in(l.host_id,l.guest_id)
 and connected_identity_private.lobby_access(l)
 and (l.status<>'started' or exists(select 1 from connected_fixture_private.sessions s where s.session_id=l.lobby_id::text and s.status='active'));
 return result;
end $$;
create function connected_identity_api.respond_workout(p_lobby uuid,p_revision bigint,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype; next_status text;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and a in(host_id,guest_id) for update;
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 if p_action='accept' and a=l.guest_id and l.status='pending' and connected_identity_private.lobby_access(l) then next_status:='accepted';
 elsif p_action='decline' and a=l.guest_id and l.status in ('pending','accepted') then next_status:='declined';
 elsif p_action='cancel' and a=l.host_id and l.status in ('pending','accepted') then next_status:='cancelled';
 else raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='40001'; end if;
 update connected_identity_private.workout_lobbies set status=next_status,revision=revision+1 where lobby_id=p_lobby returning * into l;
 if next_status='accepted' then return connected_identity_private.lobby_json(l,a); end if;
 return jsonb_build_object('status',next_status);
end $$;
create function connected_identity_api.start_workout(p_lobby uuid,p_revision bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a uuid:=auth.uid(); l connected_identity_private.workout_lobbies%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if a is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and host_id=a for update;
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 if l.status='started' and p_revision=l.revision-1 then return jsonb_build_object('sessionId',l.lobby_id,'status','started'); end if;
 if l.status<>'accepted' then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from l.revision then raise exception 'stale revision' using errcode='40001'; end if;
 -- Existing session fixture FK needs compatibility rows. They are not
 -- authority: integrated sessions use current identity graph below.
 insert into connected_fixture_private.accounts(owner_id,eligible) values(l.host_id,true),(l.guest_id,true)
 on conflict(owner_id) do update set eligible=true;
 insert into connected_fixture_private.sessions(session_id,host_id,status,slots) values(l.lobby_id::text,l.host_id,'active',l.slots);
 insert into connected_fixture_private.members(session_id,owner_id,participant_id,workout_id,role,status)
 values(l.lobby_id::text,l.host_id,gen_random_uuid()::text,gen_random_uuid()::text,'host','active'),
 (l.lobby_id::text,l.guest_id,gen_random_uuid()::text,gen_random_uuid()::text,'participant','active');
 update connected_identity_private.workout_lobbies set status='started',revision=revision+1 where lobby_id=p_lobby;
 return jsonb_build_object('sessionId',l.lobby_id,'status','started');
end $$;
-- Existing active-session command and snapshot functions call can_read.
-- Preserve old isolated regression fixtures, but new lobby sessions use
-- the actual identity/friendship source instead of seeded relationship flags.
alter function connected_fixture_private.can_read(text,uuid) rename to legacy_can_read;
create function connected_fixture_private.can_read(p_session text,p_actor uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare l connected_identity_private.workout_lobbies%rowtype;
begin
 select * into l from connected_identity_private.workout_lobbies where lobby_id::text=p_session;
 if not found then return connected_fixture_private.legacy_can_read(p_session,p_actor); end if;
 return l.status='started' and p_actor in(l.host_id,l.guest_id)
 and connected_identity_private.lobby_access(l)
 and exists(select 1 from connected_fixture_private.members m where m.session_id=p_session and m.owner_id=p_actor and m.status in('active','finished'));
end $$;
revoke all on function connected_fixture_private.can_read(text,uuid),connected_fixture_private.legacy_can_read(text,uuid) from public,anon,authenticated;
revoke all on function connected_identity_private.lobby_access(connected_identity_private.workout_lobbies),connected_identity_private.lobby_json(connected_identity_private.workout_lobbies,uuid),connected_identity_private.revoke_lobbies_friend(),connected_identity_private.revoke_lobbies_profile(),connected_identity_private.revoke_lobbies_entitlement() from public,anon,authenticated;
revoke all on function connected_identity_api.invite_workout(uuid,uuid,jsonb),connected_identity_api.workout_lobbies(),connected_identity_api.respond_workout(uuid,bigint,text),connected_identity_api.start_workout(uuid,bigint) from public,anon,authenticated;
grant execute on function connected_identity_api.invite_workout(uuid,uuid,jsonb),connected_identity_api.workout_lobbies(),connected_identity_api.respond_workout(uuid,bigint,text),connected_identity_api.start_workout(uuid,bigint) to authenticated;
commit;
