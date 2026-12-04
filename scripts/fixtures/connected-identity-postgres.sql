-- Phase 01a disposable profile fixture ONLY. Never deploy as a migration.
-- Uses synthetic auth.uid() from ordering proof, not verified JWT.
begin;
create schema connected_identity_private authorization connected_fixture_owner;
create schema connected_identity_api authorization connected_fixture_owner;
grant references on auth.users to connected_fixture_owner;
set local role connected_fixture_owner;
revoke all on schema connected_identity_private from public,anon,authenticated;
revoke all on schema connected_identity_api from public,anon,authenticated;
grant usage on schema connected_identity_api to authenticated;
alter default privileges revoke execute on functions from public;

create table connected_identity_private.entitlements(
 owner_id uuid primary key references auth.users(id),
 enabled boolean not null,
 valid_until timestamptz not null
);
create table connected_identity_private.profiles(
 owner_id uuid primary key references auth.users(id),
 public_id uuid not null unique default gen_random_uuid(),
 handle text collate "C" not null unique check(handle ~ '^[a-z0-9_]{3,24}$'),
 display_name text not null check(char_length(display_name) between 1 and 40),
 opted_in boolean not null,
 discoverable boolean not null check(not discoverable or opted_in),
 revision bigint not null default 1 check(revision between 1 and 9007199254740990)
);
-- Phase 02 owns real block operations. Only the fixture administrator seeds
-- this graph; lookups must deny in either direction.
create table connected_identity_private.blocks(
 blocker uuid not null references auth.users(id),
 blocked uuid not null references auth.users(id),
 primary key(blocker,blocked),check(blocker<>blocked)
);
create table connected_identity_private.lookup_budget(
 owner_id uuid primary key references auth.users(id),
 minute_bucket bigint not null,
 used integer not null check(used>0)
);
alter table connected_identity_private.entitlements enable row level security;
alter table connected_identity_private.profiles enable row level security;
alter table connected_identity_private.blocks enable row level security;
alter table connected_identity_private.lookup_budget enable row level security;
revoke all on all tables in schema connected_identity_private from public,anon,authenticated;

create function connected_identity_private.eligible(p_owner uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select exists(select 1 from connected_identity_private.entitlements e
 where e.owner_id=p_owner and e.enabled and e.valid_until>clock_timestamp())
$$;
create function connected_identity_private.check_handle(p text)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p is null or p collate "C" !~ '^[a-z0-9_]{3,24}$' or p in
 ('admin','administrator','support','swolecat','swole_cat','system','moderator','root','official','coach')
 then raise exception 'invalid username' using errcode='22023'; end if;
end $$;
create function connected_identity_private.check_name(p text)
returns void language plpgsql security invoker set search_path='' as $$
declare n integer; cp integer;
begin
 if p is null or char_length(p) not between 1 and 40 or btrim(p)<>p
 then raise exception 'invalid display name' using errcode='22023'; end if;
 -- Reject C0/C1 controls and Unicode format/control characters. Canonical
 -- trimming and complete Unicode validation remain a wire-contract gate.
 for n in 1..char_length(p) loop
  cp:=ascii(substr(p,n,1));
  if cp between 0 and 31 or cp between 127 and 159 or cp in (173,1564,1757,1807,2274,6158,65279,69821,69837,917505)
   or cp between 1536 and 1541 or cp between 2192 and 2193 or cp between 8203 and 8207
   or cp between 8234 and 8238 or cp between 8288 and 8303 or cp between 65529 and 65531
   or cp between 78896 and 78943 or cp between 113824 and 113827 or cp between 119155 and 119162
   or cp between 917536 and 917631
  then raise exception 'invalid display name' using errcode='22023'; end if;
 end loop;
end $$;
create function connected_identity_private.self_json(p connected_identity_private.profiles)
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('publicId',p.public_id,'handle',p.handle,'displayName',p.display_name,
  'optedIn',p.opted_in,'discoverable',p.discoverable,'revision',p.revision)
$$;

-- Narrow fixture-only endpoints. Same graph fence as session proof. The
-- identity fixture is separate from seeded session eligibility; integration
-- with a single canonical entitlement/graph service is a later gate.
create function connected_identity_api.mine()
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype;
begin
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 select * into p from connected_identity_private.profiles where owner_id=actor;
 return jsonb_build_object('eligible',connected_identity_private.eligible(actor),
  'profile',case when found then connected_identity_private.self_json(p) else null end);
end $$;
create function connected_identity_api.create_profile(p_handle text,p_name text,p_opt_in boolean,p_discoverable boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype; violated_constraint text;
begin
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
 if not connected_identity_private.eligible(actor) then raise exception 'access denied' using errcode='42501'; end if;
 if p_opt_in is distinct from true or p_discoverable is null then raise exception 'explicit consent required' using errcode='22023'; end if;
 perform connected_identity_private.check_handle(p_handle);
 perform connected_identity_private.check_name(p_name);
 -- Unique indexes arbitrate concurrent claims. No overwrite/upsert and no
 -- owner reassignment. Return a specific safe error, never the owner's identity.
 begin
  insert into connected_identity_private.profiles(owner_id,handle,display_name,opted_in,discoverable)
  values(actor,p_handle,p_name,true,p_discoverable) returning * into p;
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
create function connected_identity_api.update_profile(p_revision bigint,p_name text,p_discoverable boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype;
begin
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if not connected_identity_private.eligible(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into p from connected_identity_private.profiles where owner_id=actor for update;
 if not found or not p.opted_in then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from p.revision then raise exception 'stale revision' using errcode='40001'; end if;
 if p_discoverable is null then raise exception 'explicit privacy choice required' using errcode='22023'; end if;
 perform connected_identity_private.check_name(p_name);
 update connected_identity_private.profiles set display_name=p_name,discoverable=p_discoverable,revision=revision+1
 where owner_id=actor returning * into p;
 return connected_identity_private.self_json(p);
end $$;
create function connected_identity_api.set_participation(p_revision bigint,p_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype;
begin
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(741003,1);
 if p_enabled is null then raise exception 'explicit choice required' using errcode='22023'; end if;
 if p_enabled and not connected_identity_private.eligible(actor) then raise exception 'access denied' using errcode='42501'; end if;
 select * into p from connected_identity_private.profiles where owner_id=actor for update;
 if not found then raise exception 'access denied' using errcode='42501'; end if;
 if p_revision is distinct from p.revision then raise exception 'stale revision' using errcode='40001'; end if;
 if p.opted_in=p_enabled then return connected_identity_private.self_json(p); end if;
 -- Re-enable never silently restores discovery or sharing consent.
 update connected_identity_private.profiles set opted_in=p_enabled,discoverable=false,revision=revision+1
 where owner_id=actor returning * into p;
 return connected_identity_private.self_json(p);
end $$;
create function connected_identity_api.find_handle(p_handle text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid(); p connected_identity_private.profiles%rowtype; bucket bigint; attempts integer;
begin
 if actor is null then raise exception 'access denied' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock_shared(741003,1);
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
 return jsonb_build_object('publicId',p.public_id,'handle',p.handle,'displayName',p.display_name);
end $$;
revoke all on all functions in schema connected_identity_private from public,anon,authenticated;
revoke all on all functions in schema connected_identity_api from public,anon,authenticated;
grant execute on function connected_identity_api.mine() to authenticated;
grant execute on function connected_identity_api.create_profile(text,text,boolean,boolean) to authenticated;
grant execute on function connected_identity_api.update_profile(bigint,text,boolean) to authenticated;
grant execute on function connected_identity_api.set_participation(bigint,boolean) to authenticated;
grant execute on function connected_identity_api.find_handle(text) to authenticated;
commit;
