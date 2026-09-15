import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import ContratosPage from './pages/ContratosPage';
import PropiedadesPage from './pages/PropiedadesPage';
import InquilinosPage from './pages/InquilinosPage';

function Placeholder({ titulo }) {
  return (
    <div style={{ padding: '20px', fontFamily: 'sans-serif' }}>
      <h1>{titulo}</h1>
      <p>Sección en construcción.</p>
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Navigate to="/propiedades" replace />} />
          <Route path="/propiedades" element={<PropiedadesPage />} />
          <Route path="/inquilinos" element={<InquilinosPage />} />
          <Route path="/contratos" element={<ContratosPage />} />
          <Route path="/pagos" element={<Placeholder titulo="Pagos" />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
