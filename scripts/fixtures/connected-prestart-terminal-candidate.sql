-- D176 review-only prestart create cancellation. Reuse the existing
-- owner/operation tombstone checked by BOTH creation routes under the
-- social_write_actor transaction fence. Never cancel a started session.
begin;
create function connected_identity_private.cancel_prestart_invite(p_operation uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $prestop$
declare a uuid; l connected_identity_private.workout_lobbies%rowtype;
begin
 a:=connected_identity_private.social_write_actor();
 if p_operation is null or not exists(select 1 from connected_identity_private.profiles where owner_id=a) then
  raise exception 'access denied' using errcode='42501';
 end if;
 select * into l from connected_identity_private.workout_lobbies where host_id=a and operation_id=p_operation;
 if found then
  if l.mode<>'prestart' or exists(select 1 from connected_identity_private.workout_sessions where session_id=l.lobby_id)
  then raise exception 'access denied' using errcode='42501'; end if;
  if l.status in ('pending','accepted') then
   update connected_identity_private.workout_lobbies set status='cancelled',revision=revision+1,changed_at=clock_timestamp() where lobby_id=l.lobby_id;
  elsif l.status not in ('declined','cancelled','revoked') then
   raise exception 'access denied' using errcode='42501';
  end if;
 end if;
 if not exists(select 1 from connected_identity_private.promotion_cancellations where owner_id=a and operation_id=p_operation) then
  if (select count(*) from connected_identity_private.promotion_cancellations where owner_id=a)>=1000 then
   raise exception 'cancellation limit' using errcode='54000';
  end if;
  insert into connected_identity_private.promotion_cancellations values(a,p_operation);
 end if;
 return jsonb_build_object('ownerId',a,'operationId',p_operation,'terminal',true);
end $prestop$;
create function connected_identity_api.cancel_prestart_invite(p_operation uuid)
returns jsonb language sql volatile security invoker set search_path='' as $prestop$
 select connected_identity_private.cancel_prestart_invite(p_operation)
$prestop$;
revoke all on function connected_identity_private.cancel_prestart_invite(uuid),connected_identity_api.cancel_prestart_invite(uuid) from public,anon,authenticated;
grant execute on function connected_identity_private.cancel_prestart_invite(uuid),connected_identity_api.cancel_prestart_invite(uuid) to authenticated;
commit;
