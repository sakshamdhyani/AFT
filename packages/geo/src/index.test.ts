import { describe, expect, it } from 'vitest';
import { ipVersion } from './index.js';

describe('ipVersion', () => {
  it('detects IPv4, IPv6 and garbage', () => {
    expect(ipVersion('203.0.113.5')).toBe(4);
    expect(ipVersion('2001:db8::1')).toBe(6);
    expect(ipVersion('not-an-ip')).toBe(0);
  });
});

import { createBotChecker, parseReferrer, parseUa, primaryLanguage, proxyFromHeaders, Lru } from './index.js';

describe('parseUa', () => {
  it('reads an iPhone', () => {
    const u = parseUa(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1',
    );
    expect(u).toMatchObject({
      deviceType: 'mobile',
      deviceBrand: 'Apple',
      os: 'iOS',
      osVersion: '17.1',
      browser: 'Mobile Safari',
    });
  });
  it('defaults to desktop and applies client hints', () => {
    const ua =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    expect(parseUa(ua).deviceType).toBe('desktop');
    expect(parseUa(ua, { platformVersion: '"15.0.0"' }).osVersion).toBe('11');
    expect(parseUa('').deviceType).toBe('unknown');
  });
});

describe('primaryLanguage / parseReferrer', () => {
  it('works', () => {
    expect(primaryLanguage('de-DE,de;q=0.9,en;q=0.8')).toBe('de');
    expect(primaryLanguage('*')).toBe('');
    expect(parseReferrer('https://www.google.de/search?q=cheap+shoes')).toEqual({
      host: 'google.de',
      searchEngine: 'Google',
      keyword: 'cheap shoes',
    });
    expect(parseReferrer('https://news.example.com/a').searchEngine).toBe('');
    expect(parseReferrer('nonsense').host).toBe('');
  });
});

describe('createBotChecker', () => {
  it('flags generic crawlers and HTTP libraries, not browsers', () => {
    const b = createBotChecker({ emptyUaIsBot: true, userSignatures: ['MyScraper'] });
    expect(b.check('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(
      'ua_list',
    );
    expect(b.check('python-requests/2.31')).toBe('ua_list');
    expect(b.check('curl/8.4.0')).toBe('ua_list');
    expect(b.check('Mozilla/5.0 MyScraper/1')).toBe('ua_list');
    expect(b.check('')).toBe('empty_ua');
    expect(
      b.check(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBeNull();
    expect(createBotChecker().check('')).toBeNull();
  });
});

describe('proxyFromHeaders', () => {
  it('ignores the Via hop of our own Caddy, keeps the hops of real proxies', () => {
    expect(proxyFromHeaders({})).toBe(false);
    for (const via of ['1.1 Caddy', '2.0 Caddy', '3.0 Caddy', ['1.1 Caddy']])
      expect(proxyFromHeaders({ via })).toBe(false);
    expect(proxyFromHeaders({ via: '1.1 squid' })).toBe(true);
    expect(proxyFromHeaders({ via: '1.1 proxy.example (squid/6.1), 2.0 Caddy' })).toBe(true);
    // A visitor's own Caddy proxy in front of ours still counts.
    expect(proxyFromHeaders({ via: '1.1 Caddy, 2.0 Caddy' })).toBe(true);
    expect(proxyFromHeaders({ via: '1.1 Caddy', forwarded: 'for=203.0.113.5' })).toBe(true);
  });
});

describe('Lru', () => {
  it('evicts the least recently used', () => {
    const l = new Lru<number>(2);
    l.set('a', 1);
    l.set('b', 2);
    l.get('a');
    l.set('c', 3);
    expect(l.get('b')).toBeUndefined();
    expect(l.get('a')).toBe(1);
  });
});
