import { Navigate, Route, Routes, useOutletContext } from 'react-router';
import type { Me } from '../api/types';
import { LoginPage } from '../features/login/LoginPage';
import { SetupPage } from '../features/setup/SetupPage';
import { UsersPage } from '../features/users/UsersPage';
import { ProfilePage } from '../features/profile/ProfilePage';
import { StatusPage } from '../features/maintenance/StatusPage';
import { BrandingPage } from '../features/settings/BrandingPage';
import {
  BotListsPage,
  MainSettingsPage,
  PrivacySettingsPage,
  SystemSettingsPage,
} from '../features/settings/GeneralSettingsPages';
import { IntegrationAccountsPage, IntegrationsPage } from '../features/integrations/IntegrationsPage';
import { PlaceholderPage } from '../features/placeholder/PlaceholderPage';
import { TrafficSourcesPage } from '../features/catalogue/TrafficSources';
import { AffiliateNetworksPage } from '../features/catalogue/AffiliateNetworks';
import { OffersPage } from '../features/catalogue/Offers';
import { LandingsPage } from '../features/catalogue/Landings';
import { ArchivePage } from '../features/maintenance/ArchivePage';
import { UiKitPage } from '../features/uikit/UiKitPage';
import { CampaignsPage } from '../features/campaigns/CampaignsPage';
import { ImportConversionsPage } from '../features/maintenance/ImportConversionsPage';
import { LogsPage } from '../features/maintenance/LogsPage';
import { SimulatePage } from '../features/maintenance/SimulatePage';
import { DeleteStatsPage } from '../features/maintenance/DeleteStatsPage';
import { UpdatePage } from '../features/maintenance/UpdatePage';
import { ConversionTypesPage } from '../features/settings/ConversionTypesPage';
import { CustomMetricsPage } from '../features/settings/CustomMetricsPage';
import { PostbackSettingsPage } from '../features/settings/PostbackSettingsPage';
import { RulesSettingsPage } from '../features/adset-rules/RulesSettingsPage';
import { RuleActionsPage } from '../features/adset-rules/RuleActionsPage';
import { CampaignEditorPage } from '../features/campaigns/CampaignEditor';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { TrendsPage } from '../features/reports/TrendsPage';
import { ReportBuilderPage } from '../features/reports/ReportBuilderPage';
import { ClicksLogPage, ConversionsLogPage } from '../features/reports/LogPages';
import { ExportsPage } from '../features/reports/ExportsPage';
import { BwListsPage } from '../features/reports/BwListsPage';
import { DomainsPage } from '../features/domains/DomainsPage';
import { GeoDbsPage } from '../features/settings/GeoDbsPage';
import { GeoProfilesPage } from '../features/maintenance/GeoProfilesPage';
import type { Section } from '../api/types';
import { Layout } from './Layout';
import { NAV, visibleNav } from './nav';

export const useCurrentUser = () => useOutletContext<Me>();

function AdminOnly({ children }: { children: React.ReactNode }) {
  const me = useCurrentUser();
  return me.user.role === 'admin' ? children : <Navigate to="/dashboard" replace />;
}

/** Members without access to a section are sent home. */
function SectionGuard({ section, children }: { section: Section; children: React.ReactNode }) {
  const me = useCurrentUser();
  const level = me.permissions.find((p) => p.section === section)?.level ?? 'none';
  return me.user.role === 'admin' || level !== 'none' ? children : <Navigate to="/" replace />;
}

const campaignEditor = (
  <SectionGuard section="campaigns">
    <CampaignEditorPage />
  </SectionGuard>
);

const reports = (el: React.ReactNode) => <SectionGuard section="reports">{el}</SectionGuard>;

const BUILT: Record<string, React.ReactNode> = {
  '/dashboard': <DashboardPage />,
  '/trends': reports(<TrendsPage />),
  '/reports/new': reports(<ReportBuilderPage />),
  '/reports/saved/:id': reports(<ReportBuilderPage />),
  '/reports/clicks': reports(<ClicksLogPage />),
  '/reports/conversions': reports(<ConversionsLogPage />),
  '/reports/exports': reports(<ExportsPage />),
  '/reports/bw_lists': reports(<BwListsPage />),
  '/campaigns': (
    <SectionGuard section="campaigns">
      <CampaignsPage />
    </SectionGuard>
  ),
  '/campaigns/:id': campaignEditor,
  '/campaigns/:id/:tab': campaignEditor,
  '/landings': (
    <SectionGuard section="landings">
      <LandingsPage />
    </SectionGuard>
  ),
  '/affiliate_networks': (
    <SectionGuard section="networks">
      <AffiliateNetworksPage />
    </SectionGuard>
  ),
  '/offers': (
    <SectionGuard section="offers">
      <OffersPage />
    </SectionGuard>
  ),
  '/traffic_sources': (
    <SectionGuard section="sources">
      <TrafficSourcesPage />
    </SectionGuard>
  ),
  '/domains': (
    <SectionGuard section="domains">
      <DomainsPage />
    </SectionGuard>
  ),
  '/settings/geo_dbs': (
    <AdminOnly>
      <GeoDbsPage />
    </AdminOnly>
  ),
  '/maintenance/geo_profiles': (
    <AdminOnly>
      <GeoProfilesPage />
    </AdminOnly>
  ),
  '/settings/main': (
    <AdminOnly>
      <MainSettingsPage />
    </AdminOnly>
  ),
  '/settings/bot_lists': (
    <AdminOnly>
      <BotListsPage />
    </AdminOnly>
  ),
  '/settings/system': (
    <AdminOnly>
      <SystemSettingsPage />
    </AdminOnly>
  ),
  '/settings/branding': (
    <AdminOnly>
      <BrandingPage />
    </AdminOnly>
  ),
  '/settings/privacy': (
    <AdminOnly>
      <PrivacySettingsPage />
    </AdminOnly>
  ),
  '/settings/conversion_types': (
    <AdminOnly>
      <ConversionTypesPage />
    </AdminOnly>
  ),
  '/settings/postback': (
    <AdminOnly>
      <PostbackSettingsPage />
    </AdminOnly>
  ),
  '/settings/custom_metrics': (
    <AdminOnly>
      <CustomMetricsPage />
    </AdminOnly>
  ),
  '/maintenance/import_conversions': (
    <AdminOnly>
      <ImportConversionsPage />
    </AdminOnly>
  ),
  '/maintenance/status': (
    <AdminOnly>
      <StatusPage />
    </AdminOnly>
  ),
  '/settings/rules': (
    <AdminOnly>
      <RulesSettingsPage />
    </AdminOnly>
  ),
  '/maintenance/adset_rules': (
    <AdminOnly>
      <RuleActionsPage />
    </AdminOnly>
  ),
  '/maintenance/logs': (
    <AdminOnly>
      <LogsPage />
    </AdminOnly>
  ),
  '/maintenance/archive': (
    <AdminOnly>
      <ArchivePage />
    </AdminOnly>
  ),
  '/maintenance/simulate': (
    <AdminOnly>
      <SimulatePage />
    </AdminOnly>
  ),
  '/maintenance/delete_stats': (
    <AdminOnly>
      <DeleteStatsPage />
    </AdminOnly>
  ),
  '/integrations': (
    <AdminOnly>
      <IntegrationsPage />
    </AdminOnly>
  ),
  '/integrations/:provider': (
    <AdminOnly>
      <IntegrationAccountsPage />
    </AdminOnly>
  ),
  '/maintenance/update': (
    <AdminOnly>
      <UpdatePage />
    </AdminOnly>
  ),
  '/ui-kit': (
    <AdminOnly>
      <UiKitPage />
    </AdminOnly>
  ),
};

function Home() {
  const me = useCurrentUser();
  return <Navigate to={visibleNav(me)[0]?.path ?? '/profile'} replace />;
}

export function AppRoutes() {
  const placeholders = NAV.filter((n) => n.path !== '/users')
    .flatMap((n) => [
      { path: n.path, title: n.label, phase: n.phase },
      ...(n.children ?? []).map((c) => ({ path: c.path, title: c.label, phase: n.phase })),
    ])
    .filter((p) => !(p.path in BUILT));
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route
          path="/users"
          element={
            <AdminOnly>
              <UsersPage />
            </AdminOnly>
          }
        />
        <Route path="/profile" element={<ProfilePage />} />
        {Object.entries(BUILT).map(([path, el]) => (
          <Route key={path} path={path} element={el} />
        ))}
        {placeholders.map((p) => (
          <Route key={p.path} path={p.path} element={<PlaceholderPage title={p.title} phase={p.phase} />} />
        ))}
        <Route path="*" element={<PlaceholderPage title="Page not found" />} />
      </Route>
    </Routes>
  );
}
