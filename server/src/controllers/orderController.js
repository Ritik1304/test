const mongoose = require('mongoose');
const Order = require('../models/Order');
const Product = require('../models/Product');
const { HttpError } = require('../utils/errors');
const { parseStrictNumber, toPaise, fromPaise } = require('../utils/money');

function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

function isTransactionUnsupportedError(err) {
  if (!err) return false;
  const msg = typeof err.message === 'string' ? err.message : '';
  return (
    err.code === 20 ||
    err.codeName === 'IllegalOperation' ||
    msg.includes('Transaction numbers are only allowed on a replica set')
  );
}

async function listOrders(req, res, next) {
  try {
    const orders = await Order.find().sort({ createdAt: -1 }).lean();
    res.json(orders);
  } catch (err) {
    next(err);
  }
}

async function getOrder(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new HttpError(400, 'Invalid order ID', { id: 'Invalid order ID format' });
    }
    const order = await Order.findById(id).lean();
    if (!order) {
      throw new HttpError(404, 'Order not found');
    }
    res.json(order);
  } catch (err) {
    next(err);
  }
}

async function createOrder(req, res, next) {
  try {
    const body = req.body || {};
    const details = {};

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    if (!customerName) {
      details.customerName = 'Customer name is required';
    }

    const rawItems = body.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      details.items = 'Order must contain at least one item';
    } else {
      rawItems.forEach((item, idx) => {
        const rawProductId = item && (item.productId ?? item.product);
        if (!rawProductId || !mongoose.Types.ObjectId.isValid(String(rawProductId))) {
          details[`items[${idx}].productId`] = 'Valid product ID is required';
        }
        const qty = parseStrictNumber(item ? item.quantity : undefined);
        if (qty === null || !Number.isInteger(qty) || qty < 1) {
          details[`items[${idx}].quantity`] = 'Quantity must be an integer of at least 1';
        }
      });
    }

    if (Object.keys(details).length > 0) {
      throw new HttpError(400, 'Invalid order data', details);
    }

    // Merge duplicate product lines so stock checks and totals are accurate.
    const mergedQtyByProduct = new Map();
    for (const item of rawItems) {
      const productId = String(item.productId ?? item.product);
      const qty = parseStrictNumber(item.quantity);
      mergedQtyByProduct.set(productId, (mergedQtyByProduct.get(productId) || 0) + qty);
    }

    const productIds = Array.from(mergedQtyByProduct.keys());
    const products = await Product.find({ _id: { $in: productIds } }).lean();
    const productMap = new Map(products.map((p) => [String(p._id), p]));

    const missingIds = productIds.filter((pid) => !productMap.has(pid));
    if (missingIds.length > 0) {
      throw new HttpError(404, `Product not found: ${missingIds.join(', ')}`, {
        items: 'One or more referenced products do not exist',
      });
    }

    let grandTotalPaise = 0;
    const orderItems = productIds.map((pid) => {
      const prod = productMap.get(pid);
      const quantity = mergedQtyByProduct.get(pid);
      const unitPricePaise = toPaise(prod.unitPrice);
      const lineTotalPaise = unitPricePaise * quantity;
      grandTotalPaise += lineTotalPaise;

      return {
        product: prod._id,
        sku: prod.sku,
        name: prod.name,
        unitPrice: fromPaise(unitPricePaise),
        quantity,
        lineTotal: fromPaise(lineTotalPaise),
      };
    });

    const order = await Order.create({
      customerName,
      items: orderItems,
      grandTotal: fromPaise(grandTotalPaise),
      status: 'Draft',
    });

    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
}

async function confirmOrderWithSession(id, session) {
  const claimed = await Order.findOneAndUpdate(
    { _id: id, status: 'Draft' },
    { $set: { status: 'Confirmed', confirmedAt: new Date() } },
    { new: true, session }
  );

  if (!claimed) {
    const existing = await Order.findById(id).session(session);
    if (!existing) {
      throw new HttpError(404, 'Order not found');
    }
    if (existing.status === 'Confirmed') {
      return existing;
    }
    throw new HttpError(409, 'Cannot confirm a cancelled order', {
      status: 'Order is already Cancelled',
    });
  }

  for (const item of claimed.items) {
    const updateRes = await Product.updateOne(
      { _id: item.product, stock: { $gte: item.quantity } },
      { $inc: { stock: -item.quantity } },
      { session }
    );

    if (updateRes.matchedCount === 0) {
      const prod = await Product.findById(item.product).session(session);
      const available = prod ? prod.stock : 0;
      const productName = prod ? prod.name : item.name;
      throw new HttpError(
        409,
        `Insufficient stock for ${productName} (${item.sku}): available ${available}, requested ${item.quantity}`,
        { stock: `Available ${available}, requested ${item.quantity}` }
      );
    }
  }

  return claimed;
}

async function confirmOrderFallback(id) {
  const claimed = await Order.findOneAndUpdate(
    { _id: id, status: 'Draft' },
    { $set: { status: 'Confirmed', confirmedAt: new Date() } },
    { new: true }
  );

  if (!claimed) {
    const existing = await Order.findById(id);
    if (!existing) {
      throw new HttpError(404, 'Order not found');
    }
    if (existing.status === 'Confirmed') {
      return existing;
    }
    throw new HttpError(409, 'Cannot confirm a cancelled order', {
      status: 'Order is already Cancelled',
    });
  }

  const deducted = [];
  try {
    for (const item of claimed.items) {
      const updateRes = await Product.updateOne(
        { _id: item.product, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } }
      );

      if (updateRes.matchedCount === 0) {
        const prod = await Product.findById(item.product);
        const available = prod ? prod.stock : 0;
        const productName = prod ? prod.name : item.name;
        throw new HttpError(
          409,
          `Insufficient stock for ${productName} (${item.sku}): available ${available}, requested ${item.quantity}`,
          { stock: `Available ${available}, requested ${item.quantity}` }
        );
      }

      deducted.push({ product: item.product, quantity: item.quantity });
    }
    return claimed;
  } catch (err) {
    for (const entry of deducted) {
      await Product.updateOne(
        { _id: entry.product },
        { $inc: { stock: entry.quantity } }
      );
    }
    await Order.updateOne(
      { _id: id, status: 'Confirmed' },
      { $set: { status: 'Draft', confirmedAt: null } }
    );
    throw err;
  }
}

async function confirmOrder(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new HttpError(400, 'Invalid order ID', { id: 'Invalid order ID format' });
    }

    let result;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        result = await confirmOrderWithSession(id, session);
      });
    } catch (err) {
      if (isTransactionUnsupportedError(err)) {
        result = await confirmOrderFallback(id);
      } else {
        throw err;
      }
    } finally {
      await session.endSession();
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
}

async function cancelOrderWithSession(id, session) {
  const claimedConfirmed = await Order.findOneAndUpdate(
    { _id: id, status: 'Confirmed' },
    { $set: { status: 'Cancelled', cancelledAt: new Date() } },
    { new: true, session }
  );

  if (claimedConfirmed) {
    for (const item of claimedConfirmed.items) {
      await Product.updateOne(
        { _id: item.product },
        { $inc: { stock: item.quantity } },
        { session }
      );
    }
    return claimedConfirmed;
  }

  const claimedDraft = await Order.findOneAndUpdate(
    { _id: id, status: 'Draft' },
    { $set: { status: 'Cancelled', cancelledAt: new Date() } },
    { new: true, session }
  );

  if (claimedDraft) {
    return claimedDraft;
  }

  const existing = await Order.findById(id).session(session);
  if (!existing) {
    throw new HttpError(404, 'Order not found');
  }
  return existing;
}

async function cancelOrderFallback(id) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const claimedConfirmed = await Order.findOneAndUpdate(
      { _id: id, status: 'Confirmed' },
      { $set: { status: 'Cancelled', cancelledAt: new Date() } },
      { new: true }
    );

    if (claimedConfirmed) {
      for (const item of claimedConfirmed.items) {
        await Product.updateOne(
          { _id: item.product },
          { $inc: { stock: item.quantity } }
        );
      }
      return claimedConfirmed;
    }

    const claimedDraft = await Order.findOneAndUpdate(
      { _id: id, status: 'Draft' },
      { $set: { status: 'Cancelled', cancelledAt: new Date() } },
      { new: true }
    );

    if (claimedDraft) {
      return claimedDraft;
    }

    const existing = await Order.findById(id);
    if (!existing) {
      throw new HttpError(404, 'Order not found');
    }
    if (existing.status === 'Cancelled') {
      return existing;
    }
  }

  throw new HttpError(409, 'Concurrent order state change, please retry');
}

async function cancelOrder(req, res, next) {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      throw new HttpError(400, 'Invalid order ID', { id: 'Invalid order ID format' });
    }

    let result;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        result = await cancelOrderWithSession(id, session);
      });
    } catch (err) {
      if (isTransactionUnsupportedError(err)) {
        result = await cancelOrderFallback(id);
      } else {
        throw err;
      }
    } finally {
      await session.endSession();
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listOrders,
  getOrder,
  createOrder,
  confirmOrder,
  cancelOrder,
};
