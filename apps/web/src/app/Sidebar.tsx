import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import type { Me } from '../api/types';
import { useUi } from '../lib/ui-state';
import { useSavedReports } from '../features/reports/reportApi';
import { visibleNav } from './nav';

export function Sidebar({ me }: { me: Me }) {
  const collapsed = useUi((s) => s.sidebarCollapsed);
  const { pathname } = useLocation();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const nav = visibleNav(me);
  const saved = useSavedReports(nav.some((n) => n.path === '/reports')).data ?? [];

  return (
    <nav className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Main">
      {nav.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.path || pathname.startsWith(item.path + '/');
        if (!item.children) {
          return (
            <NavLink
              key={item.path}
              to={item.path}
              className={`nav-item ${active ? 'active' : ''}`}
              title={item.label}
            >
              <Icon size={20} strokeWidth={1.6} />
              <span className="nav-label">{item.label}</span>
            </NavLink>
          );
        }
        const isOpen = open[item.path] ?? active;
        return (
          <div key={item.path}>
            <button
              className={`nav-item ${active ? 'active' : ''}`}
              title={item.label}
              aria-expanded={isOpen}
              onClick={() => setOpen({ ...open, [item.path]: !isOpen })}
            >
              <Icon size={20} strokeWidth={1.6} />
              <span className="nav-label">{item.label}</span>
              <span className="nav-chevron">
                {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </span>
            </button>
            {isOpen && !collapsed && (
              <div className="nav-sub">
                {item.children.map((c) => (
                  <NavLink
                    key={c.path}
                    to={c.path}
                    className={({ isActive }) => `nav-subitem ${isActive ? 'active' : ''}`}
                  >
                    {c.label}
                  </NavLink>
                ))}
                {item.path === '/reports' &&
                  saved
                    .filter((s) => s.in_sidebar)
                    .map((s) => (
                      <NavLink
                        key={s.id}
                        to={`/reports/saved/${s.id}`}
                        className={({ isActive }) => `nav-subitem saved ${isActive ? 'active' : ''}`}
                        title={s.name}
                      >
                        {s.name}
                      </NavLink>
                    ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
