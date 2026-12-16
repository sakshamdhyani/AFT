import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import type { Me } from '../api/types';
import { visibleNav } from './nav';

interface Hit {
  id: string;
  name: string;
  state: string;
  extra: string | null;
}
interface Group {
  kind: string;
  items: Hit[];
}

const KIND: Record<string, { label: string; to: (h: Hit) => [string, unknown?] }> = {
  page: { label: 'Pages', to: (h) => [h.id] },
  campaigns: { label: 'Campaigns', to: (h) => [`/campaigns/${h.id}`] },
  offers: { label: 'Offers', to: (h) => ['/offers', { edit: h.id }] },
  landings: { label: 'Landing pages', to: (h) => ['/landings', { edit: h.id }] },
  'traffic-sources': { label: 'Traffic sources', to: (h) => ['/traffic_sources', { edit: h.id }] },
  'affiliate-networks': { label: 'Affiliate networks', to: (h) => ['/affiliate_networks', { edit: h.id }] },
  domains: { label: 'Domains', to: () => ['/domains'] },
  clicks: { label: 'Clicks', to: (h) => ['/reports/clicks', { search: h.id }] },
};

/** Menu pages whose label matches, so "logs" or "branding" jumps straight there. */
function pageHits(q: string, me: Me): Hit[] {
  const needle = q.toLowerCase();
  const out: Hit[] = [];
  for (const item of visibleNav(me)) {
    const children = 'children' in item && item.children ? item.children : [];
    for (const c of children.length ? children : [item]) {
      if (!c.path) continue;
      const label = children.length ? `${item.label} › ${c.label}` : c.label;
      if (c.label.toLowerCase().includes(needle) || item.label.toLowerCase().startsWith(needle))
        out.push({ id: c.path, name: label, state: 'active', extra: null });
    }
  }
  return out.slice(0, 5);
}

/** The top bar search box: entities, a click by subid, and menu pages. "/" focuses it. */
export function GlobalSearch({ me }: { me: Me }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim()), 200);
    return () => clearTimeout(t);
  }, [text]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if (e.key === '/' && !typing) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    const onClick = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, []);

  const res = useQuery({
    queryKey: ['search', q],
    queryFn: () => api<{ groups: Group[] }>(`/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    staleTime: 5000,
  });
  const groups = useMemo(() => {
    if (!q) return [];
    const pages = pageHits(q, me);
    return [...(pages.length ? [{ kind: 'page', items: pages }] : []), ...(res.data?.groups ?? [])];
  }, [q, res.data, me]);
  const flat = groups.flatMap((g) => g.items.map((h) => ({ kind: g.kind, h })));
  useEffect(() => setActive(0), [q]);

  const go = (i: number) => {
    const x = flat[i];
    if (!x) return;
    const [path, state] = KIND[x.kind]?.to(x.h) ?? ['/dashboard'];
    navigate(path, state ? { state } : undefined);
    setOpen(false);
    setText('');
    input.current?.blur();
  };

  let n = -1;
  return (
    <div className="topbar-search" ref={box}>
      <Search size={18} />
      <input
        ref={input}
        placeholder="Search  /"
        aria-label="Search"
        role="combobox"
        aria-expanded={open && !!q}
        aria-controls="global-search-list"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, flat.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(active);
          } else if (e.key === 'Escape') {
            setOpen(false);
            input.current?.blur();
          }
        }}
      />
      {open && q && (
        <div className="search-pop" id="global-search-list" role="listbox">
          {!flat.length ? (
            <div className="search-empty muted">{res.isFetching ? 'Searching…' : 'Nothing found'}</div>
          ) : (
            groups.map((g) => (
              <div key={g.kind}>
                <div className="search-group">{KIND[g.kind]?.label ?? g.kind}</div>
                {g.items.map((h) => {
                  n += 1;
                  const i = n;
                  return (
                    <div
                      key={`${g.kind}-${h.id}`}
                      role="option"
                      aria-selected={i === active}
                      className={`search-item ${i === active ? 'active' : ''}`}
                      onMouseEnter={() => setActive(i)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        go(i);
                      }}
                    >
                      <span className={h.state === 'active' ? '' : 'muted'}>{h.name}</span>
                      {g.kind !== 'page' && g.kind !== 'clicks' && (
                        <span className="muted small"> #{h.id}</span>
                      )}
                      {h.extra && <span className="muted small search-extra">{h.extra}</span>}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
