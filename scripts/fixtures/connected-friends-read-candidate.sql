-- Review fixture: additive Friends read foundation only, no hosted application.
begin;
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
commit;
