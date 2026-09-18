import { BrowserRouter, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import RoleRoute from './components/RoleRoute';
import { AuthProvider } from './context/AuthContext.jsx';
import ContratosPage from './pages/ContratosPage';
import DashboardPage from './pages/DashboardPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import InquilinosPage from './pages/InquilinosPage';
import LoginPage from './pages/LoginPage';
import NotFoundPage from './pages/NotFoundPage';
import PagosHistorialPage from './pages/PagosHistorialPage';
import PagosPage from './pages/PagosPage';
import PropiedadesPage from './pages/PropiedadesPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import UsuariosPage from './pages/UsuariosPage';

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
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
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
