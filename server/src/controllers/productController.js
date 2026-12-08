const Product = require('../models/Product');
const { HttpError } = require('../utils/errors');
const { parseStrictNumber, isValidPrice, toPaise, fromPaise } = require('../utils/money');

async function listProducts(req, res, next) {
  try {
    const products = await Product.find().sort({ createdAt: -1 }).lean();
    res.json(products);
  } catch (err) {
    next(err);
  }
}

async function createProduct(req, res, next) {
  try {
    const body = req.body || {};
    const details = {};

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      details.name = 'Product name is required';
    }

    const sku = typeof body.sku === 'string' ? body.sku.trim().toUpperCase() : '';
    if (!sku) {
      details.sku = 'SKU is required';
    }

    const parsedPrice = parseStrictNumber(body.unitPrice);
    if (parsedPrice === null || !isValidPrice(parsedPrice)) {
      details.unitPrice = 'Unit price must be a number greater than 0 with up to 2 decimal places';
    }

    const parsedStock = parseStrictNumber(body.stock);
    if (parsedStock === null || !Number.isInteger(parsedStock) || parsedStock < 0) {
      details.stock = 'Available stock must be an integer of 0 or more';
    }

    if (Object.keys(details).length > 0) {
      throw new HttpError(400, 'Invalid product data', details);
    }

    const existing = await Product.findOne({ sku }).lean();
    if (existing) {
      throw new HttpError(409, `A product with SKU "${sku}" already exists`, {
        sku: 'SKU must be unique',
      });
    }

    try {
      const product = await Product.create({
        name,
        sku,
        unitPrice: fromPaise(toPaise(parsedPrice)),
        stock: parsedStock,
      });
      res.status(201).json(product);
    } catch (err) {
      if (err && err.code === 11000) {
        throw new HttpError(409, `A product with SKU "${sku}" already exists`, {
          sku: 'SKU must be unique',
        });
      }
      throw err;
    }
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listProducts,
  createProduct,
};
