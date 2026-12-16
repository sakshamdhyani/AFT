import * as Menu from '@radix-ui/react-dropdown-menu';
import { Bell, CircleHelp, CircleUserRound, LogOut, Menu as MenuIcon, Search, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useBranding, useLogout } from '../api/hooks';
import type { Me } from '../api/types';
import { useUi } from '../lib/ui-state';

export function TopBar({ me }: { me: Me }) {
  const toggle = useUi((s) => s.toggleSidebar);
  const branding = useBranding().data;
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="icon-btn" onClick={toggle} aria-label="Toggle sidebar">
          <MenuIcon size={22} />
        </button>
        <a
          className="logo"
          href="/admin/dashboard"
          onClick={(e) => (e.preventDefault(), navigate('/dashboard'))}
        >
          {branding?.logo ? <img src={branding.logo} alt="" /> : (branding?.app_name ?? 'AFT')}
        </a>
        <span className="edition">EXPERT</span>
      </div>
      <div className="topbar-search">
        <Search size={18} />
        <input placeholder="Search" aria-label="Search" disabled title="Global search arrives in Phase 7" />
      </div>
      <div className="topbar-right">
        <button className="icon-btn" aria-label="Help" title="Help">
          <CircleHelp size={22} strokeWidth={1.6} />
        </button>
        <button className="icon-btn" aria-label="Notifications" title="Notifications">
          <Bell size={22} strokeWidth={1.6} />
        </button>
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="Profile">
            <CircleUserRound size={22} strokeWidth={1.6} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="menu" align="end" sideOffset={6}>
              <div className="menu-header">
                <div className="menu-title">{me.user.login}</div>
                <div className="menu-sub">{me.user.role === 'admin' ? 'Administrator' : 'Member'}</div>
              </div>
              <Menu.Item className="menu-item" onSelect={() => navigate('/profile')}>
                <UserRound size={16} /> Profile
              </Menu.Item>
              <Menu.Separator className="menu-sep" />
              <Menu.Item
                className="menu-item"
                onSelect={() =>
                  logout.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })
                }
              >
                <LogOut size={16} /> Log out
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </header>
  );
}
