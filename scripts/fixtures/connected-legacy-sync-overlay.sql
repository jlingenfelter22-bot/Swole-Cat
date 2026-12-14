
-- Observed hosted sync constraints and indexes, D121.
alter table public.sync_records add constraint sync_records_check
 check ((deleted_at is null and payload_json is not null) or deleted_at is not null);
alter table public.sync_records drop constraint sync_records_source_device_id_fkey;
alter table public.sync_records add constraint sync_records_source_device_id_fkey
 foreign key(source_device_id) references public.devices(id) on delete set null;
create index devices_owner_last_seen_idx on public.devices(owner_id,last_seen_at desc);
create index sync_records_owner_updated_idx on public.sync_records(owner_id,server_updated_at desc);
create index sync_records_source_device_idx on public.sync_records(source_device_id);
