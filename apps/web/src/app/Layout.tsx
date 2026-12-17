import { Navigate, Outlet, useLocation } from 'react-router';
import { useMe } from '../api/hooks';
import { useResizableTables } from '../lib/useResizableTables';
import { PageErrorBoundary } from '../components/ErrorBoundary';
import { Spinner } from '../components/ui';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

/** Auth guard + app shell: top bar, sidebar, page. */
export function Layout() {
  const { data: me, isLoading } = useMe();
  const location = useLocation();
  useResizableTables();
  if (isLoading)
    return (
      <div className="center-page">
        <Spinner />
      </div>
    );
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <TopBar me={me} />
      <div className="shell-body">
        <Sidebar me={me} />
        <main className="page" id="main">
          <PageErrorBoundary resetKey={location.pathname}>
            <Outlet context={me} />
          </PageErrorBoundary>
        </main>
      </div>
    </div>
  );
}
