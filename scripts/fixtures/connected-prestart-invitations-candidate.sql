-- D161 review fixture: pre-start invitations only. No session launch.
begin;
create table connected_identity_private.workout_lobbies(
 lobby_id uuid primary key default gen_random_uuid(),
 host_id uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 guest_id uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 friendship_id uuid not null,
 operation_id uuid not null,
 slots jsonb not null,
 status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','revoked')),
 revision bigint not null default 1 check(revision between 1 and 9007199254740990),
 created_at timestamptz not null,
 changed_at timestamptz not null,
 expires_at timestamptz not null,
 unique(host_id,operation_id),check(host_id<>guest_id),
 check(expires_at>created_at),check(expires_at<=created_at+interval '10 minutes'),
 check(changed_at>=created_at)
);
create index workout_lobbies_guest_idx on connected_identity_private.workout_lobbies(guest_id);
create index workout_lobbies_friendship_idx on connected_identity_private.workout_lobbies(friendship_id);
create table connected_identity_private.workout_invite_budget(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 day_bucket bigint not null,used integer not null check(used between 1 and 20)
);
alter table connected_identity_private.workout_lobbies enable row level security;
alter table connected_identity_private.workout_invite_budget enable row level security;
revoke all on connected_identity_private.workout_lobbies,connected_identity_private.workout_invite_budget from public,anon,authenticated;

create function connected_identity_private.lobby_access(l connected_identity_private.workout_lobbies)
returns boolean language sql volatile security invoker set search_path='' as $lobby$
 select l.status in ('pending','accepted') and l.expires_at>clock_timestamp()
 and connected_identity_private.workout_invite_friendship(l.host_id,l.guest_id) is not distinct from l.friendship_id
$lobby$;
create function connected_identity_private.lobby_json(l connected_identity_private.workout_lobbies,actor uuid)
returns jsonb language sql stable security invoker set search_path='' as $lobby$
 select jsonb_build_object('lobbyId',l.lobby_id,'revision',l.revision,'status',l.status,
 'direction',case when actor=l.host_id then 'outgoing' else 'incoming' end,
 'expiresAt',l.expires_at,'peer',jsonb_build_object('publicId',p.public_id,'handle',p.handle))
 from connected_identity_private.profiles p
 where p.owner_id=case when actor=l.host_id then l.guest_id else l.host_id end
$lobby$;

-- Permanent revocation. Existing graph mutations already hold the shared
-- graph's exclusive fence. Trigger helpers are private, never RPCs.
create function connected_identity_private.revoke_prestart_friend()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if old.status<>'accepted' or (new.status='accepted' and new.request_id=old.request_id) then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where friendship_id=old.request_id and status in ('pending','accepted');
 return null;
end $lobby$;
create trigger revoke_prestart_friend after update or delete on connected_identity_private.friendships
 for each row execute function connected_identity_private.revoke_prestart_friend();
create function connected_identity_private.revoke_prestart_profile()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if old.opted_in and not new.opted_in then
  update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
  where new.owner_id in(host_id,guest_id) and status in ('pending','accepted');
 end if;
 return null;
end $lobby$;
create trigger revoke_prestart_profile after update of opted_in on connected_identity_private.profiles
 for each row execute function connected_identity_private.revoke_prestart_profile();
-- A renewal cannot revive an invitation after a gap or shortened access.
-- The creation-time absolute expiry is also capped at both access deadlines.
create function connected_identity_private.revoke_prestart_access()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if new.enabled and old.enabled and old.valid_until>clock_timestamp()
    and new.valid_until>=old.valid_until then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where old.owner_id in(host_id,guest_id) and status in ('pending','accepted');
 return null;
end $lobby$;
create trigger revoke_prestart_entitlement after update or delete on connected_identity_private.entitlements
 for each row execute function connected_identity_private.revoke_prestart_access();
create trigger revoke_prestart_allowlist after update or delete on connected_identity_private.tester_allowlist
 for each row execute function connected_identity_private.revoke_prestart_access();
create function connected_identity_private.revoke_prestart_rollout()
returns trigger language plpgsql security definer set search_path='' as $lobby$
begin
 if tg_op='UPDATE' then
  if new.enabled and old.enabled and new.expected_issuer is not distinct from old.expected_issuer then return null; end if;
 end if;
 update connected_identity_private.workout_lobbies set status='revoked',revision=revision+1,changed_at=clock_timestamp()
 where status in ('pending','accepted');
 return null;
end $lobby$;
create trigger revoke_prestart_rollout after update or delete on connected_identity_private.rollout_control
 for each row execute function connected_identity_private.revoke_prestart_rollout();
create trigger revoke_prestart_rollout_truncate after truncate on connected_identity_private.rollout_control
 for each statement execute function connected_identity_private.revoke_prestart_rollout();
create trigger revoke_prestart_entitlement_truncate after truncate on connected_identity_private.entitlements
 for each statement execute function connected_identity_private.revoke_prestart_rollout();
create trigger revoke_prestart_allowlist_truncate after truncate on connected_identity_private.tester_allowlist
 for each statement execute function connected_identity_private.revoke_prestart_rollout();

create function connected_identity_private.invite_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; peer uuid; f uuid; l connected_identity_private.workout_lobbies%rowtype;
 now_at timestamptz; deadline timestamptz; day_no bigint; n integer;
begin
 actor:=connected_identity_private.social_write_actor();
 if p_operation is null then raise exception 'invalid operation' using errcode='22023'; end if;
 perform connected_identity_private.validate_workout_plan(p_slots);
 select owner_id into peer from connected_identity_private.profiles where public_id=p_peer;
 f:=connected_identity_private.workout_invite_friendship(actor,peer);
 if f is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=actor and operation_id=p_operation;
 if found then
  if l.guest_id<>peer or l.slots is distinct from p_slots then raise exception 'operation reused' using errcode='22023'; end if;
  if not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
  return connected_identity_private.lobby_json(l,actor);
 end if;
 now_at:=clock_timestamp();
 if exists(select 1 from connected_identity_private.workout_lobbies x
   where (actor in(x.host_id,x.guest_id) or peer in(x.host_id,x.guest_id))
   and connected_identity_private.lobby_access(x))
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
create function connected_identity_private.workout_lobbies()
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; result jsonb;
begin
 actor:=connected_identity_private.social_read_actor();
 if not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.lobby_json(l,actor) order by l.expires_at),'[]'::jsonb) into result
 from connected_identity_private.workout_lobbies l
 where actor in(l.host_id,l.guest_id) and connected_identity_private.lobby_access(l);
 if jsonb_array_length(result)>1 then raise exception 'invitation limit' using errcode='54000'; end if;
 return result;
end $lobby$;
create function connected_identity_private.preview_workout_invite(p_lobby uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype;
begin
 actor:=connected_identity_private.social_read_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and actor in(host_id,guest_id);
 if not found or not connected_identity_private.lobby_access(l) then raise exception 'access denied' using errcode='42501'; end if;
 return jsonb_build_object('lobbyId',l.lobby_id,'revision',l.revision,'slots',l.slots);
end $lobby$;
create function connected_identity_private.respond_workout(p_lobby uuid,p_revision bigint,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $lobby$
declare actor uuid; l connected_identity_private.workout_lobbies%rowtype; next_status text;
begin
 actor:=connected_identity_private.social_write_actor();
 select * into l from connected_identity_private.workout_lobbies where lobby_id=p_lobby and actor in(host_id,guest_id);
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
revoke all on function connected_identity_private.lobby_access(connected_identity_private.workout_lobbies),
 connected_identity_private.lobby_json(connected_identity_private.workout_lobbies,uuid),
 connected_identity_private.revoke_prestart_friend(),connected_identity_private.revoke_prestart_profile(),
 connected_identity_private.revoke_prestart_access(),connected_identity_private.revoke_prestart_rollout(),
 connected_identity_private.invite_workout(uuid,uuid,jsonb),connected_identity_private.workout_lobbies(),
 connected_identity_private.preview_workout_invite(uuid),connected_identity_private.respond_workout(uuid,bigint,text)
 from public,anon,authenticated;
create function connected_identity_api.invite_workout(p_peer uuid,p_operation uuid,p_slots jsonb)
returns jsonb language sql volatile security invoker set search_path='' as $lobby$ select connected_identity_private.invite_workout(p_peer,p_operation,p_slots) $lobby$;
create function connected_identity_api.workout_lobbies()
returns jsonb language sql volatile security invoker set search_path='' as $lobby$ select connected_identity_private.workout_lobbies() $lobby$;
create function connected_identity_api.preview_workout_invite(p_lobby uuid)
returns jsonb language sql volatile security invoker set search_path='' as $lobby$ select connected_identity_private.preview_workout_invite(p_lobby) $lobby$;
create function connected_identity_api.respond_workout(p_lobby uuid,p_revision bigint,p_action text)
returns jsonb language sql volatile security invoker set search_path='' as $lobby$ select connected_identity_private.respond_workout(p_lobby,p_revision,p_action) $lobby$;
revoke all on function connected_identity_api.invite_workout(uuid,uuid,jsonb),connected_identity_api.workout_lobbies(),
 connected_identity_api.preview_workout_invite(uuid),connected_identity_api.respond_workout(uuid,bigint,text)
 from public,anon,authenticated;
grant execute on function connected_identity_api.invite_workout(uuid,uuid,jsonb),connected_identity_api.workout_lobbies(),
 connected_identity_api.preview_workout_invite(uuid),connected_identity_api.respond_workout(uuid,bigint,text),
 connected_identity_private.invite_workout(uuid,uuid,jsonb),connected_identity_private.workout_lobbies(),
 connected_identity_private.preview_workout_invite(uuid),connected_identity_private.respond_workout(uuid,bigint,text)
 to authenticated;
commit;
