-- Migration 0001_enums: Enums
-- Source: docs/build/02-database-schema.md section 1

create extension if not exists pgcrypto;
create extension if not exists citext;
create extension if not exists btree_gist;

create type entity_state      as enum ('active','disabled');
create type group_kind        as enum ('campaign','landing','offer','domain');
create type user_role         as enum ('admin','member');
create type flow_type         as enum ('forced','regular','default');
create type flow_schema       as enum ('landings_offers','redirect','action');
create type rotation_mode     as enum ('position','weight');
create type bind_mode         as enum ('off','flows','flows_landings','flows_landings_offers');
create type cost_model        as enum ('cpc','cpuc','cpm','cpa','cps','revshare','auto','none');
create type uniq_method       as enum ('ip','ip_ua','param');
create type page_type         as enum ('local','redirect','preload','action');
create type redirect_type     as enum ('http302','meta','js','blank_referrer','curl','double_meta','form_submit','iframe','remote');
create type action_type       as enum ('send_to_campaign','not_found','show_text','show_html','do_nothing');
create type offer_select      as enum ('after_click','before_click');
create type payout_type       as enum ('cpa','cpc');
create type tracking_method   as enum ('redirect','js_script','server_client');
create type domain_status     as enum ('awaiting_dns','requesting_cert','ok','error','suspended');
create type http_method       as enum ('GET','POST');
create type access_level      as enum ('none','full','read_only','selected','created_and_selected');
create type cap_capacity      as enum ('increase','decrease','none');
create type job_status        as enum ('queued','running','done','failed');
