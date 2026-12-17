import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  RotateCcw,
  BookOpen,
  Braces,
  Bug,
  CircleHelp,
  CircleUserRound,
  Keyboard,
  LogOut,
  Menu as MenuIcon,
  UserRound,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Modal } from '../components/Modal';
import { useBranding, useLogout } from '../api/hooks';
import type { Me } from '../api/types';
import { useUi } from '../lib/ui-state';
import { clearAllWidths } from '../lib/columnWidths';
import { USER_DOCS } from '../lib/docs';
import { GlobalSearch } from './GlobalSearch';
import { NotificationsBell } from './NotificationsBell';

const REPO = 'https://github.com/sakshamdhyani/AFT';
const HELP = {
  docs: USER_DOCS,
  clients: `${REPO}/tree/main/clients`,
  issues: `${REPO}/issues`,
};

export function TopBar({ me }: { me: Me }) {
  const [keys, setKeys] = useState(false);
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
      <GlobalSearch me={me} />
      <div className="topbar-right">
        <Menu.Root>
          <Menu.Trigger className="icon-btn" aria-label="Help" title="Help">
            <CircleHelp size={22} strokeWidth={1.6} />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content className="menu" align="end" sideOffset={6}>
              <Menu.Item className="menu-item" onSelect={() => window.open(HELP.docs, '_blank', 'noopener')}>
                <BookOpen size={16} /> Documentation
              </Menu.Item>
              <Menu.Item
                className="menu-item"
                onSelect={() => window.open('/admin/api/v1/openapi.json', '_blank', 'noopener')}
              >
                <Braces size={16} /> Admin API (OpenAPI)
              </Menu.Item>
              <Menu.Item
                className="menu-item"
                onSelect={() => window.open(HELP.clients, '_blank', 'noopener')}
              >
                <Braces size={16} /> Click API and clients
              </Menu.Item>
              <Menu.Item className="menu-item" onSelect={() => setKeys(true)}>
                <Keyboard size={16} /> Keyboard shortcuts
              </Menu.Item>
              <Menu.Separator className="menu-sep" />
              <Menu.Item
                className="menu-item"
                onSelect={() => window.open(HELP.issues, '_blank', 'noopener')}
              >
                <Bug size={16} /> Report a problem
              </Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
        <Modal open={keys} onClose={() => setKeys(false)} title="Keyboard shortcuts" width={420}>
          <table className="table">
            <tbody>
              <tr>
                <td>
                  <kbd>/</kbd>
                </td>
                <td>Search campaigns, offers, pages and clicks</td>
              </tr>
              <tr>
                <td>
                  <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd>
                </td>
                <td>Move through search results and open one</td>
              </tr>
              <tr>
                <td>
                  <kbd>Esc</kbd>
                </td>
                <td>Close search, menus and dialogs</td>
              </tr>
            </tbody>
          </table>
        </Modal>
        <NotificationsBell />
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
              <Menu.Item
                className="menu-item"
                title="Put every table column and the campaign editor divider back to their default widths"
                onSelect={() => {
                  clearAllWidths(window.localStorage);
                  window.location.reload();
                }}
              >
                <RotateCcw size={16} /> Reset column widths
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
