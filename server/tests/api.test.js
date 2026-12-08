const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const app = require('../src/app');
const { resetCachedConnection } = require('../src/config/db');
const Product = require('../src/models/Product');
const Order = require('../src/models/Order');

let replSet;

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  process.env.MONGODB_URI = replSet.getUri();
  resetCachedConnection();
  // Ensure indexes are built cleanly before tests start
  await mongoose.connect(process.env.MONGODB_URI);
  await Product.syncIndexes();
});

test.after(async () => {
  await mongoose.disconnect();
  resetCachedConnection();
  if (replSet) {
    await replSet.stop();
  }
});

test.beforeEach(async () => {
  await Product.deleteMany({});
  await Order.deleteMany({});
});

test('GET /api/health returns ok and connected db', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.db, 'connected');
});

test('PRD acceptance steps 1-12: products, orders, stock rules, atomicity, idempotency', async () => {
  // Step 1: Create A (SKU-A, INR 250, stock 10) and B (SKU-B, INR 500, stock 5)
  const resA = await request(app).post('/api/products').send({
    name: 'Product A',
    sku: ' sku-a ',
    unitPrice: 250,
    stock: 10,
  });
  assert.equal(resA.status, 201);
  assert.equal(resA.body.sku, 'SKU-A');
  assert.equal(resA.body.unitPrice, 250);
  assert.equal(resA.body.stock, 10);

  const resB = await request(app).post('/api/products').send({
    name: 'Product B',
    sku: 'SKU-B',
    unitPrice: 500,
    stock: 5,
  });
  assert.equal(resB.status, 201);

  const listRes = await request(app).get('/api/products');
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.length, 2);

  // Step 2: Duplicate SKU-A (case-insensitive) -> 409
  const dupRes = await request(app).post('/api/products').send({
    name: 'Duplicate A',
    sku: 'sku-a',
    unitPrice: 100,
    stock: 2,
  });
  assert.equal(dupRes.status, 409);
  assert.ok(dupRes.body.error);

  // Step 3: Negative price or stock, fractional stock, missing name -> 400 with field details
  const badPrice = await request(app).post('/api/products').send({
    name: 'Bad Price',
    sku: 'SKU-BAD1',
    unitPrice: -10,
    stock: 5,
  });
  assert.equal(badPrice.status, 400);
  assert.ok(badPrice.body.details.unitPrice);

  const badStock = await request(app).post('/api/products').send({
    name: 'Bad Stock',
    sku: 'SKU-BAD2',
    unitPrice: 10,
    stock: 1.5,
  });
  assert.equal(badStock.status, 400);
  assert.ok(badStock.body.details.stock);

  const prodAId = resA.body._id;
  const prodBId = resB.body._id;

  // Step 4: Create order for A x 3 and B x 2 -> Draft, Grand Total 1750, stock unchanged
  const orderRes = await request(app).post('/api/orders').send({
    customerName: 'Acme Corp',
    items: [
      { productId: prodAId, quantity: 3 },
      { productId: prodBId, quantity: 2 },
    ],
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.body.status, 'Draft');
  assert.equal(orderRes.body.grandTotal, 1750);
  assert.equal(orderRes.body.items[0].lineTotal, 750);
  assert.equal(orderRes.body.items[1].lineTotal, 1000);

  let prodA = await Product.findById(prodAId);
  let prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 10);
  assert.equal(prodB.stock, 5);

  const orderId = orderRes.body._id;

  // Step 5: Confirm order -> Confirmed, stock A=7, B=3
  const confirm1 = await request(app).post(`/api/orders/${orderId}/confirm`);
  assert.equal(confirm1.status, 200);
  assert.equal(confirm1.body.status, 'Confirmed');

  prodA = await Product.findById(prodAId);
  prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 7);
  assert.equal(prodB.stock, 3);

  // Step 6: Confirm again -> idempotent no-op, stock stays A=7, B=3
  const confirm2 = await request(app).post(`/api/orders/${orderId}/confirm`);
  assert.equal(confirm2.status, 200);
  assert.equal(confirm2.body.status, 'Confirmed');

  prodA = await Product.findById(prodAId);
  prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 7);
  assert.equal(prodB.stock, 3);

  // Step 7: Create order for B x 6 and confirm -> 409 insufficient stock, stock unchanged
  const orderB6 = await request(app).post('/api/orders').send({
    customerName: 'Big Buyer',
    items: [{ productId: prodBId, quantity: 6 }],
  });
  assert.equal(orderB6.status, 201);
  const confirmB6 = await request(app).post(`/api/orders/${orderB6.body._id}/confirm`);
  assert.equal(confirmB6.status, 409);
  assert.match(confirmB6.body.error, /Product B/);
  assert.match(confirmB6.body.error, /3/);
  assert.match(confirmB6.body.error, /6/);

  prodA = await Product.findById(prodAId);
  prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 7);
  assert.equal(prodB.stock, 3);

  // Step 8: Order with quantity 0 or -1 -> 400 rejected
  const zeroQty = await request(app).post('/api/orders').send({
    customerName: 'Zero Qty',
    items: [{ productId: prodAId, quantity: 0 }],
  });
  assert.equal(zeroQty.status, 400);

  const negQty = await request(app).post('/api/orders').send({
    customerName: 'Neg Qty',
    items: [{ productId: prodAId, quantity: -1 }],
  });
  assert.equal(negQty.status, 400);

  // Step 9: Cancel confirmed order from step 4 -> Cancelled, stock A=10, B=5
  const cancel1 = await request(app).post(`/api/orders/${orderId}/cancel`);
  assert.equal(cancel1.status, 200);
  assert.equal(cancel1.body.status, 'Cancelled');

  prodA = await Product.findById(prodAId);
  prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 10);
  assert.equal(prodB.stock, 5);

  // Step 10: Cancel again -> idempotent no-op, stock stays A=10, B=5
  const cancel2 = await request(app).post(`/api/orders/${orderId}/cancel`);
  assert.equal(cancel2.status, 200);
  assert.equal(cancel2.body.status, 'Cancelled');

  prodA = await Product.findById(prodAId);
  prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 10);
  assert.equal(prodB.stock, 5);

  // Confirming a Cancelled order -> 409
  const confirmCancelled = await request(app).post(`/api/orders/${orderId}/confirm`);
  assert.equal(confirmCancelled.status, 409);

  // Step 11: Persistence check via GET
  const getOrders = await request(app).get('/api/orders');
  assert.equal(getOrders.status, 200);
  assert.equal(getOrders.body.length, 2);

  // Step 12: Multi-line failure atomicity: A x 1 + B x 6, confirm -> 409, A NOT deducted
  const atomicOrder = await request(app).post('/api/orders').send({
    customerName: 'Atomic Check',
    items: [
      { productId: prodAId, quantity: 1 },
      { productId: prodBId, quantity: 6 },
    ],
  });
  assert.equal(atomicOrder.status, 201);

  const confirmAtomic = await request(app).post(`/api/orders/${atomicOrder.body._id}/confirm`);
  assert.equal(confirmAtomic.status, 409);

  prodA = await Product.findById(prodAId);
  prodB = await Product.findById(prodBId);
  assert.equal(prodA.stock, 10);
  assert.equal(prodB.stock, 5);

  // Order remained Draft after aborted confirm
  const fetchedAtomic = await request(app).get(`/api/orders/${atomicOrder.body._id}`);
  assert.equal(fetchedAtomic.status, 200);
  assert.equal(fetchedAtomic.body.status, 'Draft');
});

test('Merges duplicate product lines, cancels Draft without stock change, rejects unknown product', async () => {
  const prod = await Product.create({
    name: 'Widget',
    sku: 'SKU-W',
    unitPrice: 19.99,
    stock: 4,
  });

  // Duplicate product lines merged: 2 + 2 = 4
  const orderRes = await request(app).post('/api/orders').send({
    customerName: 'Merge Customer',
    items: [
      { productId: prod._id.toString(), quantity: 2 },
      { productId: prod._id.toString(), quantity: 2 },
    ],
  });
  assert.equal(orderRes.status, 201);
  assert.equal(orderRes.body.items.length, 1);
  assert.equal(orderRes.body.items[0].quantity, 4);
  assert.equal(orderRes.body.grandTotal, 79.96);

  // Cancel Draft order -> Cancelled, stock stays 4
  const cancelDraft = await request(app).post(`/api/orders/${orderRes.body._id}/cancel`);
  assert.equal(cancelDraft.status, 200);
  assert.equal(cancelDraft.body.status, 'Cancelled');

  const reloaded = await Product.findById(prod._id);
  assert.equal(reloaded.stock, 4);

  // Unknown product -> 404
  const fakeId = new mongoose.Types.ObjectId().toString();
  const unknownProd = await request(app).post('/api/orders').send({
    customerName: 'Ghost',
    items: [{ productId: fakeId, quantity: 1 }],
  });
  assert.equal(unknownProd.status, 404);
});

test('Concurrent confirmations never oversell or double-deduct stock', async () => {
  const prod = await Product.create({
    name: 'Limited Item',
    sku: 'SKU-LIM',
    unitPrice: 100,
    stock: 5,
  });

  const o1 = await request(app).post('/api/orders').send({
    customerName: 'Buyer 1',
    items: [{ productId: prod._id.toString(), quantity: 4 }],
  });
  const o2 = await request(app).post('/api/orders').send({
    customerName: 'Buyer 2',
    items: [{ productId: prod._id.toString(), quantity: 4 }],
  });

  const [r1, r2] = await Promise.all([
    request(app).post(`/api/orders/${o1.body._id}/confirm`),
    request(app).post(`/api/orders/${o2.body._id}/confirm`),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  const updated = await Product.findById(prod._id);
  assert.equal(updated.stock, 1);

  // Also test concurrent confirm clicks on the same order
  const o3 = await request(app).post('/api/orders').send({
    customerName: 'Double Clicker',
    items: [{ productId: prod._id.toString(), quantity: 1 }],
  });
  const [c1, c2] = await Promise.all([
    request(app).post(`/api/orders/${o3.body._id}/confirm`),
    request(app).post(`/api/orders/${o3.body._id}/confirm`),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);

  const finalProd = await Product.findById(prod._id);
  assert.equal(finalProd.stock, 0);
});
