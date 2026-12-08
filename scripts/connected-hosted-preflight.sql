-- Connected hosted preflight: catalog metadata only, never user records.
begin read only;
with legacy as (
 select c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname in ('backup_metadata','devices','sync_records','plan_shares') and c.relkind='r'
)
select jsonb_build_object(
 'server_major',current_setting('server_version_num')::integer/10000,
 'legacy_tables',(select jsonb_agg(jsonb_build_object('name',relname,'rls',relrowsecurity,'force_rls',relforcerowsecurity) order by relname) from legacy),
 'columns',(select jsonb_agg(jsonb_build_object('table',l.relname,'column',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid)) order by l.relname,a.attnum) from legacy l join pg_attribute a on a.attrelid=l.oid and a.attnum>0 and not a.attisdropped left join pg_attrdef d on d.adrelid=l.oid and d.adnum=a.attnum),
 'constraints',(select jsonb_agg(jsonb_build_object('table',l.relname,'name',c.conname,'definition',pg_get_constraintdef(c.oid),'validated',c.convalidated) order by l.relname,c.conname) from legacy l join pg_constraint c on c.conrelid=l.oid),
 'indexes',(select jsonb_agg(jsonb_build_object('table',l.relname,'name',c.relname,'definition',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid) order by l.relname,c.relname) from legacy l join pg_index i on i.indrelid=l.oid join pg_class c on c.oid=i.indexrelid),
 'triggers',(select jsonb_agg(jsonb_build_object('table',l.relname,'name',t.tgname,'definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled,'function_sha256',encode(sha256(convert_to(pg_get_functiondef(t.tgfoid),'UTF8')),'hex')) order by l.relname,t.tgname) from legacy l join pg_trigger t on t.tgrelid=l.oid and not t.tgisinternal),
 'policies',(select jsonb_agg(to_jsonb(p) order by schemaname,tablename,policyname) from pg_policies p where (schemaname='public' and tablename in (select relname from legacy)) or (schemaname='storage' and tablename='objects')),
 'table_grants',(select jsonb_agg(to_jsonb(g) order by table_name,grantee,privilege_type,grantor) from information_schema.table_privileges g where table_schema='public' and table_name in (select relname from legacy)),
 'column_grants',(select jsonb_agg(to_jsonb(g) order by table_name,column_name,grantee,privilege_type,grantor) from information_schema.column_privileges g where table_schema='public' and table_name in (select relname from legacy)),
 'bucket',(select jsonb_build_object('private',not public,'max_bytes',file_size_limit,'mime_types',allowed_mime_types) from storage.buckets where id='swole-cat-backups'),
 'migration_ledger',(select jsonb_agg(jsonb_build_object('version',version,'name',name,'sql_sha256',encode(sha256(convert_to(array_to_json(statements)::text,'UTF8')),'hex')) order by version) from supabase_migrations.schema_migrations),
 'connected_schemas',(select coalesce(jsonb_agg(nspname order by nspname),'[]'::jsonb) from pg_namespace where nspname in ('connected_identity_api','connected_identity_private'))
) as manifest;
commit;
