/**
 * Bundled "From template" presets (docs/build/02 §8: templates live in code, not the DB).
 * Picking a template copies these values into the form; nothing stays linked.
 */
export interface ParamDef {
  name: string;
  placeholder: string;
  label?: string;
}

/** Fixed parameter rows, then Sub Id 1..30 (docs/AFT-UI-spec.md §2.6). */
export const FIXED_PARAMS: { key: string; label: string }[] = [
  { key: 'keyword', label: 'Keyword' },
  { key: 'cost', label: 'Cost' },
  { key: 'currency', label: 'Currency' },
  { key: 'external_id', label: 'External ID' },
  { key: 'creative_id', label: 'Creative ID' },
  { key: 'ad_campaign_id', label: 'Ad Campaign ID' },
  { key: 'source', label: 'Site' },
];
export const SUB_ID_COUNT = 30;
export const PARAM_KEYS: string[] = [
  ...FIXED_PARAMS.map((p) => p.key),
  ...Array.from({ length: SUB_ID_COUNT }, (_, i) => `sub_id_${i + 1}`),
];

export interface TrafficSourceTemplate {
  key: string;
  name: string;
  parameters: Record<string, ParamDef>;
  s2s_postback_url?: string;
}

const p = (name: string, placeholder: string, label?: string): ParamDef => ({ name, placeholder, label });

export const TRAFFIC_SOURCE_TEMPLATES: TrafficSourceTemplate[] = [
  {
    key: 'facebook',
    name: 'Facebook',
    parameters: {
      external_id: p('fbclid', ''),
      ad_campaign_id: p('campaign_id', '{{campaign.id}}'),
      creative_id: p('ad_id', '{{ad.id}}'),
      source: p('site', '{{site_source_name}}'),
      sub_id_1: p('adset_id', '{{adset.id}}', 'Ad set ID'),
      sub_id_2: p('placement', '{{placement}}', 'Placement'),
      sub_id_3: p('campaign_name', '{{campaign.name}}', 'Campaign name'),
      sub_id_4: p('adset_name', '{{adset.name}}', 'Ad set name'),
      sub_id_5: p('ad_name', '{{ad.name}}', 'Ad name'),
    },
  },
  {
    key: 'google_ads',
    name: 'Google Ads',
    parameters: {
      keyword: p('keyword', '{keyword}'),
      external_id: p('gclid', '{gclid}'),
      ad_campaign_id: p('campaign_id', '{campaignid}'),
      creative_id: p('creative', '{creative}'),
      source: p('placement', '{placement}'),
      sub_id_1: p('adgroup_id', '{adgroupid}', 'Ad group ID'),
      sub_id_2: p('device', '{device}', 'Device'),
      sub_id_3: p('network', '{network}', 'Network'),
      sub_id_4: p('matchtype', '{matchtype}', 'Match type'),
    },
  },
  {
    key: 'tiktok',
    name: 'TikTok',
    parameters: {
      external_id: p('ttclid', '__CLICKID__'),
      ad_campaign_id: p('campaign_id', '__CAMPAIGN_ID__'),
      creative_id: p('ad_id', '__CID__'),
      source: p('placement', '__PLACEMENT__'),
      sub_id_1: p('adgroup_id', '__AID__', 'Ad group ID'),
      sub_id_2: p('campaign_name', '__CAMPAIGN_NAME__', 'Campaign name'),
      sub_id_3: p('ad_name', '__CID_NAME__', 'Ad name'),
    },
  },
  {
    key: 'microsoft_ads',
    name: 'Microsoft Ads (Bing)',
    parameters: {
      keyword: p('keyword', '{keyword}'),
      external_id: p('msclkid', '{msclkid}'),
      ad_campaign_id: p('campaign_id', '{CampaignId}'),
      creative_id: p('ad_id', '{AdId}'),
      sub_id_1: p('adgroup_id', '{AdGroupId}', 'Ad group ID'),
      sub_id_2: p('device', '{Device}', 'Device'),
    },
  },
  {
    key: 'taboola',
    name: 'Taboola',
    parameters: {
      external_id: p('click_id', '{click_id}'),
      ad_campaign_id: p('campaign_id', '{campaign_id}'),
      creative_id: p('item_id', '{campaign_item_id}'),
      source: p('site', '{site}'),
      sub_id_1: p('site_id', '{site_id}', 'Site ID'),
      sub_id_2: p('title', '{title}', 'Title'),
    },
  },
  {
    key: 'outbrain',
    name: 'Outbrain',
    parameters: {
      external_id: p('ob_click_id', '{{ob_click_id}}'),
      ad_campaign_id: p('campaign_id', '{{campaign_id}}'),
      creative_id: p('ad_id', '{{ad_id}}'),
      source: p('publisher', '{{publisher_name}}'),
      sub_id_1: p('section', '{{section_name}}', 'Section'),
    },
  },
  {
    key: 'mgid',
    name: 'MGID',
    parameters: {
      external_id: p('click_id', '{click_id}'),
      ad_campaign_id: p('campaign_id', '{campaign_id}'),
      creative_id: p('teaser_id', '{teaser_id}'),
      source: p('widget_id', '{widget_id}'),
      sub_id_1: p('category', '{category_id}', 'Category'),
    },
  },
  {
    key: 'exoclick',
    name: 'ExoClick',
    parameters: {
      external_id: p('conversions_tracking', '{conversions_tracking}'),
      ad_campaign_id: p('campaign_id', '{campaign_id}'),
      creative_id: p('variation_id', '{variation_id}'),
      source: p('site', '{src_hostname}'),
      sub_id_1: p('zone_id', '{zone_id}', 'Zone ID'),
    },
  },
  {
    key: 'trafficstars',
    name: 'TrafficStars',
    parameters: {
      external_id: p('click_id', '{click_id}'),
      ad_campaign_id: p('campaign_id', '{campaign_id}'),
      creative_id: p('creative_id', '{creative_id}'),
      source: p('site_id', '{site_id}'),
    },
  },
  {
    key: 'propellerads',
    name: 'PropellerAds',
    parameters: {
      external_id: p('subid', '${SUBID}'),
      ad_campaign_id: p('campaign_id', '${CAMPAIGNID}'),
      creative_id: p('banner_id', '${BANNERID}'),
      source: p('zone_id', '${ZONEID}'),
      cost: p('cost', '${COST}'),
    },
  },
];

export interface AffiliateNetworkTemplate {
  key: string;
  name: string;
  offer_params: string;
}

export const AFFILIATE_NETWORK_TEMPLATES: AffiliateNetworkTemplate[] = [
  { key: 'generic_aff_sub', name: 'Generic (aff_sub)', offer_params: 'aff_sub={subid}' },
  { key: 'generic_subid', name: 'Generic (subid)', offer_params: 'subid={subid}' },
  { key: 'everflow', name: 'Everflow', offer_params: 'sub1={subid}&sub2={campaign_id}' },
  { key: 'tune', name: 'TUNE / HasOffers', offer_params: 'aff_sub={subid}&aff_sub2={campaign_id}' },
  { key: 'cake', name: 'CAKE', offer_params: 's2={subid}' },
  { key: 'clickbank', name: 'ClickBank', offer_params: 'tid={subid}' },
  { key: 'maxbounty', name: 'MaxBounty', offer_params: 's1={subid}' },
];
