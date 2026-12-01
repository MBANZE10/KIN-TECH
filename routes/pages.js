const express = require('express');
const db = require('../config/db');
const { requireLogin, requirePermission } = require('../middleware/auth');

const router = express.Router();

const definitions = {
  clients: {
    title: 'Clients',
    subtitle: 'Gérez votre portefeuille client et les coordonnées de facturation.',
    read: 'clients.read',
    write: 'clients.write',
    select: 'SELECT id, name, contact_name, email, phone, address, city, status FROM clients ORDER BY id DESC',
    columns: [
      ['name', 'Client'], ['contact_name', 'Contact'], ['email', 'E-mail'], ['phone', 'Téléphone'], ['city', 'Ville'], ['status', 'Statut']
    ],
    fields: [
      { key: 'name', label: 'Nom du client', required: true },
      { key: 'contact_name', label: 'Personne de contact' },
      { key: 'email', label: 'E-mail', type: 'email' },
      { key: 'phone', label: 'Téléphone' },
      { key: 'address', label: 'Adresse' },
      { key: 'city', label: 'Ville' },
      { key: 'status', label: 'Statut', type: 'select', default: 'active', required: true, options: [['active', 'Actif'], ['inactive', 'Inactif']] }
    ]
  },
  suppliers: {
    title: 'Fournisseurs',
    subtitle: 'Suivez les partenaires d’approvisionnement et leurs contacts.',
    read: 'suppliers.read',
    write: 'suppliers.write',
    select: 'SELECT id, name, contact_name, email, phone, address, city, status FROM suppliers ORDER BY id DESC',
    columns: [
      ['name', 'Fournisseur'], ['contact_name', 'Contact'], ['email', 'E-mail'], ['phone', 'Téléphone'], ['city', 'Ville'], ['status', 'Statut']
    ],
    fields: [
      { key: 'name', label: 'Nom du fournisseur', required: true },
      { key: 'contact_name', label: 'Personne de contact' },
      { key: 'email', label: 'E-mail', type: 'email' },
      { key: 'phone', label: 'Téléphone' },
      { key: 'address', label: 'Adresse' },
      { key: 'city', label: 'Ville' },
      { key: 'status', label: 'Statut', type: 'select', default: 'active', required: true, options: [['active', 'Actif'], ['inactive', 'Inactif']] }
    ]
  },
  categories: {
    title: 'Catégories',
    subtitle: 'Structurez le catalogue avec des familles de produits.',
    read: 'catalog.read',
    write: 'catalog.write',
    select: 'SELECT id, name, description FROM categories ORDER BY name',
    columns: [['name', 'Catégorie'], ['description', 'Description']],
    fields: [
      { key: 'name', label: 'Nom de la catégorie', required: true },
      { key: 'description', label: 'Description' }
    ]
  },
  products: {
    title: 'Produits',
    subtitle: 'Catalogue, prix de vente, seuils et niveaux de stock.',
    read: 'catalog.read',
    write: 'catalog.write',
    select: `SELECT p.id, p.sku, p.name, p.description, p.category_id, c.name AS category_name, p.unit,
      p.purchase_price, p.sale_price, p.tax_rate, p.stock_qty, p.min_stock, p.image_url, p.is_active
      FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.id DESC`,
    columns: [
      ['sku', 'Référence'], ['name', 'Produit'], ['category_name', 'Catégorie'], ['purchase_price', 'Coût'], ['sale_price', 'Prix vente'], ['stock_qty', 'En stock'], ['min_stock', 'Seuil']
    ],
    fields: [
      { key: 'sku', label: 'Référence SKU', required: true },
      { key: 'name', label: 'Nom du produit', required: true },
      { key: 'category_id', label: 'Catégorie', type: 'select', optionsSource: 'categories', required: true },
      { key: 'description', label: 'Description', type: 'textarea' },
      { key: 'unit', label: 'Unité', default: 'pièce', required: true },
      { key: 'purchase_price', label: 'Coût unitaire', type: 'number', step: '0.01', min: '0', default: '0', required: true },
      { key: 'sale_price', label: 'Prix de vente', type: 'number', step: '0.01', min: '0', default: '0', required: true },
      { key: 'tax_rate', label: 'TVA (%)', type: 'number', step: '0.01', min: '0', max: '100', default: '16', required: true },
      { key: 'min_stock', label: 'Seuil d’alerte', type: 'number', step: '0.001', min: '0', default: '0', required: true },
      { key: 'image_url', label: 'Image locale (ex. /images/produit.jpg)' },
      { key: 'is_active', label: 'Produit actif', type: 'checkbox', default: '1' }
    ]
  }
};

async function loadOptions(fields) {
  const options = {};
  if (fields.some((field) => field.optionsSource === 'categories')) {
    const [categories] = await db.execute('SELECT id, name FROM categories ORDER BY name');
    options.categories = categories.map((item) => [String(item.id), item.name]);
  }
  return options;
}

router.get('/', requireLogin, (req, res) => res.redirect('/dashboard'));

router.get('/dashboard', requirePermission('dashboard.view'), async (req, res, next) => {
  try {
    const [[products]] = await db.execute('SELECT COUNT(*) AS count FROM products WHERE is_active=1');
    const [[lowStock]] = await db.execute('SELECT COUNT(*) AS count FROM products WHERE is_active=1 AND stock_qty <= min_stock');
    const [[clients]] = await db.execute("SELECT COUNT(*) AS count FROM clients WHERE status='active'");
    const [[receivables]] = await db.execute("SELECT COALESCE(SUM(total-amount_paid),0) AS amount FROM invoices WHERE status IN ('issued','partial')");
    const [[monthSales]] = await db.execute("SELECT COALESCE(SUM(total),0) AS amount FROM invoices WHERE status <> 'cancelled' AND invoice_date >= DATE_FORMAT(CURRENT_DATE(), '%Y-%m-01')");
    const [[openOrders]] = await db.execute("SELECT COUNT(*) AS count FROM sales_orders WHERE status IN ('confirmed','partially_delivered')");
    const [[openPurchases]] = await db.execute("SELECT COUNT(*) AS count FROM purchase_orders WHERE status IN ('ordered','partially_received')");
    const [recentInvoices] = await db.execute(
      `SELECT i.id, i.number, i.invoice_date, i.total, i.status, c.name AS client_name
       FROM invoices i JOIN clients c ON c.id=i.client_id WHERE i.status <> 'cancelled'
       ORDER BY i.id DESC LIMIT 6`
    );
    const [lowStockProducts] = await db.execute(
      'SELECT id, sku, name, stock_qty, min_stock, image_url FROM products WHERE is_active=1 AND stock_qty <= min_stock ORDER BY stock_qty ASC LIMIT 6'
    );
    const [monthlySales] = await db.execute(
      `SELECT DATE_FORMAT(invoice_date, '%Y-%m') AS period, SUM(total) AS amount
       FROM invoices WHERE status <> 'cancelled' AND invoice_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 5 MONTH)
       GROUP BY DATE_FORMAT(invoice_date, '%Y-%m') ORDER BY period`
    );
    const chart = [];
    for (let offset = 5; offset >= 0; offset -= 1) {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() - offset);
      const period = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const found = monthlySales.find((item) => item.period === period);
      chart.push({
        label: new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(date).replace('.', ''),
        amount: Number(found ? found.amount : 0)
      });
    }
    res.render('pages/dashboard', {
      title: 'Tableau de bord',
      active: 'dashboard',
      metrics: {
        products: products.count,
        lowStock: lowStock.count,
        clients: clients.count,
        receivables: receivables.amount,
        monthSales: monthSales.amount,
        openOrders: openOrders.count,
        openPurchases: openPurchases.count
      },
      recentInvoices,
      lowStockProducts,
      chart
    });
  } catch (error) {
    next(error);
  }
});

for (const [resource, definition] of Object.entries(definitions)) {
  router.get(`/${resource}`, requirePermission(definition.read), async (req, res, next) => {
    try {
      const [rows] = await db.execute(definition.select);
      const options = await loadOptions(definition.fields);
      res.render('pages/catalog', {
        title: definition.title,
        active: resource,
        resource,
        definition,
        rows,
        options
      });
    } catch (error) {
      next(error);
    }
  });
}

router.get('/purchases', requirePermission('purchases.read'), async (req, res, next) => {
  try {
    const [orders] = await db.execute(
      `SELECT po.*, s.name AS supplier_name, u.name AS creator_name
       FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id JOIN users u ON u.id=po.created_by
       ORDER BY po.id DESC LIMIT 100`
    );
    for (const order of orders) {
      const [items] = await db.execute(
        `SELECT poi.id, poi.product_id, poi.quantity, poi.received_qty, poi.unit_cost, p.name AS product_name, p.sku
         FROM purchase_order_items poi JOIN products p ON p.id=poi.product_id WHERE poi.purchase_order_id=?`,
        [order.id]
      );
      order.items = items;
    }
    const [suppliers] = await db.execute("SELECT id, name FROM suppliers WHERE status='active' ORDER BY name");
    const [products] = await db.execute("SELECT id, sku, name, purchase_price, stock_qty FROM products WHERE is_active=1 ORDER BY name");
    res.render('pages/operations', { title: 'Achats & réceptions', active: 'purchases', module: 'purchases', orders, suppliers, products });
  } catch (error) {
    next(error);
  }
});

router.get('/quotes', requirePermission('sales.read'), async (req, res, next) => {
  try {
    const [quotes] = await db.execute(
      `SELECT q.*, c.name AS client_name, u.name AS creator_name
       FROM quotes q JOIN clients c ON c.id=q.client_id JOIN users u ON u.id=q.created_by
       ORDER BY q.id DESC LIMIT 100`
    );
    for (const quote of quotes) {
      const [items] = await db.execute(
        `SELECT qi.quantity, qi.unit_price, qi.line_total, p.name AS product_name, p.sku
         FROM quote_items qi JOIN products p ON p.id=qi.product_id WHERE qi.quote_id=?`,
        [quote.id]
      );
      quote.items = items;
    }
    const [clients] = await db.execute("SELECT id, name FROM clients WHERE status='active' ORDER BY name");
    const [products] = await db.execute('SELECT id, sku, name, sale_price, stock_qty FROM products WHERE is_active=1 ORDER BY name');
    res.render('pages/operations', { title: 'Devis', active: 'quotes', module: 'quotes', quotes, clients, products });
  } catch (error) {
    next(error);
  }
});

router.get('/orders', requirePermission('sales.read'), async (req, res, next) => {
  try {
    const [orders] = await db.execute(
      `SELECT so.*, c.name AS client_name, u.name AS creator_name
       FROM sales_orders so JOIN clients c ON c.id=so.client_id JOIN users u ON u.id=so.created_by
       ORDER BY so.id DESC LIMIT 100`
    );
    for (const order of orders) {
      const [items] = await db.execute(
        `SELECT soi.id, soi.product_id, soi.quantity, soi.delivered_qty, soi.unit_price, p.name AS product_name, p.sku, p.stock_qty,
         COALESCE((SELECT SUM(ii.quantity) FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id
           WHERE ii.sales_order_item_id=soi.id AND i.status <> 'cancelled'),0) AS invoiced_qty
         FROM sales_order_items soi JOIN products p ON p.id=soi.product_id WHERE soi.sales_order_id=?`,
        [order.id]
      );
      order.items = items;
    }
    res.render('pages/operations', { title: 'Commandes clients', active: 'orders', module: 'orders', orders });
  } catch (error) {
    next(error);
  }
});

router.get('/invoices', requirePermission('finance.read'), async (req, res, next) => {
  try {
    const [invoices] = await db.execute(
      `SELECT i.*, c.name AS client_name, so.number AS order_number
       FROM invoices i JOIN clients c ON c.id=i.client_id LEFT JOIN sales_orders so ON so.id=i.sales_order_id
       ORDER BY i.id DESC LIMIT 100`
    );
    for (const invoice of invoices) {
      invoice.balance = Math.max(0, Number(invoice.total) - Number(invoice.amount_paid));
      const [payments] = await db.execute(
        'SELECT reference, amount, payment_date, method FROM payments WHERE invoice_id=? ORDER BY id DESC',
        [invoice.id]
      );
      invoice.payments = payments;
    }
    res.render('pages/operations', { title: 'Factures & paiements', active: 'invoices', module: 'invoices', invoices });
  } catch (error) {
    next(error);
  }
});

router.get('/stock', requirePermission('stock.read'), async (req, res, next) => {
  try {
    const [products] = await db.execute(
      'SELECT id, sku, name, stock_qty, min_stock, unit FROM products WHERE is_active=1 ORDER BY (stock_qty <= min_stock) DESC, name'
    );
    const [movements] = await db.execute(
      `SELECT sm.*, p.name AS product_name, p.sku, u.name AS user_name
       FROM stock_movements sm JOIN products p ON p.id=sm.product_id JOIN users u ON u.id=sm.user_id
       ORDER BY sm.id DESC LIMIT 80`
    );
    res.render('pages/operations', { title: 'Stock & mouvements', active: 'stock', module: 'stock', products, movements });
  } catch (error) {
    next(error);
  }
});

router.get('/reports', requirePermission('reports.read'), async (req, res, next) => {
  try {
    const [[sales]] = await db.execute("SELECT COALESCE(SUM(total),0) AS amount, COUNT(*) AS count FROM invoices WHERE status <> 'cancelled' AND invoice_date >= DATE_FORMAT(CURRENT_DATE(), '%Y-%m-01')");
    const [[purchases]] = await db.execute("SELECT COALESCE(SUM(total),0) AS amount, COUNT(*) AS count FROM purchase_orders WHERE status <> 'cancelled' AND order_date >= DATE_FORMAT(CURRENT_DATE(), '%Y-%m-01')");
    const [[receivables]] = await db.execute("SELECT COALESCE(SUM(total-amount_paid),0) AS amount FROM invoices WHERE status IN ('issued','partial')");
    const [[stockValue]] = await db.execute('SELECT COALESCE(SUM(stock_qty*purchase_price),0) AS amount FROM products WHERE is_active=1');
    const [monthly] = await db.execute(
      `SELECT DATE_FORMAT(invoice_date, '%Y-%m') AS period, SUM(total) AS amount
       FROM invoices WHERE status <> 'cancelled' AND invoice_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 5 MONTH)
       GROUP BY DATE_FORMAT(invoice_date, '%Y-%m') ORDER BY period`
    );
    const [topProducts] = await db.execute(
      `SELECT p.name, p.sku, SUM(ii.quantity) AS quantity, SUM(ii.line_total) AS amount
       FROM invoice_items ii JOIN invoices i ON i.id=ii.invoice_id JOIN products p ON p.id=ii.product_id
       WHERE i.status <> 'cancelled' AND i.invoice_date >= DATE_SUB(CURRENT_DATE(), INTERVAL 6 MONTH)
       GROUP BY p.id, p.name, p.sku ORDER BY amount DESC LIMIT 8`
    );
    const [lowStock] = await db.execute('SELECT sku, name, stock_qty, min_stock FROM products WHERE is_active=1 AND stock_qty <= min_stock ORDER BY stock_qty');
    res.render('pages/reports', {
      title: 'Rapports',
      active: 'reports',
      metrics: { sales, purchases, receivables, stockValue },
      monthly,
      topProducts,
      lowStock
    });
  } catch (error) {
    next(error);
  }
});

router.get('/users', requirePermission('users.read'), async (req, res, next) => {
  try {
    const [users] = await db.execute(
      `SELECT u.id, u.name, u.email, u.is_active, u.last_login_at, u.created_at,
       GROUP_CONCAT(r.name ORDER BY r.name SEPARATOR ', ') AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.id LEFT JOIN roles r ON r.id=ur.role_id
       GROUP BY u.id ORDER BY u.id`
    );
    const [roles] = await db.execute('SELECT id, name, label FROM roles ORDER BY id');
    res.render('pages/users', { title: 'Utilisateurs & rôles', active: 'users', users, roles });
  } catch (error) {
    next(error);
  }
});

router.get('/audit', requirePermission('audit.read'), async (req, res, next) => {
  try {
    const [logs] = await db.execute(
      `SELECT al.*, u.name AS user_name, u.email AS user_email
       FROM audit_logs al LEFT JOIN users u ON u.id=al.user_id ORDER BY al.id DESC LIMIT 150`
    );
    res.render('pages/audit', { title: 'Journal d’audit', active: 'audit', logs });
  } catch (error) {
    next(error);
  }
});

router.entityDefinitions = definitions;
module.exports = router;
