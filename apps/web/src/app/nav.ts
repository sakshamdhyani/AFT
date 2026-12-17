import {
  ChartArea,
  Crosshair,
  FileText,
  Gauge,
  Globe,
  LayoutGrid,
  Route,
  Settings,
  Tag,
  TrendingUp,
  Users,
  UsersRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { Me, Section } from '../api/types';

export interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  /** Permission section that must not be 'none' for members. */
  section?: Section;
  adminOnly?: boolean;
  children?: { label: string; path: string }[];
  /** Phase that builds the page (for the placeholder). */
  phase: number;
}

/** Sidebar, in the order of the reference UI (docs/AFT-UI-spec.md §1). */
export const NAV: NavItem[] = [
  { label: 'Dashboard', path: '/dashboard', icon: Gauge, phase: 5 },
  { label: 'Campaigns', path: '/campaigns', icon: Crosshair, section: 'campaigns', phase: 3 },
  { label: 'Landing Pages', path: '/landings', icon: FileText, section: 'landings', phase: 2 },
  {
    label: 'Affiliate Networks',
    path: '/affiliate_networks',
    icon: UsersRound,
    section: 'networks',
    phase: 2,
  },
  { label: 'Offers', path: '/offers', icon: Tag, section: 'offers', phase: 2 },
  { label: 'Traffic Sources', path: '/traffic_sources', icon: Route, section: 'sources', phase: 2 },
  {
    label: 'Reports',
    path: '/reports',
    icon: ChartArea,
    section: 'reports',
    phase: 5,
    children: [
      { label: 'Create report', path: '/reports/new' },
      { label: 'Clicks log', path: '/reports/clicks' },
      { label: 'Conversions log', path: '/reports/conversions' },
      { label: 'Exported reports', path: '/reports/exports' },
      { label: 'Black and White Lists', path: '/reports/bw_lists' },
    ],
  },
  { label: 'Trends', path: '/trends', icon: TrendingUp, section: 'reports', phase: 5 },
  { label: 'Domains', path: '/domains', icon: Globe, section: 'domains', phase: 6 },
  { label: 'Users', path: '/users', icon: Users, adminOnly: true, phase: 1 },
  {
    label: 'Settings',
    path: '/settings',
    icon: Settings,
    adminOnly: true,
    phase: 7,
    children: [
      { label: 'Main', path: '/settings/main' },
      { label: 'Bot lists', path: '/settings/bot_lists' },
      { label: 'System', path: '/settings/system' },
      { label: 'Privacy', path: '/settings/privacy' },
      { label: 'Branding', path: '/settings/branding' },
      { label: 'Postback URL', path: '/settings/postback' },
      { label: 'Custom metrics', path: '/settings/custom_metrics' },
      { label: 'Conversion types', path: '/settings/conversion_types' },
      { label: 'Geo DBs', path: '/settings/geo_dbs' },
      { label: 'Rules and alerts', path: '/settings/rules' },
    ],
  },
  {
    label: 'Maintenance',
    path: '/maintenance',
    icon: Wrench,
    adminOnly: true,
    phase: 7,
    children: [
      { label: 'Geo profiles', path: '/maintenance/geo_profiles' },
      { label: 'Status', path: '/maintenance/status' },
      { label: 'Logs', path: '/maintenance/logs' },
      { label: 'Ad set rule actions', path: '/maintenance/adset_rules' },
      { label: 'Archive', path: '/maintenance/archive' },
      { label: 'Import conversions', path: '/maintenance/import_conversions' },
      { label: 'Simulate traffic', path: '/maintenance/simulate' },
      { label: 'Delete statistics', path: '/maintenance/delete_stats' },
      { label: 'Update AFT', path: '/maintenance/update' },
    ],
  },
  { label: 'Integrations', path: '/integrations', icon: LayoutGrid, adminOnly: true, phase: 8 },
];

export function visibleNav(me: Me): NavItem[] {
  const admin = me.user.role === 'admin';
  return NAV.filter((item) => {
    if (item.adminOnly) return admin;
    if (!item.section || admin) return true;
    return me.permissions.find((p) => p.section === item.section)?.level !== 'none';
  });
}
