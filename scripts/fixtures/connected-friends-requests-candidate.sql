-- D155 review fixture: actual-provider friend requests; no hosted application.
begin;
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
commit;
