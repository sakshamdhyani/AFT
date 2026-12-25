-- Own IP database files (packages/geo/src/folder.ts) answer first. Fields still on the old default
-- move to them; until such a file is installed the free databases keep answering.
update settings set updated_at = now(), value = value
  || case when value->>'country' = 'dbip_city_lite' then '{"country":"main_geo"}'::jsonb else '{}'::jsonb end
  || case when value->>'region' = 'dbip_city_lite' then '{"region":"main_geo"}'::jsonb else '{}'::jsonb end
  || case when value->>'city' = 'dbip_city_lite' then '{"city":"main_geo"}'::jsonb else '{}'::jsonb end
  || case when value->>'isp' = 'dbip_asn_lite' then '{"isp":"main_geo"}'::jsonb else '{}'::jsonb end
  || case when value->>'operator' is null then '{"operator":"carriers"}'::jsonb else '{}'::jsonb end
where key = 'geo.field_sources' and jsonb_typeof(value) = 'object';
