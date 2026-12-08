import { useEffect, useState } from 'react';
import { ApiError, createProduct, fetchProducts, formatINR } from '../api';
import Toast from '../components/Toast';

const initialForm = {
  name: '',
  sku: '',
  unitPrice: '',
  stock: '',
};

export default function ProductsPage() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(initialForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [banner, setBanner] = useState(null);

  async function loadProducts() {
    setLoading(true);
    try {
      const data = await fetchProducts();
      setProducts(data);
    } catch (err) {
      setBanner({ type: 'error', message: err.message || 'Failed to load products' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProducts();
  }, []);

  function validateForm(values) {
    const errors = {};
    if (!values.name.trim()) {
      errors.name = 'Product name is required';
    }
    if (!values.sku.trim()) {
      errors.sku = 'SKU is required';
    }

    const priceNum = Number(values.unitPrice);
    if (
      values.unitPrice === '' ||
      !Number.isFinite(priceNum) ||
      priceNum <= 0 ||
      Math.abs(Math.round(priceNum * 100) - priceNum * 100) >= 1e-7
    ) {
      errors.unitPrice = 'Enter a price > 0 with at most 2 decimals';
    }

    const stockNum = Number(values.stock);
    if (values.stock === '' || !Number.isInteger(stockNum) || stockNum < 0) {
      errors.stock = 'Enter an integer stock of 0 or more';
    }

    return errors;
  }

  function handleChange(e) {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBanner(null);

    const clientErrors = validateForm(form);
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }

    setSubmitting(true);
    try {
      const created = await createProduct({
        name: form.name.trim(),
        sku: form.sku.trim().toUpperCase(),
        unitPrice: Number(form.unitPrice),
        stock: Number(form.stock),
      });
      setProducts((prev) => [created, ...prev]);
      setForm(initialForm);
      setFieldErrors({});
      setBanner({ type: 'success', message: `Created product ${created.name} (${created.sku})` });
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setFieldErrors(err.details);
      }
      setBanner({ type: 'error', message: err.message || 'Failed to create product' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Toast
        message={banner?.message}
        type={banner?.type}
        onDismiss={() => setBanner(null)}
      />

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">Add Product</h2>
        </div>
        <form onSubmit={handleSubmit} noValidate>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="prod-name">Product Name</label>
              <input
                id="prod-name"
                name="name"
                type="text"
                placeholder="e.g. Steel Bolts M8"
                value={form.name}
                onChange={handleChange}
                className={fieldErrors.name ? 'has-error' : ''}
              />
              {fieldErrors.name && <span className="field-error">{fieldErrors.name}</span>}
            </div>

            <div className="field">
              <label htmlFor="prod-sku">SKU</label>
              <input
                id="prod-sku"
                name="sku"
                type="text"
                placeholder="e.g. SKU-A"
                value={form.sku}
                onChange={handleChange}
                className={fieldErrors.sku ? 'has-error' : ''}
              />
              {fieldErrors.sku && <span className="field-error">{fieldErrors.sku}</span>}
            </div>

            <div className="field">
              <label htmlFor="prod-price">Unit Price (INR)</label>
              <input
                id="prod-price"
                name="unitPrice"
                type="number"
                step="0.01"
                min="0.01"
                placeholder="250.00"
                value={form.unitPrice}
                onChange={handleChange}
                className={fieldErrors.unitPrice ? 'has-error' : ''}
              />
              {fieldErrors.unitPrice && (
                <span className="field-error">{fieldErrors.unitPrice}</span>
              )}
            </div>

            <div className="field">
              <label htmlFor="prod-stock">Available Stock</label>
              <input
                id="prod-stock"
                name="stock"
                type="number"
                step="1"
                min="0"
                placeholder="10"
                value={form.stock}
                onChange={handleChange}
                className={fieldErrors.stock ? 'has-error' : ''}
              />
              {fieldErrors.stock && <span className="field-error">{fieldErrors.stock}</span>}
            </div>
          </div>

          <div className="form-actions">
            <span className="muted">SKUs are stored uppercase and must be unique.</span>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Adding...' : 'Add Product'}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">Products ({products.length})</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={loadProducts}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {loading && products.length === 0 ? (
          <p className="muted">Loading products...</p>
        ) : products.length === 0 ? (
          <p className="muted">No products yet. Add your first product above.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>SKU</th>
                  <th className="num">Unit Price</th>
                  <th className="num">Available Stock</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p._id}>
                    <td>{p.name}</td>
                    <td>
                      <span className="sku-code">{p.sku}</span>
                    </td>
                    <td className="num">{formatINR(p.unitPrice)}</td>
                    <td className="num">{p.stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
