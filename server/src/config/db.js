const mongoose = require('mongoose');

mongoose.set('strictQuery', true);

let cached = global._mongooseCache;
if (!cached) {
  cached = global._mongooseCache = { conn: null, promise: null, uri: null };
}

/**
 * Connect to MongoDB using a module-level cached connection for serverless reuse.
 * @param {string} [uriOverride]
 * @returns {Promise<import('mongoose').Connection>}
 */
async function connectDB(uriOverride) {
  const uri = uriOverride || process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not set');
  }

  const state = mongoose.connection.readyState;
  if (cached.conn && cached.uri === uri && state === 1) {
    return cached.conn;
  }

  // If the connection dropped or disconnected, discard the stale cached promise.
  if (state === 0 || state === 3) {
    cached.conn = null;
    cached.promise = null;
  }

  if (!cached.promise || cached.uri !== uri) {
    cached.uri = uri;
    cached.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
        serverSelectionTimeoutMS: 5000,
      })
      .then((mongooseInstance) => mongooseInstance.connection)
      .catch((err) => {
        cached.promise = null;
        cached.conn = null;
        throw err;
      });
  }

  cached.conn = await cached.promise;
  return cached.conn;
}

function resetCachedConnection() {
  cached.conn = null;
  cached.promise = null;
  cached.uri = null;
}

module.exports = { connectDB, resetCachedConnection };
