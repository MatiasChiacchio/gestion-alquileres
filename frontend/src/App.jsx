import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import ContratosPage from './pages/ContratosPage';
import InquilinosPage from './pages/InquilinosPage';
import PagosPage from './pages/PagosPage';
import PropiedadesPage from './pages/PropiedadesPage';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to="/propiedades" replace />} />
          <Route path="/propiedades" element={<PropiedadesPage />} />
          <Route path="/inquilinos" element={<InquilinosPage />} />
          <Route path="/contratos" element={<ContratosPage />} />
          <Route path="/pagos" element={<PagosPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
