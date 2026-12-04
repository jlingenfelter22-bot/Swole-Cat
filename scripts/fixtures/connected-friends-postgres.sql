-- Phase 02a isolated fixture only. Uses existing identity schema and mock auth.
begin;
set local role connected_fixture_owner;
create table connected_identity_private.friendships(
 pair_a uuid not null references connected_identity_private.profiles(owner_id),
 pair_b uuid not null references connected_identity_private.profiles(owner_id),
 request_id uuid not null unique default gen_random_uuid(),
 requester uuid not null,
 status text not null check(status in ('pending','accepted','declined','cancelled','removed')),
 revision bigint not null check(revision between 1 and 9007199254740990),
 changed_at timestamptz not null default clock_timestamp(),
 primary key(pair_a,pair_b),check(pair_a<pair_b),check(requester in(pair_a,pair_b))
);
create index friendship_pair_b on connected_identity_private.friendships(pair_b);
alter table connected_identity_private.friendships enable row level security;
revoke all on connected_identity_private.friendships from public,anon,authenticated;
create function connected_identity_private.social_active(p uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select connected_identity_private.eligible(p) and exists(select 1 from connected_identity_private.profiles where owner_id=p and opted_in)
$$;
create function connected_identity_private.pair_blocked(a uuid,b uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from connected_identity_private.blocks x where (x.blocker=a and x.blocked=b) or (x.blocker=b and x.blocked=a))
$$;
create function connected_identity_private.friend_json(f connected_identity_private.friendships,actor uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('requestId',f.request_id,'revision',f.revision,'status',f.status,
  'direction',case when f.requester=actor then 'outgoing' else 'incoming' end,
  'profile',jsonb_build_object('publicId',p.public_id,'handle',p.handle,'displayName',p.display_name))
 from connected_identity_private.profiles p where p.owner_id=case when f.pair_a=actor then f.pair_b else f.pair_a end
$$;
-- Opt-out cancels pending requests; existing accepted connections stay hidden
-- while access is disabled. Re-enable does not restore discovery.
create function connected_identity_private.cancel_pending_on_optout()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.opted_in and not new.opted_in then
  update connected_identity_private.friendships set status='cancelled',revision=revision+1,changed_at=clock_timestamp()
  where new.owner_id in(pair_a,pair_b) and status='pending';
 end if;
 return new;
end $$;
create trigger connected_cancel_pending after update of opted_in on connected_identity_private.profiles
for each row execute function connected_identity_private.cancel_pending_on_optout();

create function connected_identity_api.friends()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if actor is null or not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(connected_identity_private.friend_json(f,actor) order by f.changed_at desc,f.request_id),'[]'::jsonb) into result
 from connected_identity_private.friendships f
 where actor in(f.pair_a,f.pair_b) and f.status in('pending','accepted')
 and connected_identity_private.social_active(case when f.pair_a=actor then f.pair_b else f.pair_a end)
 and not connected_identity_private.pair_blocked(f.pair_a,f.pair_b);
 return result;
end $$;
create function connected_identity_api.request_friend(p_public_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); peer uuid; f connected_identity_private.friendships%rowtype;
begin
 -- Coarse fixture graph lock serializes request/accept/block/opt-out. No
 -- client-controlled actor or role. Production needs scoped locks/quotas.
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if actor is null or not connected_identity_private.social_active(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select owner_id into peer from connected_identity_private.profiles where public_id=p_public_id;
 if peer is null or peer=actor or not connected_identity_private.social_active(peer)
 or connected_identity_private.pair_blocked(actor,peer) then raise exception 'access denied' using errcode='42501'; end if;
 select * into f from connected_identity_private.friendships where pair_a=least(actor,peer) and pair_b=greatest(actor,peer);
 if found and f.status in('pending','accepted') then return connected_identity_private.friend_json(f,actor); end if;
 if not exists(select 1 from connected_identity_private.profiles where owner_id=peer and discoverable) then raise exception 'access denied' using errcode='42501'; end if;
 if f.request_id is not null and f.changed_at>clock_timestamp()-interval '60 seconds' then raise exception 'try later' using errcode='54000'; end if;
 if (select count(*) from connected_identity_private.friendships where actor in(pair_a,pair_b) and status in('pending','accepted'))>=100
 or (select count(*) from connected_identity_private.friendships where peer in(pair_a,pair_b) and status in('pending','accepted'))>=100
 or (select count(*) from connected_identity_private.friendships where requester=actor and status='pending')>=20
 then raise exception 'relationship limit' using errcode='54000'; end if;
 insert into connected_identity_private.friendships(pair_a,pair_b,requester,status,revision)
 values(least(actor,peer),greatest(actor,peer),actor,'pending',1)
 on conflict(pair_a,pair_b) do update set request_id=gen_random_uuid(),requester=actor,status='pending',revision=1,changed_at=clock_timestamp()
 returning * into f;
 return connected_identity_private.friend_json(f,actor);
end $$;
create function connected_identity_api.respond_friend(p_request uuid,p_revision bigint,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); peer uuid; f connected_identity_private.friendships%rowtype; next_status text;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 select * into f from connected_identity_private.friendships where request_id=p_request and actor in(pair_a,pair_b);
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 peer:=case when f.pair_a=actor then f.pair_b else f.pair_a end;
 if p_action='accept' and f.status='pending' and f.requester<>actor and connected_identity_private.social_active(actor)
 and connected_identity_private.social_active(peer) and not connected_identity_private.pair_blocked(actor,peer) then next_status:='accepted';
 elsif p_action='decline' and f.status='pending' and f.requester<>actor then next_status:='declined';
 elsif p_action='cancel' and f.status='pending' and f.requester=actor then next_status:='cancelled';
 elsif p_action='remove' and f.status='accepted' then next_status:='removed';
 else raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from f.revision then raise exception 'stale revision' using errcode='40001'; end if;
 update connected_identity_private.friendships set status=next_status,revision=revision+1,changed_at=clock_timestamp()
 where request_id=p_request returning * into f;
 -- Terminal privacy actions return no counterpart data.
 if next_status<>'accepted' then return jsonb_build_object('status',next_status); end if;
 return connected_identity_private.friend_json(f,actor);
end $$;
create function connected_identity_api.block_friend(p_public_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); peer uuid;
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if actor is null or not exists(select 1 from connected_identity_private.profiles where owner_id=actor) then raise exception 'access denied' using errcode='42501'; end if;
 select owner_id into peer from connected_identity_private.profiles where public_id=p_public_id;
 if peer is null or peer=actor or not (
 exists(select 1 from connected_identity_private.friendships where pair_a=least(actor,peer) and pair_b=greatest(actor,peer))
 or exists(select 1 from connected_identity_private.blocks where blocker=actor and blocked=peer)
 or (connected_identity_private.social_active(actor) and connected_identity_private.social_active(peer)
 and exists(select 1 from connected_identity_private.profiles where owner_id=peer and discoverable)
 and not connected_identity_private.pair_blocked(actor,peer)))
 then raise exception 'access denied' using errcode='42501'; end if;
 insert into connected_identity_private.blocks values(actor,peer) on conflict do nothing;
 update connected_identity_private.friendships set status='removed',revision=revision+1,changed_at=clock_timestamp()
 where pair_a=least(actor,peer) and pair_b=greatest(actor,peer) and status in('pending','accepted');
 return true;
end $$;
create function connected_identity_api.unblock_friend(p_public_id uuid)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 delete from connected_identity_private.blocks b using connected_identity_private.profiles p
 where b.blocker=actor and b.blocked=p.owner_id and p.public_id=p_public_id;
 return true; -- no reverse-block disclosure; never restores friendship.
end $$;
-- Own block management only. Return immutable handle, not a blocked user's
-- fresh display name, activity or reverse-block status.
create function connected_identity_api.own_blocks()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if actor is null or not exists(select 1 from connected_identity_private.profiles where owner_id=actor)
 then raise exception 'access denied' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('publicId',p.public_id,'handle',p.handle) order by p.handle),'[]'::jsonb) into result
 from connected_identity_private.blocks b join connected_identity_private.profiles p on p.owner_id=b.blocked
 where b.blocker=actor;
 if jsonb_array_length(result)>1000 then raise exception 'block list limit' using errcode='54000'; end if;
 return result;
end $$;
revoke all on function connected_identity_api.own_blocks() from public,anon,authenticated;
grant execute on function connected_identity_api.own_blocks() to authenticated;
revoke all on function connected_identity_private.social_active(uuid),connected_identity_private.pair_blocked(uuid,uuid),connected_identity_private.friend_json(connected_identity_private.friendships,uuid),connected_identity_private.cancel_pending_on_optout() from public,anon,authenticated;
revoke all on function connected_identity_api.friends(),connected_identity_api.request_friend(uuid),connected_identity_api.respond_friend(uuid,bigint,text),connected_identity_api.block_friend(uuid),connected_identity_api.unblock_friend(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.friends(),connected_identity_api.request_friend(uuid),connected_identity_api.respond_friend(uuid,bigint,text),connected_identity_api.block_friend(uuid),connected_identity_api.unblock_friend(uuid) to authenticated;
commit;
