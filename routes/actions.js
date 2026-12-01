const express = require('express');
const db = require('../config/db');
const { requireLogin } = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/security');
const { writeAudit } = require('../services/audit');
const workflows = require('../services/workflows');
const userController = require('../controllers/user-controller');
const pageRoutes = require('./pages');

const router = express.Router();
const definitions = pageRoutes.entityDefinitions;
router.use(requireLogin, verifyCsrf);

function redirectBack(req, fallback) {
  const referer = req.get('referer');
  if (!referer) return fallback;
  try {
    const url = new URL(referer);
    return url.host === req.get('host') && url.pathname.startsWith('/') ? `${url.pathname}${url.search}` : fallback;
  } catch {
    return fallback;
  }
}

function requireWrite(req, res, permission) {
  if (req.user.permissions.has(permission)) return true;
  req.flash('danger', 'Votre rôle ne vous autorise pas à effectuer cette action.');
  res.redirect('/');
  return false;
}

function fail(req, res, error, fallback) {
  if (error.status && error.status >= 500) console.error(error);
  const message = error.code === 'ER_DUP_ENTRY'
    ? 'Un enregistrement utilisant cette valeur existe déjà.'
    : error.code === 'ER_ROW_IS_REFERENCED_2'
      ? 'Suppression impossible : cet enregistrement est utilisé par une opération existante.'
      : error.code
        ? 'La base de données n’a pas pu appliquer cette opération.'
        : error.message || 'Impossible de terminer cette action.';
  req.flash('danger', message);
  res.redirect(redirectBack(req, fallback));
}

async function normalizeFields(definition, body) {
  const values = [];
  const keys = [];
  for (const field of definition.fields) {
    const raw = body[field.key];
    if (field.type === 'checkbox') {
      keys.push(field.key);
      values.push(raw === '1' || raw === 'on' || raw === 'true' ? 1 : 0);
      continue;
    }
    let value = raw == null ? (field.default == null ? '' : String(field.default)) : String(raw).trim();
    if (field.required && !value) throw new Error(`${field.label} est obligatoire.`);
    if (field.type === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      throw new Error(`${field.label} n’est pas valide.`);
    }
    if (field.type === 'select') {
      const validOptions = field.options || [];
      if (field.optionsSource === 'categories') {
        const categoryId = Number(value);
        if (!Number.isSafeInteger(categoryId) || categoryId <= 0) throw new Error('Choisissez une catégorie valide.');
        const [[category]] = await db.execute('SELECT id FROM categories WHERE id=?', [categoryId]);
        if (!category) throw new Error('La catégorie choisie n’existe pas.');
        value = categoryId;
      } else if (value && !validOptions.some(([option]) => String(option) === value)) {
        throw new Error(`Valeur invalide pour ${field.label}.`);
      }
    }
    if (field.type === 'number' && value !== '') {
      const parsed = Number(value);
      const minimum = field.min == null ? 0 : Number(field.min);
      const maximum = field.max == null ? 1000000000 : Number(field.max);
      if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${field.label} doit être entre ${minimum} et ${maximum}.`);
      value = parsed;
    }
    if (field.key === 'image_url' && value && !/^\/images\/[A-Za-z0-9._-]+$/.test(value)) {
      throw new Error('L’image doit être un fichier local sous /images/.');
    }
    const maxLength = field.type === 'textarea' ? 2000 : 255;
    if (typeof value === 'string' && value.length > maxLength) throw new Error(`${field.label} est trop long.`);
    if (field.key === 'email' && value === '') value = null;
    if (value === '') value = null;
    keys.push(field.key);
    values.push(value);
  }
  return { keys, values };
}

router.post('/manage/:resource', async (req, res) => {
  const definition = definitions[req.params.resource];
  if (!definition) return res.status(404).render('error', { title: 'Page introuvable', status: 404, message: 'Cette ressource n’existe pas.' });
  if (!requireWrite(req, res, definition.write)) return;
  try {
    const { keys, values } = await normalizeFields(definition, req.body);
    const placeholders = keys.map(() => '?').join(', ');
    const [result] = await db.execute(`INSERT INTO ${req.params.resource} (${keys.join(', ')}) VALUES (${placeholders})`, values);
    await writeAudit({ userId: req.user.id, action: `${req.params.resource}.created`, entityType: req.params.resource, entityId: result.insertId, ip: req.ip });
    req.flash('success', `${definition.title.slice(0, -1)} ajouté(e).`);
    res.redirect(`/${req.params.resource}`);
  } catch (error) {
    fail(req, res, error, `/${req.params.resource}`);
  }
});

router.post('/manage/:resource/:id/update', async (req, res) => {
  const definition = definitions[req.params.resource];
  if (!definition) return res.status(404).render('error', { title: 'Page introuvable', status: 404, message: 'Cette ressource n’existe pas.' });
  if (!requireWrite(req, res, definition.write)) return;
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    req.flash('danger', 'Identifiant invalide.');
    return res.redirect(`/${req.params.resource}`);
  }
  try {
    const { keys, values } = await normalizeFields(definition, req.body);
    const assignments = keys.map((key) => `${key}=?`).join(', ');
    const [result] = await db.execute(`UPDATE ${req.params.resource} SET ${assignments} WHERE id=?`, [...values, id]);
    if (!result.affectedRows) throw new Error('Enregistrement introuvable.');
    await writeAudit({ userId: req.user.id, action: `${req.params.resource}.updated`, entityType: req.params.resource, entityId: id, ip: req.ip });
    req.flash('success', 'Modifications enregistrées.');
    res.redirect(`/${req.params.resource}`);
  } catch (error) {
    fail(req, res, error, `/${req.params.resource}`);
  }
});

router.post('/manage/:resource/:id/delete', async (req, res) => {
  const definition = definitions[req.params.resource];
  if (!definition) return res.status(404).render('error', { title: 'Page introuvable', status: 404, message: 'Cette ressource n’existe pas.' });
  if (!requireWrite(req, res, definition.write)) return;
  const id = Number(req.params.id);
  try {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Identifiant invalide.');
    const [result] = await db.execute(`DELETE FROM ${req.params.resource} WHERE id=?`, [id]);
    if (!result.affectedRows) throw new Error('Enregistrement introuvable.');
    await writeAudit({ userId: req.user.id, action: `${req.params.resource}.deleted`, entityType: req.params.resource, entityId: id, ip: req.ip });
    req.flash('success', 'Enregistrement supprimé.');
  } catch (error) {
    fail(req, res, error, `/${req.params.resource}`);
    return;
  }
  res.redirect(`/${req.params.resource}`);
});

router.post('/purchases', async (req, res) => {
  if (!requireWrite(req, res, 'purchases.write')) return;
  try {
    const result = await workflows.createPurchaseOrder({
      supplierId: Number(req.body.supplierId),
      items: req.body.items,
      expectedDate: req.body.expectedDate || null,
      notes: String(req.body.notes || '').trim(),
      userId: req.user.id,
      ip: req.ip
    });
    req.flash('success', `Commande ${result.number} créée.`);
    res.redirect('/purchases');
  } catch (error) {
    fail(req, res, error, '/purchases');
  }
});

router.post('/purchases/:id/receive', async (req, res) => {
  if (!requireWrite(req, res, 'purchases.write')) return;
  try {
    const result = await workflows.receivePurchaseOrder({ orderId: Number(req.params.id), items: req.body.items, userId: req.user.id, ip: req.ip });
    req.flash('success', `Réception enregistrée pour ${result.number}.`);
    res.redirect('/purchases');
  } catch (error) {
    fail(req, res, error, '/purchases');
  }
});

router.post('/quotes', async (req, res) => {
  if (!requireWrite(req, res, 'sales.write')) return;
  try {
    const result = await workflows.createQuote({
      clientId: Number(req.body.clientId),
      items: req.body.items,
      validUntil: req.body.validUntil || null,
      notes: String(req.body.notes || '').trim(),
      userId: req.user.id,
      ip: req.ip
    });
    req.flash('success', `Devis ${result.number} créé et envoyé.`);
    res.redirect('/quotes');
  } catch (error) {
    fail(req, res, error, '/quotes');
  }
});

router.post('/quotes/:id/accept', async (req, res) => {
  if (!requireWrite(req, res, 'sales.write')) return;
  try {
    const result = await workflows.acceptQuote({ quoteId: Number(req.params.id), userId: req.user.id, ip: req.ip });
    req.flash('success', `Devis ${result.number} marqué comme accepté.`);
    res.redirect('/quotes');
  } catch (error) {
    fail(req, res, error, '/quotes');
  }
});

router.post('/quotes/:id/convert', async (req, res) => {
  if (!requireWrite(req, res, 'sales.write')) return;
  try {
    const result = await workflows.convertQuote({ quoteId: Number(req.params.id), userId: req.user.id, ip: req.ip });
    req.flash('success', `Commande ${result.number} créée à partir du devis.`);
    res.redirect('/orders');
  } catch (error) {
    fail(req, res, error, '/quotes');
  }
});

router.post('/orders/:id/deliver', async (req, res) => {
  if (!requireWrite(req, res, 'sales.write')) return;
  try {
    const result = await workflows.deliverOrder({ orderId: Number(req.params.id), items: req.body.items, userId: req.user.id, ip: req.ip });
    req.flash('success', `Bon de livraison ${result.number} enregistré.`);
    res.redirect('/orders');
  } catch (error) {
    fail(req, res, error, '/orders');
  }
});

router.post('/orders/:id/invoice', async (req, res) => {
  if (!requireWrite(req, res, 'finance.write')) return;
  try {
    const result = await workflows.invoiceDeliveredOrder({ orderId: Number(req.params.id), userId: req.user.id, ip: req.ip });
    req.flash('success', `Facture ${result.number} créée.`);
    res.redirect('/invoices');
  } catch (error) {
    fail(req, res, error, '/orders');
  }
});

router.post('/invoices/:id/payments', async (req, res) => {
  if (!requireWrite(req, res, 'finance.write')) return;
  try {
    const result = await workflows.recordPayment({
      invoiceId: Number(req.params.id),
      amount: req.body.amount,
      method: req.body.method,
      note: String(req.body.note || '').trim(),
      userId: req.user.id,
      ip: req.ip
    });
    req.flash('success', `Paiement ${result.number} enregistré. Solde restant : ${result.balance.toFixed(2)}.`);
    res.redirect('/invoices');
  } catch (error) {
    fail(req, res, error, '/invoices');
  }
});

router.post('/stock/adjust', async (req, res) => {
  if (!requireWrite(req, res, 'stock.write')) return;
  try {
    await workflows.adjustStock({
      productId: req.body.productId,
      direction: req.body.direction,
      quantity: req.body.quantity,
      reason: req.body.reason,
      userId: req.user.id,
      ip: req.ip
    });
    req.flash('success', 'Mouvement de stock enregistré.');
    res.redirect('/stock');
  } catch (error) {
    fail(req, res, error, '/stock');
  }
});

router.post('/users', userController.create);
router.post('/users/:id/status', userController.setStatus);

module.exports = router;
