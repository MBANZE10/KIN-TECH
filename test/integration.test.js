require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../config/db');
const workflows = require('../services/workflows');

test('purchase receipt → quote → order → delivery → invoice → payment is atomic', { timeout: 30000 }, async () => {
  const [[user]] = await db.execute("SELECT id FROM users WHERE email='admin@kintech.demo'");
  const [[supplier]] = await db.execute("SELECT id FROM suppliers WHERE email='achats@novalink.demo'");
  const [[client]] = await db.execute("SELECT id FROM clients WHERE email='contact@kivunumerique.demo'");
  const [[category]] = await db.execute("SELECT id FROM categories WHERE name='Ordinateurs portables'");
  assert.ok(user && supplier && client && category, 'run npm run setup before the integration test');

  const [createdProduct] = await db.execute(
    'INSERT INTO products (sku, name, category_id, purchase_price, sale_price, tax_rate, min_stock) VALUES (?, ?, ?, 100, 150, 16, 0)',
    [`TEST-${Date.now()}-${Math.floor(Math.random() * 10000)}`, 'Produit de test transactionnel', category.id]
  );
  const productId = createdProduct.insertId;
  const cleanupIds = { purchaseId: null, quoteId: null, orderId: null, deliveryId: null, invoiceId: null };
  try {
    const purchase = await workflows.createPurchaseOrder({
      supplierId: supplier.id,
      items: [{ productId, quantity: 3, unitCost: 100 }],
      userId: user.id
    });
    cleanupIds.purchaseId = purchase.id;
    const [[purchaseItem]] = await db.execute('SELECT id FROM purchase_order_items WHERE purchase_order_id=?', [purchase.id]);
    await workflows.receivePurchaseOrder({
      orderId: purchase.id,
      items: [{ purchaseOrderItemId: purchaseItem.id, quantity: 3 }],
      userId: user.id
    });
    const [[receivedProduct]] = await db.execute('SELECT stock_qty FROM products WHERE id=?', [productId]);
    assert.equal(Number(receivedProduct.stock_qty), 3);

    const quote = await workflows.createQuote({
      clientId: client.id,
      items: [{ productId, quantity: 2 }],
      userId: user.id
    });
    cleanupIds.quoteId = quote.id;
    await workflows.acceptQuote({ quoteId: quote.id, userId: user.id });
    const order = await workflows.convertQuote({ quoteId: quote.id, userId: user.id });
    cleanupIds.orderId = order.id;
    const [[orderItem]] = await db.execute('SELECT id FROM sales_order_items WHERE sales_order_id=?', [order.id]);

    const delivery = await workflows.deliverOrder({
      orderId: order.id,
      items: [{ salesOrderItemId: orderItem.id, quantity: 2 }],
      userId: user.id
    });
    cleanupIds.deliveryId = delivery.id;
    await assert.rejects(
      workflows.deliverOrder({ orderId: order.id, items: [{ salesOrderItemId: orderItem.id, quantity: 1 }], userId: user.id }),
      /cannot|livr|commande/i
    );
    const [[afterDelivery]] = await db.execute('SELECT stock_qty FROM products WHERE id=?', [productId]);
    assert.equal(Number(afterDelivery.stock_qty), 1, 'failed repeated delivery must not change stock');

    const invoice = await workflows.invoiceDeliveredOrder({ orderId: order.id, userId: user.id });
    cleanupIds.invoiceId = invoice.id;
    const firstPayment = await workflows.recordPayment({
      invoiceId: invoice.id,
      amount: invoice.total / 2,
      method: 'mobile_money',
      userId: user.id
    });
    assert.equal(firstPayment.status, 'partial');
    await assert.rejects(
      workflows.recordPayment({ invoiceId: invoice.id, amount: invoice.total, method: 'cash', userId: user.id }),
      /dépasse le solde/i
    );
    const [[invoiceState]] = await db.execute('SELECT status, amount_paid, total FROM invoices WHERE id=?', [invoice.id]);
    assert.equal(invoiceState.status, 'partial');
    assert.equal(Number(invoiceState.amount_paid), firstPayment.balance);

    const [remainingReceivable] = await db.execute('SELECT total-amount_paid AS balance FROM invoices WHERE id=?', [invoice.id]);
    assert.ok(Number(remainingReceivable[0].balance) > 0);
  } finally {
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      if (cleanupIds.invoiceId) {
        await connection.execute('DELETE FROM payments WHERE invoice_id=?', [cleanupIds.invoiceId]);
        await connection.execute('DELETE FROM invoice_items WHERE invoice_id=?', [cleanupIds.invoiceId]);
        await connection.execute('DELETE FROM invoices WHERE id=?', [cleanupIds.invoiceId]);
      }
      if (cleanupIds.deliveryId) {
        await connection.execute('DELETE FROM delivery_items WHERE delivery_id=?', [cleanupIds.deliveryId]);
        await connection.execute('DELETE FROM deliveries WHERE id=?', [cleanupIds.deliveryId]);
      }
      if (cleanupIds.orderId) {
        await connection.execute('DELETE FROM sales_order_items WHERE sales_order_id=?', [cleanupIds.orderId]);
        await connection.execute('DELETE FROM sales_orders WHERE id=?', [cleanupIds.orderId]);
      }
      if (cleanupIds.quoteId) {
        await connection.execute('DELETE FROM quote_items WHERE quote_id=?', [cleanupIds.quoteId]);
        await connection.execute('DELETE FROM quotes WHERE id=?', [cleanupIds.quoteId]);
      }
      if (cleanupIds.purchaseId) {
        await connection.execute('DELETE FROM purchase_order_items WHERE purchase_order_id=?', [cleanupIds.purchaseId]);
        await connection.execute('DELETE FROM purchase_orders WHERE id=?', [cleanupIds.purchaseId]);
      }
      await connection.execute('DELETE FROM stock_movements WHERE product_id=?', [productId]);
      await connection.execute('DELETE FROM products WHERE id=?', [productId]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
      await db.end();
    }
  }
});
