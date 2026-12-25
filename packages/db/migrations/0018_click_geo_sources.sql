-- Which database gave each detail of a click, by code (packages/geo/src/registry.ts), for example
-- {"country": "main_geo", "isp": "main_geo", "bot": "bots_v2"}. Null on clicks from before this version.
alter table clicks add column geo_sources jsonb;
