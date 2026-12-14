-- D166 review-only revision reads. No direct table exposure or publication.
begin;
create function connected_identity_private.participation_snapshot(p_session uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $sync$
declare a uuid; s connected_identity_private.workout_sessions%rowtype; l connected_identity_private.workout_lobbies%rowtype;
 m connected_identity_private.workout_members%rowtype; peer connected_identity_private.workout_members%rowtype;
 roster jsonb; st text;
begin
 a:=connected_identity_private.social_read_actor();
 if not connected_identity_private.session_readable(p_session,a) then raise exception 'access denied' using errcode='42501'; end if;
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 select * into strict l from connected_identity_private.workout_lobbies where lobby_id=p_session;
 select * into strict m from connected_identity_private.workout_members where session_id=p_session and owner_id=a;
 select * into peer from connected_identity_private.workout_members where session_id=p_session and owner_id<>a;
 if found then
  st:=case when peer.departed then 'left' else peer.status end;
 elsif l.mode<>'dropin' or l.join_state='joined' then raise exception 'inconsistent membership' using errcode='55000';
 elsif l.join_state='declined' then st:='declined';
 elsif l.join_state='cancelled' or s.status='closed' or m.status<>'active' then st:='ended';
 elsif l.expires_at<=clock_timestamp() then st:='expired';
 else st:='pending';
 end if;
 select jsonb_agg(jsonb_build_object('participantId',participant_id,'role',role,'status',status) order by participant_id)
 into roster from connected_identity_private.workout_members where session_id=p_session and not departed;
 return jsonb_build_object('sessionId',s.session_id,'revision',s.revision,'planRevision',s.plan_revision,'status',s.status,
 'selfParticipantId',m.participant_id,'roster',roster,'peerStatus',st);
end $sync$;
create function connected_identity_private.structure_snapshot(p_session uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $sync$
declare a uuid; s connected_identity_private.workout_sessions%rowtype; snap jsonb; events jsonb;
begin
 a:=connected_identity_private.social_read_actor();
 if not connected_identity_private.session_readable(p_session,a) then raise exception 'access denied' using errcode='42501'; end if;
 -- All ordinary graph/session writes use the exclusive graph fence.
 -- Account deletion races still require a separate acceptance proof.
 snap:=connected_identity_private.workout_snapshot(p_session);
 select * into strict s from connected_identity_private.workout_sessions where session_id=p_session;
 select coalesce(jsonb_agg(jsonb_build_object('planRevision',e.plan_revision,'revision',e.revision,'type',e.kind,'payload',e.payload,'before',e.before_value) order by e.plan_revision),'[]'::jsonb)
 into events from connected_identity_private.workout_plan_events e where e.session_id=p_session;
 if jsonb_array_length(events)<>s.plan_revision-1 or jsonb_array_length(events)>997
 then raise exception 'incomplete history' using errcode='55000'; end if;
 return jsonb_build_object('version',2,'snapshot',snap||jsonb_build_object('retired',s.retired),'planEvents',events);
end $sync$;
revoke all on function connected_identity_private.participation_snapshot(uuid) from public,anon,authenticated;
create function connected_identity_api.participation_snapshot(p_session uuid)
returns jsonb language sql volatile security invoker set search_path='' as $sync$ select connected_identity_private.participation_snapshot(p_session) $sync$;
revoke all on function connected_identity_api.participation_snapshot(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.participation_snapshot(uuid),connected_identity_private.participation_snapshot(uuid) to authenticated;
revoke all on function connected_identity_private.structure_snapshot(uuid) from public,anon,authenticated;
create function connected_identity_api.structure_snapshot(p_session uuid)
returns jsonb language sql volatile security invoker set search_path='' as $sync$ select connected_identity_private.structure_snapshot(p_session) $sync$;
revoke all on function connected_identity_api.structure_snapshot(uuid) from public,anon,authenticated;
grant execute on function connected_identity_api.structure_snapshot(uuid),connected_identity_private.structure_snapshot(uuid) to authenticated;
commit;
