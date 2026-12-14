-- D156 review fixture: owner-scoped block/unblock commands. No hosted application.
begin;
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
