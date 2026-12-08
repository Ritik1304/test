const express = require('express');
const {
  listOrders,
  getOrder,
  createOrder,
  confirmOrder,
  cancelOrder,
} = require('../controllers/orderController');

const router = express.Router();

router.get('/', listOrders);
router.get('/:id', getOrder);
router.post('/', createOrder);
router.post('/:id/confirm', confirmOrder);
router.post('/:id/cancel', cancelOrder);

module.exports = router;
