begin;
-- Source: connected-friends-read-candidate.sql
create table connected_identity_private.friendships(
 pair_a uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 pair_b uuid not null references connected_identity_private.profiles(owner_id) on delete cascade,
 request_id uuid not null unique default gen_random_uuid(),
 requester uuid not null,
 status text not null check(status in ('pending','accepted','declined','cancelled','removed','expired')),
 revision bigint not null check(revision between 1 and 9007199254740990),
 changed_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz,
 primary key(pair_a,pair_b),
 check(pair_a<pair_b),check(requester in(pair_a,pair_b)),
 check((status='pending' and expires_at is not null) or (status<>'pending' and expires_at is null)),
 check(expires_at is null or expires_at>changed_at)
);
create index friendships_pair_b_idx on connected_identity_private.friendships(pair_b);
alter table connected_identity_private.friendships enable row level security;
revoke all on connected_identity_private.friendships from public,anon,authenticated;

create function connected_identity_private.social_read_actor()
returns uuid language plpgsql volatile security invoker set search_path='' as $friend$
declare actor uuid:=auth.uid();
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if actor is null or not exists(select 1 from auth.sessions s where s.id::text=auth.jwt()->>'session_id' and s.user_id=actor)
 or not connected_identity_private.token_context_allowed()
 or not connected_identity_private.rollout_allowed(actor)
 then raise exception 'access denied' using errcode='42501'; end if;
 return actor;
end $friend$;
create function connected_identity_private.social_active(p uuid)
returns boolean language sql volatile security invoker set search_path='' as $friend$
 select connected_identity_private.eligible(p) and exists(
 select 1 from connected_identity_private.profiles where owner_id=p and opted_in)
$friend$;
create function connected_identity_private.pair_blocked(a uuid,b uuid)
returns boolean language sql stable security invoker set search_path='' as $friend$
 select exists(select 1 from connected_identity_private.blocks x
 where (x.blocker=a and x.blocked=b) or (x.blocker=b and x.blocked=a))
$friend$;

create function connected_identity_private.friends()
returns jsonb language plpgsql volatile security definer set search_path='' as $friend$
declare actor uuid; result jsonb;
begin
 actor:=connected_identity_private.social_read_actor();
 if not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(q.item order by q.changed_at desc,q.request_id),'[]'::jsonb) into result
 from (
  select f.changed_at,f.request_id,jsonb_build_object(
    'requestId',f.request_id,'revision',f.revision,'status',f.status,
    'direction',case when f.requester=actor then 'outgoing' else 'incoming' end,
    'profile',jsonb_build_object('publicId',p.public_id,'handle',p.handle)) item
  from connected_identity_private.friendships f
  join connected_identity_private.profiles p on p.owner_id=case when f.pair_a=actor then f.pair_b else f.pair_a end
  where actor in(f.pair_a,f.pair_b) and (f.status='accepted' or (f.status='pending' and f.expires_at>clock_timestamp()))
    and connected_identity_private.social_active(p.owner_id)
    and not connected_identity_private.pair_blocked(f.pair_a,f.pair_b)
  order by f.changed_at desc,f.request_id limit 101
 ) q;
 if jsonb_array_length(result)>100 then raise exception 'relationship limit' using errcode='54000'; end if;
 return result;
end $friend$;
-- Own privacy controls remain readable after entitlement/participation loss,
-- provided the real session and tester rollout are still authorized.
create function connected_identity_private.own_blocks()
returns jsonb language plpgsql volatile security definer set search_path='' as $friend$
declare actor uuid; result jsonb;
begin
 actor:=connected_identity_private.social_read_actor();
 if not exists(select 1 from connected_identity_private.profiles where owner_id=actor) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(q.item order by q.handle),'[]'::jsonb) into result
 from (
  select p.handle,jsonb_build_object('publicId',p.public_id,'handle',p.handle) item
  from connected_identity_private.blocks b join connected_identity_private.profiles p on p.owner_id=b.blocked
  where b.blocker=actor order by p.handle limit 1001
 ) q;
 if jsonb_array_length(result)>1000 then raise exception 'block list limit' using errcode='54000'; end if;
 return result;
end $friend$;
revoke all on function connected_identity_private.social_read_actor(),connected_identity_private.social_active(uuid),
 connected_identity_private.pair_blocked(uuid,uuid),connected_identity_private.friends(),connected_identity_private.own_blocks()
 from public,anon,authenticated;
create function connected_identity_api.friends()
returns jsonb language sql volatile security invoker set search_path='' as $friend$ select connected_identity_private.friends() $friend$;
create function connected_identity_api.own_blocks()
returns jsonb language sql volatile security invoker set search_path='' as $friend$ select connected_identity_private.own_blocks() $friend$;
revoke all on function connected_identity_api.friends(),connected_identity_api.own_blocks() from public,anon,authenticated;
grant execute on function connected_identity_api.friends(),connected_identity_api.own_blocks(),
 connected_identity_private.friends(),connected_identity_private.own_blocks() to authenticated;

-- Source: connected-friends-requests-candidate.sql
-- Same graph fence used by identity opt-out and rollout controls. Serialize
-- entitlement changes too, so a queued request cannot pass a committed revoke.
create trigger connected_entitlement_fence before insert or update or delete or truncate
on connected_identity_private.entitlements for each statement
execute function connected_identity_private.rollout_write_fence();

create table connected_identity_private.friend_request_budget(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 day_bucket bigint not null,
 used integer not null check(used between 1 and 20)
);
alter table connected_identity_private.friend_request_budget enable row level security;
revoke all on connected_identity_private.friend_request_budget from public,anon,authenticated;

create function connected_identity_private.social_write_actor()
returns uuid language plpgsql volatile security invoker set search_path='' as $friend$
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 return connected_identity_private.social_read_actor();
end $friend$;

create function connected_identity_private.friend_json(f connected_identity_private.friendships, actor uuid)
returns jsonb language sql stable security invoker set search_path='' as $friend$
 select jsonb_build_object('requestId',f.request_id,'revision',f.revision,'status',f.status,
 'direction',case when f.requester=actor then 'outgoing' else 'incoming' end,
 'profile',jsonb_build_object('publicId',p.public_id,'handle',p.handle))
 from connected_identity_private.profiles p
 where p.owner_id=case when f.pair_a=actor then f.pair_b else f.pair_a end
$friend$;

-- Opt-out cancels pending consent; accepted relationships are retained but
-- hidden by the read gate. Re-enabling never accepts a cancelled request.
create function connected_identity_private.cancel_pending_on_optout()
returns trigger language plpgsql security invoker set search_path='' as $friend$
begin
 if old.opted_in and not new.opted_in then
  update connected_identity_private.friendships set status='cancelled',
   revision=revision+1,changed_at=clock_timestamp(),expires_at=null
  where new.owner_id in(pair_a,pair_b) and status='pending';
 end if;
 return new;
end $friend$;
create trigger connected_cancel_pending after update of opted_in
on connected_identity_private.profiles for each row
execute function connected_identity_private.cancel_pending_on_optout();

create function connected_identity_private.request_friend(p_public_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $friend$
declare actor uuid; peer uuid; f connected_identity_private.friendships%rowtype;
 now_at timestamptz; day_no bigint; n integer;
begin
 actor:=connected_identity_private.social_write_actor();
 if not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select owner_id into peer from connected_identity_private.profiles where public_id=p_public_id;
 if peer is null or peer=actor or not connected_identity_private.social_active(peer)
 or connected_identity_private.pair_blocked(actor,peer)
 then raise exception 'access denied' using errcode='42501'; end if;
 now_at:=clock_timestamp();
 select * into f from connected_identity_private.friendships where pair_a=least(actor,peer) and pair_b=greatest(actor,peer);
 if found and (f.status='accepted' or (f.status='pending' and f.expires_at>now_at))
 then return connected_identity_private.friend_json(f,actor); end if;
 if not exists(select 1 from connected_identity_private.profiles where owner_id=peer and discoverable)
 then raise exception 'access denied' using errcode='42501'; end if;
 if f.request_id is not null and
 (case when f.status='pending' then f.expires_at else f.changed_at end)>now_at-interval '60 seconds'
 then raise exception 'try later' using errcode='54000'; end if;
 if (select count(*) from connected_identity_private.friendships where actor in(pair_a,pair_b)
     and (status='accepted' or (status='pending' and expires_at>now_at)))>=100
 or (select count(*) from connected_identity_private.friendships where peer in(pair_a,pair_b)
     and (status='accepted' or (status='pending' and expires_at>now_at)))>=100
 or (select count(*) from connected_identity_private.friendships where requester=actor and status='pending' and expires_at>now_at)>=20
 then raise exception 'relationship limit' using errcode='54000'; end if;
 -- UTC fixed-day quota for successful new requests, not a rolling limit.
 -- Denials and idempotent existing relationships do not consume it.
 day_no:=floor(extract(epoch from now_at)/86400)::bigint;
 insert into connected_identity_private.friend_request_budget as q(owner_id,day_bucket,used)
 values(actor,day_no,1) on conflict(owner_id) do update
 set day_bucket=excluded.day_bucket,used=case when q.day_bucket=excluded.day_bucket then q.used+1 else 1 end
 where q.day_bucket<>excluded.day_bucket or q.used<20
 returning used into n;
 if not found then raise exception 'request limit' using errcode='54000'; end if;
 insert into connected_identity_private.friendships(pair_a,pair_b,requester,status,revision,changed_at,expires_at)
 values(least(actor,peer),greatest(actor,peer),actor,'pending',1,now_at,now_at+interval '7 days')
 on conflict(pair_a,pair_b) do update set request_id=gen_random_uuid(),requester=actor,status='pending',
 revision=1,changed_at=excluded.changed_at,expires_at=excluded.expires_at
 returning * into f;
 return connected_identity_private.friend_json(f,actor);
end $friend$;

create function connected_identity_private.respond_friend(p_request uuid,p_revision bigint,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $friend$
declare actor uuid; peer uuid; f connected_identity_private.friendships%rowtype; next_status text;
begin
 actor:=connected_identity_private.social_write_actor();
 select * into f from connected_identity_private.friendships where request_id=p_request and actor in(pair_a,pair_b);
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 peer:=case when f.pair_a=actor then f.pair_b else f.pair_a end;
 if p_action='accept' and f.status='pending' and f.requester<>actor and f.expires_at>clock_timestamp()
 and connected_identity_private.social_active(actor) and connected_identity_private.social_active(peer)
 and not connected_identity_private.pair_blocked(actor,peer) then next_status:='accepted';
 elsif p_action='decline' and f.status='pending' and f.requester<>actor then next_status:='declined';
 elsif p_action='cancel' and f.status='pending' and f.requester=actor then next_status:='cancelled';
 elsif p_action='remove' and f.status='accepted' then next_status:='removed';
 else raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from f.revision then raise exception 'stale revision' using errcode='PT409'; end if;
 update connected_identity_private.friendships set status=next_status,revision=revision+1,
 changed_at=clock_timestamp(),expires_at=null where request_id=p_request returning * into f;
 if next_status<>'accepted' then return jsonb_build_object('status',next_status); end if;
 return connected_identity_private.friend_json(f,actor);
end $friend$;
revoke all on function connected_identity_private.social_write_actor(),
 connected_identity_private.friend_json(connected_identity_private.friendships,uuid),
 connected_identity_private.cancel_pending_on_optout(),
 connected_identity_private.request_friend(uuid),connected_identity_private.respond_friend(uuid,bigint,text)
 from public,anon,authenticated;
create function connected_identity_api.request_friend(p_public_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $friend$
 select connected_identity_private.request_friend(p_public_id)
$friend$;
create function connected_identity_api.respond_friend(p_request uuid,p_revision bigint,p_action text)
returns jsonb language sql volatile security invoker set search_path='' as $friend$
 select connected_identity_private.respond_friend(p_request,p_revision,p_action)
$friend$;
revoke all on function connected_identity_api.request_friend(uuid),connected_identity_api.respond_friend(uuid,bigint,text)
 from public,anon,authenticated;
grant execute on function connected_identity_api.request_friend(uuid),connected_identity_api.respond_friend(uuid,bigint,text),
 connected_identity_private.request_friend(uuid),connected_identity_private.respond_friend(uuid,bigint,text) to authenticated;

-- Source: connected-friends-privacy-candidate.sql
create function connected_identity_private.block_friend(p_public_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $friend$
declare actor uuid; peer uuid;
begin
 actor:=connected_identity_private.social_write_actor();
 if not exists(select 1 from connected_identity_private.profiles where owner_id=actor)
 then raise exception 'access denied' using errcode='42501'; end if;
 select owner_id into peer from connected_identity_private.profiles where public_id=p_public_id;
 if peer is null or peer=actor then raise exception 'access denied' using errcode='42501'; end if;
 -- Idempotent owner block, known relationship, or presently discoverable peer.
 -- Do not expose hidden strangers or disclose another user's reverse block.
 if exists(select 1 from connected_identity_private.blocks where blocker=actor and blocked=peer) then return true; end if;
 if not (
 exists(select 1 from connected_identity_private.friendships where pair_a=least(actor,peer) and pair_b=greatest(actor,peer))
 or (connected_identity_private.social_active(actor) and connected_identity_private.social_active(peer)
 and exists(select 1 from connected_identity_private.profiles where owner_id=peer and discoverable)
 and not connected_identity_private.pair_blocked(actor,peer))
 ) then raise exception 'access denied' using errcode='42501'; end if;
 if (select count(*) from connected_identity_private.blocks where blocker=actor)>=1000
 then raise exception 'block list limit' using errcode='54000'; end if;
 insert into connected_identity_private.blocks values(actor,peer);
 update connected_identity_private.friendships set status='removed',revision=revision+1,
 changed_at=clock_timestamp(),expires_at=null
 where pair_a=least(actor,peer) and pair_b=greatest(actor,peer) and status in('pending','accepted');
 return true;
end $friend$;
create function connected_identity_private.unblock_friend(p_public_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $friend$
declare actor uuid;
begin
 actor:=connected_identity_private.social_write_actor();
 if not exists(select 1 from connected_identity_private.profiles where owner_id=actor)
 then raise exception 'access denied' using errcode='42501'; end if;
 delete from connected_identity_private.blocks b using connected_identity_private.profiles p
 where b.blocker=actor and b.blocked=p.owner_id and p.public_id=p_public_id;
 -- Identical result for absent/deleted/other person's block. No restore.
 return true;
end $friend$;
revoke all on function connected_identity_private.block_friend(uuid),connected_identity_private.unblock_friend(uuid)
 from public,anon,authenticated;
create function connected_identity_api.block_friend(p_public_id uuid)
returns boolean language sql volatile security invoker set search_path='' as $friend$ select connected_identity_private.block_friend(p_public_id) $friend$;
create function connected_identity_api.unblock_friend(p_public_id uuid)
returns boolean language sql volatile security invoker set search_path='' as $friend$ select connected_identity_private.unblock_friend(p_public_id) $friend$;
revoke all on function connected_identity_api.block_friend(uuid),connected_identity_api.unblock_friend(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.block_friend(uuid),connected_identity_api.unblock_friend(uuid),
 connected_identity_private.block_friend(uuid),connected_identity_private.unblock_friend(uuid) to authenticated;

commit;
