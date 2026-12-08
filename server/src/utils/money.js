/**
 * Convert a currency amount in rupees to integer paise.
 * @param {number} amount
 * @returns {number}
 */
function toPaise(amount) {
  return Math.round((amount + Number.EPSILON) * 100);
}

/**
 * Convert integer paise back to a 2-decimal rupee number.
 * @param {number} paise
 * @returns {number}
 */
function fromPaise(paise) {
  return Number((paise / 100).toFixed(2));
}

/**
 * Validate a strict finite number input (number or trimmed numeric string).
 * Rejects booleans, null, empty strings, arrays, and objects.
 * @param {unknown} raw
 * @returns {number | null}
 */
function parseStrictNumber(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Check if a number is a valid positive price with at most 2 decimal places.
 * @param {number} value
 * @returns {boolean}
 */
function isValidPrice(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return false;
  }
  const scaled = value * 100;
  return Math.abs(Math.round(scaled) - scaled) < 1e-7;
}

module.exports = {
  toPaise,
  fromPaise,
  parseStrictNumber,
  isValidPrice,
};
