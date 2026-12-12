-- Connected identity foundation: REVIEW CANDIDATE. Do not deploy before release gates.
-- No synthetic auth schema, no auth.uid override, no production data.
begin;
create schema connected_identity_private;
-- Adopt only the empty local bootstrap namespace in the proof.
create schema if not exists connected_identity_api;
revoke all on schema connected_identity_private from public,anon,authenticated;
revoke all on schema connected_identity_api from public,anon,authenticated;
grant usage on schema connected_identity_api, connected_identity_private to authenticated;
-- Explicit per-schema/per-function revokes below; never change global defaults.

create table connected_identity_private.entitlements(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null,
 valid_until timestamptz not null
);
create table connected_identity_private.profiles(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 public_id uuid not null unique default gen_random_uuid(),
 handle text collate "C" not null unique check(handle ~ '^[a-z0-9_]{3,24}$'),
 opted_in boolean not null,
 discoverable boolean not null check(not discoverable or opted_in),
 revision bigint not null default 1 check(revision between 1 and 9007199254740990)
);
-- Phase 02 owns real block operations. Only the fixture administrator seeds
-- this graph; lookups must deny in either direction.
create table connected_identity_private.blocks(
 blocker uuid not null references auth.users(id) on delete cascade,
 blocked uuid not null references auth.users(id) on delete cascade,
 primary key(blocker,blocked),check(blocker<>blocked)
);
create table connected_identity_private.lookup_budget(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 minute_bucket bigint not null,
 used integer not null check(used>0)
);
alter table connected_identity_private.entitlements enable row level security;
alter table connected_identity_private.profiles enable row level security;
alter table connected_identity_private.blocks enable row level security;
alter table connected_identity_private.lookup_budget enable row level security;
revoke all on all tables in schema connected_identity_private from public,anon,authenticated;

-- Default-closed rollout. Separate from paid entitlement.
create table connected_identity_private.rollout_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 expected_issuer text check(expected_issuer is null or (length(expected_issuer) between 1 and 512 and expected_issuer=btrim(expected_issuer)))
);
insert into connected_identity_private.rollout_control(singleton,enabled) values(true,false);
create table connected_identity_private.tester_allowlist(
 owner_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false,
 valid_until timestamptz not null
);
alter table connected_identity_private.rollout_control enable row level security;
alter table connected_identity_private.tester_allowlist enable row level security;
revoke all on connected_identity_private.rollout_control,connected_identity_private.tester_allowlist from public,anon,authenticated;
create function connected_identity_private.rollout_write_fence()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 return null;
end $$;
create trigger rollout_control_fence before insert or update or delete or truncate
 on connected_identity_private.rollout_control for each statement execute function connected_identity_private.rollout_write_fence();
create trigger tester_allowlist_fence before insert or update or delete or truncate
 on connected_identity_private.tester_allowlist for each statement execute function connected_identity_private.rollout_write_fence();
create function connected_identity_private.rollout_allowed(p_owner uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select exists(select 1 from connected_identity_private.rollout_control r where r.singleton and r.enabled)
 and exists(select 1 from connected_identity_private.tester_allowlist t
 where t.owner_id=p_owner and t.enabled and t.valid_until>clock_timestamp())
$$;

-- Provider verifies cryptographic signature; additionally bind authenticated
-- requests to the explicitly configured issuer, audience and expiry.
-- Null issuer denies all requests even if an operator flips the switch.
create function connected_identity_private.token_context_allowed()
returns boolean language sql volatile security invoker set search_path='' as $connected_token$
 select coalesce(
   exists(select 1 from connected_identity_private.rollout_control r
      where r.singleton and r.enabled and r.expected_issuer=auth.jwt()->>'iss')
   and auth.jwt()->>'role'='authenticated'
   and (auth.jwt()->'aud'='"authenticated"'::jsonb or
        (jsonb_typeof(auth.jwt()->'aud')='array' and auth.jwt()->'aud' ? 'authenticated'))
   and auth.jwt()->'is_anonymous'='false'::jsonb
   and case when jsonb_typeof(auth.jwt()->'exp')='number'
       then (auth.jwt()->>'exp')::numeric > extract(epoch from clock_timestamp())
       else false end,
 false)
$connected_token$;

create function connected_identity_private.eligible(p_owner uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select connected_identity_private.rollout_allowed(p_owner) and exists(select 1 from connected_identity_private.entitlements e
 where e.owner_id=p_owner and e.enabled and e.valid_until>clock_timestamp())
$$;
create function connected_identity_private.check_handle(p text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p is null or p collate "C" !~ '^[a-z0-9_]{3,24}$' or p in
 ('admin','administrator','support','swolecat','swole_cat','system','moderator','root','official','coach')
 then raise exception 'invalid username' using errcode='22023'; end if;
end $$;
create function connected_identity_private.self_json(p connected_identity_private.profiles)
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('publicId',p.public_id,'handle',p.handle,
  'optedIn',p.opted_in,'discoverable',p.discoverable,'revision',p.revision)
$$;

-- Internal privileged functions are not in an exposed Data API schema.
-- Every operation derives its actor from real Auth claims and checks session existence.
create function connected_identity_private.mine()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype;
begin
 if actor is null or not exists(select 1 from auth.sessions s where s.id::text=auth.jwt()->>'session_id' and s.user_id=actor) or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if not connected_identity_private.token_context_allowed() or not connected_identity_private.rollout_allowed(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into p from connected_identity_private.profiles where owner_id=actor;
 return jsonb_build_object('eligible',connected_identity_private.eligible(actor),
  'profile',case when found then connected_identity_private.self_json(p) else null end);
end $$;
create function connected_identity_private.create_profile(p_handle text,p_opt_in boolean,p_discoverable boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype; violated_constraint text;
begin
 if actor is null or not exists(select 1 from auth.sessions s where s.id::text=auth.jwt()->>'session_id' and s.user_id=actor) or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if not connected_identity_private.token_context_allowed() or not connected_identity_private.rollout_allowed(actor) then raise exception 'access denied' using errcode='42501'; end if;
 if not connected_identity_private.eligible(actor) then raise exception 'access denied' using errcode='42501'; end if;
 if p_opt_in is distinct from true or p_discoverable is null then raise exception 'explicit consent required' using errcode='22023'; end if;
 perform connected_identity_private.check_handle(p_handle);
 -- Unique indexes arbitrate concurrent claims. No overwrite/upsert and no
 -- owner reassignment. Return a specific safe error, never the owner's identity.
 begin
  insert into connected_identity_private.profiles(owner_id,handle,opted_in,discoverable)
  values(actor,p_handle,true,p_discoverable) returning * into p;
 exception when unique_violation then
  get stacked diagnostics violated_constraint = CONSTRAINT_NAME;
  if violated_constraint='profiles_pkey' or exists(select 1 from connected_identity_private.profiles where owner_id=actor) then
   raise exception 'profile already exists' using errcode='P1002';
  elsif violated_constraint='profiles_handle_key' then
   raise exception 'username already taken' using errcode='P1001';
  else raise exception 'profile creation conflict' using errcode='23505';
  end if;
 end;
 return connected_identity_private.self_json(p);
end $$;
create function connected_identity_private.update_profile(p_revision bigint,p_discoverable boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype;
begin
 if actor is null or not exists(select 1 from auth.sessions s where s.id::text=auth.jwt()->>'session_id' and s.user_id=actor) or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if not connected_identity_private.token_context_allowed() or not connected_identity_private.rollout_allowed(actor) then raise exception 'access denied' using errcode='42501'; end if;
 if not connected_identity_private.eligible(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into p from connected_identity_private.profiles where owner_id=actor for update;
 if not found or not p.opted_in then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from p.revision then raise exception 'stale revision' using errcode='PT409'; end if;
 if p_discoverable is null then raise exception 'explicit privacy choice required' using errcode='22023'; end if;
 update connected_identity_private.profiles set discoverable=p_discoverable,revision=revision+1
 where owner_id=actor returning * into p;
 return connected_identity_private.self_json(p);
end $$;
create function connected_identity_private.set_participation(p_revision bigint,p_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype;
begin
 if actor is null or not exists(select 1 from auth.sessions s where s.id::text=auth.jwt()->>'session_id' and s.user_id=actor) or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if not connected_identity_private.token_context_allowed() or not connected_identity_private.rollout_allowed(actor) then raise exception 'access denied' using errcode='42501'; end if;
 if p_enabled is null then raise exception 'explicit choice required' using errcode='22023'; end if;
 if p_enabled and not connected_identity_private.eligible(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into p from connected_identity_private.profiles where owner_id=actor for update;
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from p.revision then raise exception 'stale revision' using errcode='PT409'; end if;
 if p.opted_in=p_enabled then return connected_identity_private.self_json(p); end if;
 -- Re-enable never silently restores discovery or sharing consent.
 update connected_identity_private.profiles set opted_in=p_enabled,discoverable=false,revision=revision+1
 where owner_id=actor returning * into p;
 return connected_identity_private.self_json(p);
end $$;
create function connected_identity_private.find_handle(p_handle text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype; bucket bigint; attempts integer;
begin
 if actor is null or not exists(select 1 from auth.sessions s where s.id::text=auth.jwt()->>'session_id' and s.user_id=actor) or coalesce(auth.jwt()->>'is_anonymous','false')<>'false' then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if not connected_identity_private.token_context_allowed() or not connected_identity_private.rollout_allowed(actor) then raise exception 'access denied' using errcode='42501'; end if;
 if not connected_identity_private.eligible(actor) or not exists(
 select 1 from connected_identity_private.profiles where owner_id=actor and opted_in)
 then raise exception 'access denied' using errcode='42501'; end if;
 perform connected_identity_private.check_handle(p_handle);
 bucket:=floor(extract(epoch from clock_timestamp())/60)::bigint;
 insert into connected_identity_private.lookup_budget as b(owner_id,minute_bucket,used) values(actor,bucket,1)
 on conflict(owner_id) do update set minute_bucket=excluded.minute_bucket,
 used=case when b.minute_bucket=excluded.minute_bucket then b.used+1 else 1 end
 returning used into attempts;
 if attempts>20 then raise exception 'lookup limit' using errcode='54000'; end if;
 select * into p from connected_identity_private.profiles target
 where target.handle=p_handle and target.opted_in and target.discoverable
 and connected_identity_private.eligible(target.owner_id)
 and not exists(select 1 from connected_identity_private.blocks b
 where (b.blocker=actor and b.blocked=target.owner_id) or (b.blocker=target.owner_id and b.blocked=actor));
 if not found then return null; end if;
 return jsonb_build_object('publicId',p.public_id,'handle',p.handle);
end $$;
revoke all on all functions in schema connected_identity_private from public,anon,authenticated;
create function connected_identity_api.mine() returns jsonb language sql volatile security invoker set search_path='' as $$ select connected_identity_private.mine() $$;
revoke all on function connected_identity_api.mine() from public,anon,authenticated;
grant execute on function connected_identity_api.mine() to authenticated;
grant execute on function connected_identity_private.mine() to authenticated;
create function connected_identity_api.create_profile(p_handle text,p_opt_in boolean,p_discoverable boolean) returns jsonb language sql volatile security invoker set search_path='' as $$ select connected_identity_private.create_profile(p_handle,p_opt_in,p_discoverable) $$;
revoke all on function connected_identity_api.create_profile(text,boolean,boolean) from public,anon,authenticated;
grant execute on function connected_identity_api.create_profile(text,boolean,boolean) to authenticated;
grant execute on function connected_identity_private.create_profile(text,boolean,boolean) to authenticated;
create function connected_identity_api.update_profile(p_revision bigint,p_discoverable boolean) returns jsonb language sql volatile security invoker set search_path='' as $$ select connected_identity_private.update_profile(p_revision,p_discoverable) $$;
revoke all on function connected_identity_api.update_profile(bigint,boolean) from public,anon,authenticated;
grant execute on function connected_identity_api.update_profile(bigint,boolean) to authenticated;
grant execute on function connected_identity_private.update_profile(bigint,boolean) to authenticated;
create function connected_identity_api.set_participation(p_revision bigint,p_enabled boolean) returns jsonb language sql volatile security invoker set search_path='' as $$ select connected_identity_private.set_participation(p_revision,p_enabled) $$;
revoke all on function connected_identity_api.set_participation(bigint,boolean) from public,anon,authenticated;
grant execute on function connected_identity_api.set_participation(bigint,boolean) to authenticated;
grant execute on function connected_identity_private.set_participation(bigint,boolean) to authenticated;
create function connected_identity_api.find_handle(p_handle text) returns jsonb language sql volatile security invoker set search_path='' as $$ select connected_identity_private.find_handle(p_handle) $$;
revoke all on function connected_identity_api.find_handle(text) from public,anon,authenticated;
grant execute on function connected_identity_api.find_handle(text) to authenticated;
grant execute on function connected_identity_private.find_handle(text) to authenticated;
commit;
notify pgrst, 'reload schema';
