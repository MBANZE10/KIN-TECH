const crypto = require('node:crypto');
const db = require('../config/db');
const { writeAudit } = require('./audit');

class WorkflowError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'WorkflowError';
    this.status = status;
  }
}

const roundMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const roundQuantity = (value) => Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
const docNumber = (prefix) => `${prefix}-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

function positiveNumber(value, label, decimals = 3) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1000000000) {
    throw new WorkflowError(`${label} doit être un nombre positif valide.`);
  }
  const normalized = decimals === 2 ? roundMoney(parsed) : roundQuantity(parsed);
  if (normalized <= 0) throw new WorkflowError(`${label} doit être supérieur à zéro.`);
  return normalized;
}

function optionalDate(value, label) {
  if (!value) return null;
  const date = String(value);
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new WorkflowError(`${label} n’est pas une date valide.`);
  }
  return date;
}

function listRows(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return [];
}

function totals(lines) {
  let subtotal = 0;
  let taxTotal = 0;
  for (const line of lines) {
    const base = roundMoney(line.quantity * line.unitPrice);
    subtotal += base;
    taxTotal += roundMoney(base * line.taxRate / 100);
  }
  subtotal = roundMoney(subtotal);
  taxTotal = roundMoney(taxTotal);
  return { subtotal, taxTotal, total: roundMoney(subtotal + taxTotal) };
}

async function transaction(work) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function findProduct(connection, id) {
  const [[product]] = await connection.execute(
    'SELECT id, name, sku, purchase_price, sale_price, tax_rate, stock_qty, is_active FROM products WHERE id=? FOR UPDATE',
    [id]
  );
  if (!product || !product.is_active) throw new WorkflowError('Produit introuvable ou désactivé.', 404);
  return product;
}

async function createPurchaseOrder({ supplierId, items, expectedDate, notes, userId, ip }) {
  return transaction(async (connection) => {
    const [[supplier]] = await connection.execute('SELECT id FROM suppliers WHERE id=? AND status=?', [supplierId, 'active']);
    if (!supplier) throw new WorkflowError('Fournisseur introuvable ou inactif.');
    const inputRows = listRows(items);
    if (!inputRows.length) throw new WorkflowError('Ajoutez au moins un article à la commande.');
    const lines = [];
    for (const row of inputRows) {
      if (!row || !row.productId) continue;
      const productId = Number(row.productId);
      if (!Number.isSafeInteger(productId) || productId <= 0) throw new WorkflowError('Produit invalide.');
      const product = await findProduct(connection, productId);
      const quantity = positiveNumber(row.quantity, `Quantité de ${product.name}`);
      const unitPrice = row.unitCost === '' || row.unitCost == null
        ? roundMoney(product.purchase_price)
        : positiveNumber(row.unitCost, `Coût de ${product.name}`, 2);
      lines.push({ product, quantity, unitPrice, taxRate: Number(product.tax_rate) });
    }
    if (!lines.length) throw new WorkflowError('Ajoutez au moins un article valide.');
    const amounts = totals(lines);
    const number = docNumber('BC');
    const [order] = await connection.execute(
      `INSERT INTO purchase_orders (number, supplier_id, created_by, status, order_date, expected_date, subtotal, tax_total, total, notes)
       VALUES (?, ?, ?, 'ordered', CURRENT_DATE(), ?, ?, ?, ?, ?)`,
      [number, supplier.id, userId, optionalDate(expectedDate, 'Date de réception'), amounts.subtotal, amounts.taxTotal, amounts.total, notes || null]
    );
    for (const line of lines) {
      const lineTotal = roundMoney(line.quantity * line.unitPrice * (1 + line.taxRate / 100));
      await connection.execute(
        'INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity, unit_cost, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?)',
        [order.insertId, line.product.id, line.quantity, line.unitPrice, line.taxRate, lineTotal]
      );
    }
    await writeAudit({ connection, userId, action: 'purchase_order.created', entityType: 'purchase_order', entityId: order.insertId, details: { number, total: amounts.total }, ip });
    return { id: order.insertId, number };
  });
}

async function receivePurchaseOrder({ orderId, items, userId, ip }) {
  return transaction(async (connection) => {
    const [[order]] = await connection.execute('SELECT id, number, status FROM purchase_orders WHERE id=? FOR UPDATE', [orderId]);
    if (!order) throw new WorkflowError('Commande fournisseur introuvable.', 404);
    if (order.status === 'cancelled' || order.status === 'received') throw new WorkflowError('Cette commande ne peut plus être réceptionnée.');
    const inputRows = listRows(items).filter((row) => row && row.purchaseOrderItemId && row.quantity !== '');
    if (!inputRows.length) throw new WorkflowError('Indiquez les quantités reçues.');
    let receivedLines = 0;
    for (const row of inputRows) {
      const itemId = Number(row.purchaseOrderItemId);
      const quantity = positiveNumber(row.quantity, 'Quantité réceptionnée');
      const [[item]] = await connection.execute(
        'SELECT id, product_id, quantity, received_qty FROM purchase_order_items WHERE id=? AND purchase_order_id=? FOR UPDATE',
        [itemId, order.id]
      );
      if (!item) throw new WorkflowError('Ligne de commande fournisseur invalide.');
      const remaining = roundQuantity(item.quantity - item.received_qty);
      if (quantity > remaining + 0.0001) throw new WorkflowError('La quantité reçue dépasse le reliquat de commande.');
      const product = await findProduct(connection, item.product_id);
      const before = Number(product.stock_qty);
      const after = roundQuantity(before + quantity);
      await connection.execute('UPDATE products SET stock_qty=? WHERE id=?', [after, product.id]);
      await connection.execute('UPDATE purchase_order_items SET received_qty=received_qty+? WHERE id=?', [quantity, item.id]);
      await connection.execute(
        `INSERT INTO stock_movements (product_id, movement_type, reference_type, reference_id, quantity, stock_before, stock_after, reason, user_id)
         VALUES (?, 'receipt', 'purchase_order', ?, ?, ?, ?, ?, ?)`,
        [product.id, order.id, quantity, before, after, `Réception ${order.number}`, userId]
      );
      receivedLines += 1;
    }
    const [[remaining]] = await connection.execute(
      'SELECT COUNT(*) AS open_lines FROM purchase_order_items WHERE purchase_order_id=? AND received_qty < quantity',
      [order.id]
    );
    const [[received]] = await connection.execute(
      'SELECT COUNT(*) AS received_lines FROM purchase_order_items WHERE purchase_order_id=? AND received_qty > 0',
      [order.id]
    );
    const status = Number(remaining.open_lines) === 0 ? 'received' : Number(received.received_lines) ? 'partially_received' : 'ordered';
    await connection.execute('UPDATE purchase_orders SET status=? WHERE id=?', [status, order.id]);
    await writeAudit({ connection, userId, action: 'purchase_order.received', entityType: 'purchase_order', entityId: order.id, details: { number: order.number, lines: receivedLines, status }, ip });
    return { id: order.id, number: order.number, status };
  });
}

async function createQuote({ clientId, items, validUntil, notes, userId, ip }) {
  return transaction(async (connection) => {
    const [[client]] = await connection.execute('SELECT id FROM clients WHERE id=? AND status=?', [clientId, 'active']);
    if (!client) throw new WorkflowError('Client introuvable ou inactif.');
    const lines = [];
    for (const row of listRows(items)) {
      if (!row || !row.productId) continue;
      const id = Number(row.productId);
      if (!Number.isSafeInteger(id) || id <= 0) throw new WorkflowError('Produit invalide.');
      const product = await findProduct(connection, id);
      lines.push({
        product,
        quantity: positiveNumber(row.quantity, `Quantité de ${product.name}`),
        unitPrice: roundMoney(product.sale_price),
        taxRate: Number(product.tax_rate)
      });
    }
    if (!lines.length) throw new WorkflowError('Ajoutez au moins un article au devis.');
    const amounts = totals(lines);
    const number = docNumber('DV');
    const [quote] = await connection.execute(
      `INSERT INTO quotes (number, client_id, created_by, status, valid_until, subtotal, tax_total, total, notes)
       VALUES (?, ?, ?, 'sent', ?, ?, ?, ?, ?)`,
      [number, client.id, userId, optionalDate(validUntil, 'Date de validité'), amounts.subtotal, amounts.taxTotal, amounts.total, notes || null]
    );
    for (const line of lines) {
      const lineTotal = roundMoney(line.quantity * line.unitPrice * (1 + line.taxRate / 100));
      await connection.execute(
        'INSERT INTO quote_items (quote_id, product_id, quantity, unit_price, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?)',
        [quote.insertId, line.product.id, line.quantity, line.unitPrice, line.taxRate, lineTotal]
      );
    }
    await writeAudit({ connection, userId, action: 'quote.created', entityType: 'quote', entityId: quote.insertId, details: { number, total: amounts.total }, ip });
    return { id: quote.insertId, number };
  });
}

async function acceptQuote({ quoteId, userId, ip }) {
  return transaction(async (connection) => {
    const [[quote]] = await connection.execute('SELECT id, number, status FROM quotes WHERE id=? FOR UPDATE', [quoteId]);
    if (!quote) throw new WorkflowError('Devis introuvable.', 404);
    if (quote.status !== 'sent') throw new WorkflowError('Seul un devis envoyé peut être accepté.');
    await connection.execute('UPDATE quotes SET status=? WHERE id=?', ['accepted', quote.id]);
    await writeAudit({ connection, userId, action: 'quote.accepted', entityType: 'quote', entityId: quote.id, details: { number: quote.number }, ip });
    return { id: quote.id, number: quote.number };
  });
}

async function convertQuote({ quoteId, userId, ip }) {
  return transaction(async (connection) => {
    const [[quote]] = await connection.execute('SELECT * FROM quotes WHERE id=? FOR UPDATE', [quoteId]);
    if (!quote) throw new WorkflowError('Devis introuvable.', 404);
    if (quote.status === 'converted') {
      const [[existing]] = await connection.execute('SELECT id, number FROM sales_orders WHERE quote_id=?', [quote.id]);
      if (existing) return existing;
    }
    if (!['sent', 'accepted'].includes(quote.status)) throw new WorkflowError('Ce devis ne peut pas être converti.');
    const [[existing]] = await connection.execute('SELECT id FROM sales_orders WHERE quote_id=?', [quote.id]);
    if (existing) throw new WorkflowError('Ce devis possède déjà une commande.');
    const [order] = await connection.execute(
      `INSERT INTO sales_orders (number, quote_id, client_id, created_by, status, order_date, subtotal, tax_total, total, notes)
       VALUES (?, ?, ?, ?, 'confirmed', CURRENT_DATE(), ?, ?, ?, ?)`,
      [docNumber('CMD'), quote.id, quote.client_id, userId, quote.subtotal, quote.tax_total, quote.total, quote.notes]
    );
    const [items] = await connection.execute('SELECT product_id, quantity, unit_price, tax_rate, line_total FROM quote_items WHERE quote_id=?', [quote.id]);
    for (const item of items) {
      await connection.execute(
        'INSERT INTO sales_order_items (sales_order_id, product_id, quantity, unit_price, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?)',
        [order.insertId, item.product_id, item.quantity, item.unit_price, item.tax_rate, item.line_total]
      );
    }
    await connection.execute('UPDATE quotes SET status=? WHERE id=?', ['converted', quote.id]);
    const [[created]] = await connection.execute('SELECT id, number FROM sales_orders WHERE id=?', [order.insertId]);
    await writeAudit({ connection, userId, action: 'quote.converted', entityType: 'sales_order', entityId: created.id, details: { quote: quote.number, number: created.number }, ip });
    return created;
  });
}

async function deliverOrder({ orderId, items, userId, ip }) {
  return transaction(async (connection) => {
    const [[order]] = await connection.execute('SELECT id, number, status FROM sales_orders WHERE id=? FOR UPDATE', [orderId]);
    if (!order) throw new WorkflowError('Commande client introuvable.', 404);
    if (['cancelled', 'delivered'].includes(order.status)) throw new WorkflowError('Cette commande ne peut plus être livrée.');
    const inputRows = listRows(items).filter((row) => row && row.salesOrderItemId && row.quantity !== '');
    if (!inputRows.length) throw new WorkflowError('Indiquez les quantités à livrer.');
    const deliveryNumber = docNumber('BL');
    const [delivery] = await connection.execute('INSERT INTO deliveries (number, sales_order_id, created_by) VALUES (?, ?, ?)', [deliveryNumber, order.id, userId]);
    let deliveredLines = 0;
    for (const row of inputRows) {
      const itemId = Number(row.salesOrderItemId);
      const quantity = positiveNumber(row.quantity, 'Quantité livrée');
      const [[item]] = await connection.execute(
        'SELECT id, product_id, quantity, delivered_qty FROM sales_order_items WHERE id=? AND sales_order_id=? FOR UPDATE',
        [itemId, order.id]
      );
      if (!item) throw new WorkflowError('Ligne de commande client invalide.');
      const remaining = roundQuantity(item.quantity - item.delivered_qty);
      if (quantity > remaining + 0.0001) throw new WorkflowError('La quantité dépasse le reliquat à livrer.');
      const product = await findProduct(connection, item.product_id);
      const before = Number(product.stock_qty);
      if (quantity > before + 0.0001) throw new WorkflowError(`Stock insuffisant pour ${product.name} (disponible : ${before}).`);
      const after = roundQuantity(before - quantity);
      await connection.execute('UPDATE products SET stock_qty=? WHERE id=?', [after, product.id]);
      await connection.execute('UPDATE sales_order_items SET delivered_qty=delivered_qty+? WHERE id=?', [quantity, item.id]);
      await connection.execute(
        'INSERT INTO delivery_items (delivery_id, sales_order_item_id, product_id, quantity) VALUES (?, ?, ?, ?)',
        [delivery.insertId, item.id, product.id, quantity]
      );
      await connection.execute(
        `INSERT INTO stock_movements (product_id, movement_type, reference_type, reference_id, quantity, stock_before, stock_after, reason, user_id)
         VALUES (?, 'delivery', 'delivery', ?, ?, ?, ?, ?, ?)`,
        [product.id, delivery.insertId, -quantity, before, after, `Livraison ${order.number}`, userId]
      );
      deliveredLines += 1;
    }
    const [[remaining]] = await connection.execute(
      'SELECT COUNT(*) AS open_lines FROM sales_order_items WHERE sales_order_id=? AND delivered_qty < quantity',
      [order.id]
    );
    const [[delivered]] = await connection.execute(
      'SELECT COUNT(*) AS delivered_lines FROM sales_order_items WHERE sales_order_id=? AND delivered_qty > 0',
      [order.id]
    );
    const status = Number(remaining.open_lines) === 0 ? 'delivered' : Number(delivered.delivered_lines) ? 'partially_delivered' : 'confirmed';
    await connection.execute('UPDATE sales_orders SET status=? WHERE id=?', [status, order.id]);
    await writeAudit({ connection, userId, action: 'sales_order.delivered', entityType: 'delivery', entityId: delivery.insertId, details: { number: deliveryNumber, order: order.number, lines: deliveredLines, status }, ip });
    return { id: delivery.insertId, number: deliveryNumber, status };
  });
}

async function invoiceDeliveredOrder({ orderId, userId, ip }) {
  return transaction(async (connection) => {
    const [[order]] = await connection.execute('SELECT * FROM sales_orders WHERE id=? FOR UPDATE', [orderId]);
    if (!order) throw new WorkflowError('Commande client introuvable.', 404);
    if (order.status === 'cancelled') throw new WorkflowError('Une commande annulée ne peut pas être facturée.');
    const [items] = await connection.execute(
      `SELECT soi.*, p.name AS product_name,
        COALESCE((SELECT SUM(ii.quantity) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id
          WHERE ii.sales_order_item_id=soi.id AND i.status <> 'cancelled'), 0) AS invoiced_qty
       FROM sales_order_items soi JOIN products p ON p.id=soi.product_id
       WHERE soi.sales_order_id=? FOR UPDATE`,
      [order.id]
    );
    const lines = items.map((item) => ({
      item,
      quantity: roundQuantity(Number(item.delivered_qty) - Number(item.invoiced_qty))
    })).filter((line) => line.quantity > 0.0001);
    if (!lines.length) throw new WorkflowError('Aucune quantité livrée disponible à facturer.');
    const amounts = totals(lines.map(({ item, quantity }) => ({
      quantity,
      unitPrice: Number(item.unit_price),
      taxRate: Number(item.tax_rate)
    })));
    const number = docNumber('FAC');
    const [invoice] = await connection.execute(
      `INSERT INTO invoices (number, sales_order_id, client_id, created_by, status, invoice_date, due_date, subtotal, tax_total, total, notes)
       VALUES (?, ?, ?, ?, 'issued', CURRENT_DATE(), DATE_ADD(CURRENT_DATE(), INTERVAL 30 DAY), ?, ?, ?, ?)`,
      [number, order.id, order.client_id, userId, amounts.subtotal, amounts.taxTotal, amounts.total, `Facture de la commande ${order.number}`]
    );
    for (const { item, quantity } of lines) {
      const lineBase = roundMoney(quantity * Number(item.unit_price));
      await connection.execute(
        `INSERT INTO invoice_items (invoice_id, product_id, sales_order_item_id, description, quantity, unit_price, tax_rate, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [invoice.insertId, item.product_id, item.id, item.product_name, quantity, item.unit_price, item.tax_rate, roundMoney(lineBase * (1 + Number(item.tax_rate) / 100))]
      );
    }
    await writeAudit({ connection, userId, action: 'invoice.created', entityType: 'invoice', entityId: invoice.insertId, details: { number, order: order.number, total: amounts.total }, ip });
    return { id: invoice.insertId, number, total: amounts.total };
  });
}

async function recordPayment({ invoiceId, amount, method, note, userId, ip }) {
  return transaction(async (connection) => {
    const [[invoice]] = await connection.execute('SELECT id, number, total, amount_paid, status FROM invoices WHERE id=? FOR UPDATE', [invoiceId]);
    if (!invoice) throw new WorkflowError('Facture introuvable.', 404);
    if (invoice.status === 'cancelled' || invoice.status === 'paid') throw new WorkflowError('Cette facture ne peut plus recevoir de paiement.');
    const paymentAmount = positiveNumber(amount, 'Montant du paiement', 2);
    const balance = roundMoney(invoice.total - invoice.amount_paid);
    if (paymentAmount > balance + 0.001) throw new WorkflowError(`Le paiement dépasse le solde de ${balance.toFixed(2)}.`);
    const allowedMethods = ['cash', 'mobile_money', 'bank_transfer', 'card', 'other'];
    if (!allowedMethods.includes(method)) throw new WorkflowError('Mode de paiement invalide.');
    const number = docNumber('PAY');
    const [payment] = await connection.execute(
      'INSERT INTO payments (reference, invoice_id, amount, payment_date, method, note, user_id) VALUES (?, ?, ?, CURRENT_DATE(), ?, ?, ?)',
      [number, invoice.id, paymentAmount, method, note || null, userId]
    );
    const newPaid = roundMoney(Number(invoice.amount_paid) + paymentAmount);
    const status = newPaid + 0.001 >= Number(invoice.total) ? 'paid' : 'partial';
    await connection.execute('UPDATE invoices SET amount_paid=?, status=? WHERE id=?', [newPaid, status, invoice.id]);
    await writeAudit({ connection, userId, action: 'invoice.payment_recorded', entityType: 'payment', entityId: payment.insertId, details: { reference: number, invoice: invoice.number, amount: paymentAmount, status }, ip });
    return { id: payment.insertId, number, status, balance: roundMoney(Number(invoice.total) - newPaid) };
  });
}

async function adjustStock({ productId, direction, quantity, reason, userId, ip }) {
  return transaction(async (connection) => {
    const product = await findProduct(connection, Number(productId));
    const amount = positiveNumber(quantity, 'Quantité');
    if (!['increase', 'decrease'].includes(direction)) throw new WorkflowError('Type de mouvement invalide.');
    if (!reason || !String(reason).trim()) throw new WorkflowError('Le motif du mouvement est obligatoire.');
    const before = Number(product.stock_qty);
    const after = roundQuantity(before + (direction === 'increase' ? amount : -amount));
    if (after < -0.0001) throw new WorkflowError(`Stock insuffisant pour ${product.name}.`);
    await connection.execute('UPDATE products SET stock_qty=? WHERE id=?', [after, product.id]);
    const [movement] = await connection.execute(
      `INSERT INTO stock_movements (product_id, movement_type, quantity, stock_before, stock_after, reason, user_id)
       VALUES (?, 'adjustment', ?, ?, ?, ?, ?)`,
      [product.id, direction === 'increase' ? amount : -amount, before, after, String(reason).trim().slice(0, 255), userId]
    );
    await writeAudit({ connection, userId, action: 'stock.adjusted', entityType: 'stock_movement', entityId: movement.insertId, details: { sku: product.sku, direction, quantity: amount, before, after }, ip });
    return { id: movement.insertId, before, after };
  });
}

module.exports = {
  WorkflowError,
  roundMoney,
  totals,
  createPurchaseOrder,
  receivePurchaseOrder,
  createQuote,
  acceptQuote,
  convertQuote,
  deliverOrder,
  invoiceDeliveredOrder,
  recordPayment,
  adjustStock
};
