import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout/Layout';
import ProfileCompletionGate from './components/ProfileCompletionGate';
import LoginPage from './pages/Login/LoginPage';
import OAuthCallbackPage from './pages/Login/OAuthCallbackPage';
import DashboardPage from './pages/Dashboard/DashboardPage';
import UsersPage from './pages/Users/UsersPage';
import RolesPage from './pages/Roles/RolesPage';
import PermissionsPage from './pages/Permissions/PermissionsPage';
import SecurityPage from './pages/Security/SecurityPage';
import SportsPage from './pages/Sports/SportsPage';
import TournamentsPage from './pages/Tournaments/TournamentsPage';
import MatchTrackingPage from './pages/MatchTracking/MatchTrackingPage';

const BetsPage = lazy(() => import('./pages/Bets/BetsPage'));
const TicketsPage = lazy(() => import('./pages/Tickets/TicketsPage'));
const FavoriteTeamsPage = lazy(() => import('./pages/FavoriteTeams/FavoriteTeamsPage'));
const ChatPage = lazy(() => import('./pages/Chat/ChatPage'));

// Protected Route Component
function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          backgroundColor: '#0a0f1e',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '16px',
        }}
      >
        <div className="spinner spinner-lg"></div>
        <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
          Verificando sesión segura...
        </span>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <ProfileCompletionGate>{children}</ProfileCompletionGate>;
}

export default function App() {
  return (
    <Routes>
      {/* Public Route */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/callback/:provider" element={<OAuthCallbackPage />} />

      {/* Protected Layout Routes */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="roles" element={<RolesPage />} />
        <Route path="permissions" element={<PermissionsPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="sports" element={<SportsPage />} />
        <Route path="tournaments" element={<TournamentsPage />} />
        <Route
          path="apuestas"
          element={(
            <Suspense fallback={<div className="spinner spinner-lg" aria-label="Cargando apuestas" />}>
              <BetsPage />
            </Suspense>
          )}
        />
        <Route
          path="boletos"
          element={(
            <Suspense fallback={<div className="spinner spinner-lg" aria-label="Cargando entradas" />}>
              <TicketsPage />
            </Suspense>
          )}
        />
        <Route
          path="mis-equipos"
          element={(
            <Suspense fallback={<div className="spinner spinner-lg" aria-label="Cargando equipos seguidos" />}>
              <FavoriteTeamsPage />
            </Suspense>
          )}
        />
        <Route
          path="chat"
          element={(
            <Suspense fallback={<div className="spinner spinner-lg" aria-label="Cargando chat" />}>
              <ChatPage />
            </Suspense>
          )}
        />
        <Route path="partidos/:matchId/seguimiento" element={<MatchTrackingPage />} />
      </Route>

      {/* Catch-all fallback */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
