import { Suspense, lazy, useCallback } from 'react';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import RoleRoute from './components/RoleRoute';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { useAutoLogout } from './hooks/useAutoLogout.js';
import { useTokenRefresh } from './hooks/useTokenRefresh.js';

const ContratosPage = lazy(() => import('./pages/ContratosPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const InquilinosPage = lazy(() => import('./pages/InquilinosPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const MpCallbackPage = lazy(() => import('./pages/MpCallbackPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const PagosHistorialPage = lazy(() => import('./pages/PagosHistorialPage'));
const PagosPage = lazy(() => import('./pages/PagosPage'));
const PerfilPage = lazy(() => import('./pages/PerfilPage'));
const PrivacidadPage = lazy(() => import('./pages/PrivacidadPage'));
const PropiedadesPage = lazy(() => import('./pages/PropiedadesPage'));
const PropietariosPage = lazy(() => import('./pages/PropietariosPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const UsuariosPage = lazy(() => import('./pages/UsuariosPage'));

function CargadorRuta() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-slate-950">
      <div className="flex flex-col items-center gap-3" role="status" aria-label="Cargando vista">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-slate-800 border-t-slate-300" />
        <p className="text-sm text-slate-400">Cargando vista…</p>
      </div>
    </div>
  );
}

// Vigilancia global de sesión: solo corre con sesión activa.
// - useAutoLogout cierra tras 15 min de inactividad y redirige a /login.
// - useTokenRefresh renueva el JWT a mitad de vida para que un usuario
//   activo no sea expulsado por la expiración del token.
function VigilanteInactividad() {
  const { isAuthenticated, logout, renovarSesion } = useAuth();
  const navigate = useNavigate();

  const alExpirar = useCallback(() => {
    logout();
    navigate('/login?motivo=inactividad', { replace: true });
  }, [logout, navigate]);

  useAutoLogout({ habilitado: isAuthenticated, alExpirar });
  useTokenRefresh({ habilitado: isAuthenticated, alRenovar: renovarSesion });
  return null;
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <ErrorBoundary>
          <VigilanteInactividad />
          <Suspense fallback={<CargadorRuta />}>
            <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/privacidad" element={<PrivacidadPage />} />
            <Route
              element={
                <ProtectedRoute>
                  <Layout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardPage />} />
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/propiedades" element={<PropiedadesPage />} />
              <Route path="/propietarios" element={<PropietariosPage />} />
              <Route path="/inquilinos" element={<InquilinosPage />} />
              <Route path="/contratos" element={<ContratosPage />} />
              <Route path="/pagos/historial" element={<PagosHistorialPage />} />
              <Route path="/pagos" element={<PagosPage />} />
              <Route path="/cobros" element={<PagosPage />} />
              <Route path="/perfil" element={<PerfilPage />} />
              <Route
                path="/usuarios"
                element={
                  <RoleRoute roles={['ADMIN']}>
                    <UsuariosPage />
                  </RoleRoute>
                }
              />
              <Route
                path="/mp/callback"
                element={
                  <RoleRoute roles={['ADMIN']}>
                    <MpCallbackPage />
                  </RoleRoute>
                }
              />
            </Route>
            <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;