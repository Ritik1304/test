const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const productRoutes = require('./routes/productRoutes');
const orderRoutes = require('./routes/orderRoutes');
const { errorHandler, HttpError } = require('./utils/errors');

const app = express();

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
  : null;

app.use(
  cors(
    allowedOrigins && allowedOrigins.length > 0
      ? { origin: allowedOrigins }
      : undefined
  )
);
app.use(express.json());

// Ensure database connection is ready for every API request (warm-cached for serverless).
app.use('/api', async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (err) {
    console.error('Database connection error:', err);
    if (!process.env.MONGODB_URI) {
      return next(
        new HttpError(503, 'Database not configured: MONGODB_URI environment variable is missing')
      );
    }
    if (err && err.name === 'MongooseServerSelectionError') {
      return next(
        new HttpError(
          503,
          'Could not connect to MongoDB Atlas (check Network Access 0.0.0.0/0 and MONGODB_URI)'
        )
      );
    }
    const safeMsg = String(err && err.message ? err.message : 'Connection failed').replace(
      /mongodb(\+srv)?:\/\/[^\s]+/gi,
      'mongodb://$REDACTED'
    );
    return next(new HttpError(503, `Database connection error: ${safeMsg}`));
  }
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
  });
});

app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);

app.use('/api', (req, res, next) => {
  next(new HttpError(404, 'API endpoint not found'));
});

app.use(errorHandler);

module.exports = app;
