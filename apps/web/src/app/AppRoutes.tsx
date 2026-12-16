import { Navigate, Route, Routes, useOutletContext } from 'react-router';
import type { Me } from '../api/types';
import { LoginPage } from '../features/login/LoginPage';
import { SetupPage } from '../features/setup/SetupPage';
import { UsersPage } from '../features/users/UsersPage';
import { ProfilePage } from '../features/profile/ProfilePage';
import { PlaceholderPage } from '../features/placeholder/PlaceholderPage';
import { Layout } from './Layout';
import { NAV, visibleNav } from './nav';

export const useCurrentUser = () => useOutletContext<Me>();

function AdminOnly({ children }: { children: React.ReactNode }) {
  const me = useCurrentUser();
  return me.user.role === 'admin' ? children : <Navigate to="/dashboard" replace />;
}

function Home() {
  const me = useCurrentUser();
  return <Navigate to={visibleNav(me)[0]?.path ?? '/profile'} replace />;
}

export function AppRoutes() {
  const placeholders = NAV.filter((n) => n.path !== '/users').flatMap((n) => [
    { path: n.path, title: n.label, phase: n.phase },
    ...(n.children ?? []).map((c) => ({ path: c.path, title: c.label, phase: n.phase })),
  ]);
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
        {placeholders.map((p) => (
          <Route key={p.path} path={p.path} element={<PlaceholderPage title={p.title} phase={p.phase} />} />
        ))}
        <Route path="*" element={<PlaceholderPage title="Page not found" />} />
      </Route>
    </Routes>
  );
}
