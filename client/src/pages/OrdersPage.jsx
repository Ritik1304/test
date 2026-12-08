import { useEffect, useState } from 'react';
import {
  ApiError,
  cancelOrder,
  confirmOrder,
  createOrder,
  fetchOrders,
  fetchProducts,
  formatINR,
} from '../api';
import Toast from '../components/Toast';

function createEmptyRow() {
  return { productId: '', quantity: '1' };
}

function toPaise(val) {
  return Math.round((Number(val) + Number.EPSILON) * 100);
}

export default function OrdersPage() {
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [pendingOrderId, setPendingOrderId] = useState(null);

  const [customerName, setCustomerName] = useState('');
  const [rows, setRows] = useState([createEmptyRow()]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [banner, setBanner] = useState(null);

  async function loadData() {
    setLoading(true);
    try {
      const [prodData, orderData] = await Promise.all([fetchProducts(), fetchOrders()]);
      setProducts(prodData);
      setOrders(orderData);
    } catch (err) {
      setBanner({ type: 'error', message: err.message || 'Failed to load orders data' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const productMap = new Map(products.map((p) => [p._id, p]));

  function getRowLineTotal(row) {
    const prod = productMap.get(row.productId);
    const qty = Number(row.quantity);
    if (!prod || !Number.isInteger(qty) || qty < 1) return 0;
    return (toPaise(prod.unitPrice) * qty) / 100;
  }

  const grandTotalPreview =
    rows.reduce((sumPaise, row) => {
      const prod = productMap.get(row.productId);
      const qty = Number(row.quantity);
      if (!prod || !Number.isInteger(qty) || qty < 1) return sumPaise;
      return sumPaise + toPaise(prod.unitPrice) * qty;
    }, 0) / 100;

  function validateOrder() {
    const errors = {};
    if (!customerName.trim()) {
      errors.customerName = 'Customer name is required';
    }
    if (rows.length === 0) {
      errors.items = 'Add at least one item';
    }
    rows.forEach((row, idx) => {
      if (!row.productId) {
        errors[`items[${idx}].productId`] = 'Select a product';
      }
      const qty = Number(row.quantity);
      if (row.quantity === '' || !Number.isInteger(qty) || qty < 1) {
        errors[`items[${idx}].quantity`] = 'Quantity must be an integer >= 1';
      }
    });
    return errors;
  }

  function updateRow(idx, field, value) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
    const key = `items[${idx}].${field}`;
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  function addRow() {
    setRows((prev) => [...prev, createEmptyRow()]);
  }

  function removeRow(idx) {
    setRows((prev) => prev.filter((_, i) => i !== idx));
    setFieldErrors({});
  }

  async function handleCreateOrder(e) {
    e.preventDefault();
    setBanner(null);

    const clientErrors = validateOrder();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }

    setSubmitting(true);
    try {
      const created = await createOrder({
        customerName: customerName.trim(),
        items: rows.map((r) => ({
          productId: r.productId,
          quantity: Number(r.quantity),
        })),
      });
      setOrders((prev) => [created, ...prev]);
      setCustomerName('');
      setRows([createEmptyRow()]);
      setFieldErrors({});
      setBanner({
        type: 'success',
        message: `Draft order created for ${created.customerName} (${formatINR(created.grandTotal)})`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setFieldErrors(err.details);
      }
      setBanner({ type: 'error', message: err.message || 'Failed to create order' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOrderAction(orderId, action) {
    setBanner(null);
    setPendingOrderId(orderId);
    try {
      const updated =
        action === 'confirm' ? await confirmOrder(orderId) : await cancelOrder(orderId);
      setOrders((prev) => prev.map((o) => (o._id === updated._id ? updated : o)));
      const refreshedProducts = await fetchProducts();
      setProducts(refreshedProducts);
      setBanner({
        type: 'success',
        message: `Order for ${updated.customerName} is now ${updated.status}`,
      });
    } catch (err) {
      setBanner({ type: 'error', message: err.message || `Failed to ${action} order` });
    } finally {
      setPendingOrderId(null);
    }
  }

  function getBadgeClass(status) {
    if (status === 'Confirmed') return 'badge badge-confirmed';
    if (status === 'Cancelled') return 'badge badge-cancelled';
    return 'badge badge-draft';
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
          <h2 className="card-title">Create Sales Order (Draft)</h2>
        </div>

        <form onSubmit={handleCreateOrder} noValidate>
          <div className="field" style={{ maxWidth: 420, marginBottom: 16 }}>
            <label htmlFor="customer-name">Customer Name</label>
            <input
              id="customer-name"
              type="text"
              placeholder="e.g. Acme Distributors"
              value={customerName}
              onChange={(e) => {
                setCustomerName(e.target.value);
                if (fieldErrors.customerName) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.customerName;
                    return next;
                  });
                }
              }}
              className={fieldErrors.customerName ? 'has-error' : ''}
            />
            {fieldErrors.customerName && (
              <span className="field-error">{fieldErrors.customerName}</span>
            )}
          </div>

          <div style={{ marginBottom: 8 }}>
            <label style={{ fontSize: '0.85rem', fontWeight: 600 }}>Order Items</label>
          </div>

          {rows.map((row, idx) => {
            const prodErr = fieldErrors[`items[${idx}].productId`];
            const qtyErr = fieldErrors[`items[${idx}].quantity`];
            return (
              <div className="item-row" key={idx}>
                <div className="field">
                  <select
                    aria-label={`Product for row ${idx + 1}`}
                    value={row.productId}
                    onChange={(e) => updateRow(idx, 'productId', e.target.value)}
                    className={prodErr ? 'has-error' : ''}
                  >
                    <option value="">Select product...</option>
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} ({p.sku}) — {formatINR(p.unitPrice)} — Stock: {p.stock}
                      </option>
                    ))}
                  </select>
                  {prodErr && <span className="field-error">{prodErr}</span>}
                </div>

                <div className="field">
                  <input
                    aria-label={`Quantity for row ${idx + 1}`}
                    type="number"
                    min="1"
                    step="1"
                    placeholder="Qty"
                    value={row.quantity}
                    onChange={(e) => updateRow(idx, 'quantity', e.target.value)}
                    className={qtyErr ? 'has-error' : ''}
                  />
                  {qtyErr && <span className="field-error">{qtyErr}</span>}
                </div>

                <div className="line-preview" title="Line total preview">
                  {formatINR(getRowLineTotal(row))}
                </div>

                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => removeRow(idx)}
                  disabled={rows.length === 1 || submitting}
                >
                  Remove
                </button>
              </div>
            );
          })}

          {fieldErrors.items && <div className="field-error">{fieldErrors.items}</div>}

          <div className="form-actions">
            <button type="button" className="btn" onClick={addRow} disabled={submitting}>
              + Add Item
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <span className="grand-total">Grand Total: {formatINR(grandTotalPreview)}</span>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || products.length === 0}
              >
                {submitting ? 'Creating...' : 'Create Draft Order'}
              </button>
            </div>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">Sales Orders ({orders.length})</h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={loadData}
            disabled={loading}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {loading && orders.length === 0 ? (
          <p className="muted">Loading orders...</p>
        ) : orders.length === 0 ? (
          <p className="muted">No orders yet. Create a draft order above.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Status</th>
                  <th>Items</th>
                  <th className="num">Grand Total</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order) => {
                  const isBusy = pendingOrderId === order._id;
                  return (
                    <tr key={order._id}>
                      <td>
                        <div>
                          <strong>{order.customerName}</strong>
                        </div>
                        <div className="muted">
                          {new Date(order.createdAt).toLocaleString()}
                        </div>
                      </td>
                      <td>
                        <span className={getBadgeClass(order.status)}>{order.status}</span>
                      </td>
                      <td>
                        <ul className="order-items-list">
                          {order.items.map((item, i) => (
                            <li key={`${item.product}-${i}`}>
                              {item.name} (<span className="sku-code">{item.sku}</span>) ×{' '}
                              {item.quantity} @ {formatINR(item.unitPrice)} ={' '}
                              <strong>{formatINR(item.lineTotal)}</strong>
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="num">
                        <strong>{formatINR(order.grandTotal)}</strong>
                      </td>
                      <td>
                        <div className="order-actions">
                          {order.status === 'Draft' && (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={isBusy}
                              onClick={() => handleOrderAction(order._id, 'confirm')}
                            >
                              {isBusy ? 'Working...' : 'Confirm'}
                            </button>
                          )}
                          {(order.status === 'Draft' || order.status === 'Confirmed') && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={isBusy}
                              onClick={() => handleOrderAction(order._id, 'cancel')}
                            >
                              {isBusy ? 'Working...' : 'Cancel'}
                            </button>
                          )}
                          {order.status === 'Cancelled' && (
                            <span className="muted">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
