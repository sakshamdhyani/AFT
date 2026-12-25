import UAParser from 'ua-parser-js';
import { Lru } from './lru.js';

export interface UaInfo {
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  os: string;
  osVersion: string;
  browser: string;
  browserVersion: string;
}

/** ua-parser device types → AFT vocabulary (docs/build/07 §6). */
const DEVICE: Record<string, string> = {
  mobile: 'mobile',
  tablet: 'tablet',
  console: 'console',
  smarttv: 'tv',
  wearable: 'wearable',
  embedded: 'player',
  xr: 'player',
};

export const DEVICE_TYPES = [
  'desktop',
  'mobile',
  'tablet',
  'console',
  'player',
  'tv',
  'smart_display',
  'camera',
  'car',
  'wearable',
  'unknown',
];

const cache = new Lru<UaInfo>(50_000);

/**
 * Device model: Facebook and Instagram on iOS send Apple's exact code (iPhone15,2). Chrome on Android
 * hides the model and sends the letter K instead, which is not a model.
 */
function modelOf(ua: string, parsed: string | undefined): string {
  const apple = /(?:FBDV\/|\()((?:iPhone|iPad|iPod)\d+,\d+)/.exec(ua);
  if (apple) return apple[1]!;
  return parsed === 'K' ? '' : (parsed ?? '');
}

export interface ClientHints {
  platformVersion?: string;
  model?: string;
}

/** Parses a user agent (cached by UA string); client hints override when present. */
export function parseUa(ua: string, hints: ClientHints = {}): UaInfo {
  let info = cache.get(ua);
  if (!info) {
    const r = new UAParser(ua).getResult();
    let deviceType = r.device.type ? (DEVICE[r.device.type] ?? 'unknown') : '';
    if (!deviceType) {
      if (!ua) deviceType = 'unknown';
      else if (/\b(car|tesla|android auto)\b/i.test(ua)) deviceType = 'car';
      else if (/\b(nest hub|echo show|smart display)\b/i.test(ua)) deviceType = 'smart_display';
      else if (/\bcamera\b/i.test(ua)) deviceType = 'camera';
      else if (r.os.name || r.browser.name) deviceType = 'desktop';
      else deviceType = 'unknown';
    }
    info = {
      deviceType,
      deviceBrand: r.device.vendor ?? '',
      deviceModel: modelOf(ua, r.device.model),
      os: r.os.name ?? '',
      osVersion: r.os.version ?? '',
      browser: r.browser.name ?? '',
      browserVersion: r.browser.version ?? '',
    };
    cache.set(ua, info);
  }
  if (!hints.platformVersion && !hints.model) return info;
  const out = { ...info };
  const model = hints.model?.replace(/"/g, '').trim();
  if (model) out.deviceModel = model;
  const pv = hints.platformVersion?.replace(/"/g, '').trim();
  if (pv) {
    // Windows reports 13+ for Windows 11 (platform version, not NT version).
    if (out.os === 'Windows') out.osVersion = parseInt(pv, 10) >= 13 ? '11' : '10';
    else out.osVersion = pv;
  }
  return out;
}

/** Primary language subtag of Accept-Language ("de-DE,de;q=0.9" → "de"). */
export function primaryLanguage(acceptLanguage: string): string {
  const first = acceptLanguage.split(',')[0]?.split(';')[0]?.trim() ?? '';
  const tag = first.split('-')[0]?.toLowerCase() ?? '';
  return /^[a-z]{2,3}$/.test(tag) ? tag : '';
}
