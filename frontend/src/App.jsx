import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import RoleRoute from './components/RoleRoute';
import { AuthProvider } from './context/AuthContext.jsx';

const ContratosPage = lazy(() => import('./pages/ContratosPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const InquilinosPage = lazy(() => import('./pages/InquilinosPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const PagosHistorialPage = lazy(() => import('./pages/PagosHistorialPage'));
const PagosPage = lazy(() => import('./pages/PagosPage'));
const PropiedadesPage = lazy(() => import('./pages/PropiedadesPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const UsuariosPage = lazy(() => import('./pages/UsuariosPage'));

function CargadorRuta() {
  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-white dark:bg-slate-950">
      <div className="flex flex-col items-center gap-3" role="status" aria-label="Cargando vista">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-slate-200 border-t-slate-600 dark:border-slate-800 dark:border-t-slate-300" />
        <p className="text-sm text-slate-500 dark:text-slate-400">Cargando vista…</p>
      </div>
    </div>
  );
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<CargadorRuta />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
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
              <Route path="/inquilinos" element={<InquilinosPage />} />
              <Route path="/contratos" element={<ContratosPage />} />
              <Route path="/pagos/historial" element={<PagosHistorialPage />} />
              <Route path="/pagos" element={<PagosPage />} />
              <Route path="/cobros" element={<PagosPage />} />
              <Route
                path="/usuarios"
                element={
                  <RoleRoute roles={['ADMIN']}>
                    <UsuariosPage />
                  </RoleRoute>
                }
              />
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
