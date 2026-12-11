-- D160 review fixture: built-in shared workout catalog and invitation
-- authorization. No actual invitation endpoint, data or hosted application.
begin;
create table connected_identity_private.workout_exercise_catalog(
 exercise_id text collate "C" primary key check(exercise_id ~ '^lib_[0-9]+$'),
 load_type text not null check(load_type in('external','assistance','bodyweight')),
 measurement text not null check(measurement in('reps','duration','distance'))
);
alter table connected_identity_private.workout_exercise_catalog enable row level security;
revoke all on connected_identity_private.workout_exercise_catalog from public,anon,authenticated;

create function connected_identity_private.validate_workout_plan(p_slots jsonb)
returns void language plpgsql stable security invoker set search_path='' as $plan$
declare s jsonb; bound numeric;
begin
 if jsonb_typeof(p_slots) is distinct from 'array' or octet_length(p_slots::text)>32768
 then raise exception 'invalid shared plan' using errcode='22023'; end if;
 if jsonb_array_length(p_slots) not between 1 and 80
 then raise exception 'invalid shared plan' using errcode='22023'; end if;
 for s in select value from jsonb_array_elements(p_slots) loop
  if jsonb_typeof(s) is distinct from 'object'
  then raise exception 'invalid shared slot' using errcode='22023'; end if;
  if not (s ?& array['format','version','slotId','exerciseId','loadType','measurement','workingSets','min','max'])
   or (select count(*) from jsonb_object_keys(s))<>9
   or s->>'format' is distinct from 'swole-cat-connected-measurement'
   or s->'version' is distinct from '1'::jsonb
   or jsonb_typeof(s->'slotId') is distinct from 'string'
   or jsonb_typeof(s->'exerciseId') is distinct from 'string'
   or coalesce(s->>'slotId','') collate "C" !~ '^[A-Za-z0-9_:-]{1,180}$'
   or coalesce(s->>'exerciseId','') collate "C" !~ '^lib_[0-9]+$'
   or jsonb_typeof(s->'workingSets') is distinct from 'number'
   or jsonb_typeof(s->'min') is distinct from 'number'
   or jsonb_typeof(s->'max') is distinct from 'number'
   or s->>'workingSets' !~ '^[0-9]{1,10}$'
   or s->>'min' !~ '^[0-9]{1,10}$'
   or s->>'max' !~ '^[0-9]{1,10}$'
   or not exists(select 1 from connected_identity_private.workout_exercise_catalog c
       where c.exercise_id=s->>'exerciseId' and c.load_type=s->>'loadType' and c.measurement=s->>'measurement')
  then raise exception 'invalid shared slot' using errcode='22023'; end if;
  bound:=case s->>'measurement' when 'reps' then 10000 when 'duration' then 86400000 when 'distance' then 1000000000 end;
  if bound is null or (s->>'workingSets')::numeric not between 1 and 20
   or (s->>'min')::numeric not between 1 and bound
   or (s->>'max')::numeric not between (s->>'min')::numeric and bound
  then raise exception 'invalid shared target' using errcode='22023'; end if;
 end loop;
 if (select count(distinct v->>'slotId') from jsonb_array_elements(p_slots) v)<>jsonb_array_length(p_slots)
 then raise exception 'duplicate shared slot' using errcode='22023'; end if;
end $plan$;

-- For future narrow authenticated commands only. Actor must be derived from
-- social_write_actor() or social_read_actor() in the caller, not client input.
-- Lock graph before checking pair; future mutations take exclusive lock first.
create function connected_identity_private.workout_invite_friendship(p_actor uuid,p_peer uuid)
returns uuid language plpgsql volatile security invoker set search_path='' as $plan$
declare f uuid;
begin
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if p_actor is null or p_peer is null or p_actor=p_peer
 or not connected_identity_private.social_active(p_actor)
 or not connected_identity_private.social_active(p_peer)
 or connected_identity_private.pair_blocked(p_actor,p_peer) then return null; end if;
 select request_id into f from connected_identity_private.friendships
 where pair_a=least(p_actor,p_peer) and pair_b=greatest(p_actor,p_peer) and status='accepted';
 return f;
end $plan$;
revoke all on function connected_identity_private.validate_workout_plan(jsonb),
 connected_identity_private.workout_invite_friendship(uuid,uuid) from public,anon,authenticated;
commit;
