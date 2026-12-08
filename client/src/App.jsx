import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import ProductsPage from './pages/ProductsPage';
import OrdersPage from './pages/OrdersPage';

export default function App() {
  return (
    <div>
      <header className="app-header">
        <div className="header-inner">
          <NavLink to="/products" className="brand">
            Inventory & Sales Orders
          </NavLink>
          <nav className="nav-tabs" aria-label="Main navigation">
            <NavLink
              to="/products"
              className={({ isActive }) => `nav-tab ${isActive ? 'active' : ''}`}
            >
              Products
            </NavLink>
            <NavLink
              to="/orders"
              className={({ isActive }) => `nav-tab ${isActive ? 'active' : ''}`}
            >
              Orders
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="container">
        <Routes>
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="*" element={<Navigate to="/products" replace />} />
        </Routes>
      </main>
    </div>
  );
}
