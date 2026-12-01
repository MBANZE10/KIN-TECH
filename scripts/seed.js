require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('../config/db');

const permissions = [
  ['dashboard.view', 'Voir le tableau de bord'],
  ['clients.read', 'Consulter les clients'],
  ['clients.write', 'Gérer les clients'],
  ['suppliers.read', 'Consulter les fournisseurs'],
  ['suppliers.write', 'Gérer les fournisseurs'],
  ['catalog.read', 'Consulter le catalogue'],
  ['catalog.write', 'Gérer le catalogue'],
  ['purchases.read', 'Consulter les achats'],
  ['purchases.write', 'Gérer les achats et réceptions'],
  ['sales.read', 'Consulter les ventes'],
  ['sales.write', 'Gérer les ventes et livraisons'],
  ['stock.read', 'Consulter le stock'],
  ['stock.write', 'Gérer le stock'],
  ['finance.read', 'Consulter les factures et paiements'],
  ['finance.write', 'Gérer les factures et paiements'],
  ['reports.read', 'Consulter les rapports'],
  ['users.read', 'Consulter les utilisateurs'],
  ['users.write', 'Gérer les utilisateurs'],
  ['audit.read', 'Consulter le journal d’audit']
];

const rolePermissions = {
  admin: permissions.map(([slug]) => slug),
  manager: permissions.filter(([slug]) => slug !== 'users.write').map(([slug]) => slug),
  sales: ['dashboard.view', 'clients.read', 'clients.write', 'catalog.read', 'sales.read', 'sales.write', 'reports.read'],
  warehouse: ['dashboard.view', 'catalog.read', 'purchases.read', 'purchases.write', 'sales.read', 'sales.write', 'stock.read', 'stock.write'],
  finance: ['dashboard.view', 'clients.read', 'sales.read', 'finance.read', 'finance.write', 'reports.read'],
  viewer: permissions.filter(([slug]) => slug.endsWith('.read') || slug === 'dashboard.view').map(([slug]) => slug)
};

const roles = [
  ['admin', 'Administrateur'],
  ['manager', 'Gestionnaire'],
  ['sales', 'Commercial'],
  ['warehouse', 'Magasinier'],
  ['finance', 'Comptable'],
  ['viewer', 'Consultation']
];

const demoUsers = [
  ['Administrateur KIN-TECH', 'admin@kintech.demo', 'admin'],
  ['Gestion KIN-TECH', 'manager@kintech.demo', 'manager'],
  ['Équipe commerciale', 'sales@kintech.demo', 'sales'],
  ['Équipe magasin', 'warehouse@kintech.demo', 'warehouse'],
  ['Équipe finance', 'finance@kintech.demo', 'finance']
];

const money = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const number = (prefix) => `${prefix}-DEMO-001`;

async function seed() {
  const connection = await db.getConnection();
  try {
    const passwordHash = await bcrypt.hash(process.env.SEED_DEMO_PASSWORD || 'DemoAccess!2026', 12);
    for (const [slug, label] of permissions) {
      await connection.execute('INSERT IGNORE INTO permissions (slug, label) VALUES (?, ?)', [slug, label]);
    }
    for (const [name, label] of roles) {
      await connection.execute('INSERT INTO roles (name, label) VALUES (?, ?) ON DUPLICATE KEY UPDATE label=VALUES(label)', [name, label]);
    }
    for (const [roleName, slugs] of Object.entries(rolePermissions)) {
      const [[role]] = await connection.execute('SELECT id FROM roles WHERE name = ?', [roleName]);
      for (const slug of slugs) {
        const [[permission]] = await connection.execute('SELECT id FROM permissions WHERE slug = ?', [slug]);
        await connection.execute('INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [role.id, permission.id]);
      }
    }

    for (const [name, email, roleName] of demoUsers) {
      await connection.execute(
        'INSERT INTO users (name, email, password_hash, is_active) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE name=VALUES(name)',
        [name, email, passwordHash]
      );
      const [[user]] = await connection.execute('SELECT id FROM users WHERE email = ?', [email]);
      const [[role]] = await connection.execute('SELECT id FROM roles WHERE name = ?', [roleName]);
      await connection.execute('INSERT IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [user.id, role.id]);
    }
    const [[admin]] = await connection.execute('SELECT id FROM users WHERE email = ?', ['admin@kintech.demo']);

    for (const [name, description] of [
      ['Ordinateurs portables', 'Ordinateurs et accessoires de mobilité'],
      ['Périphériques', 'Souris, claviers et accessoires informatiques'],
      ['Écrans', 'Écrans et solutions d’affichage']
    ]) {
      await connection.execute('INSERT INTO categories (name, description) VALUES (?, ?) ON DUPLICATE KEY UPDATE description=VALUES(description)', [name, description]);
    }
    const [[laptopCategory]] = await connection.execute('SELECT id FROM categories WHERE name = ?', ['Ordinateurs portables']);
    const [[peripheralCategory]] = await connection.execute('SELECT id FROM categories WHERE name = ?', ['Périphériques']);
    const [[screenCategory]] = await connection.execute('SELECT id FROM categories WHERE name = ?', ['Écrans']);
    const products = [
      ['KT-LAP-014', 'Kin-Note 14 Pro', 'Portable professionnel 14 pouces, 16 Go / 512 Go', laptopCategory.id, 680, 899, 16, 2, '/images/laptop-kinbook-14.jpg'],
      ['KT-LAP-016', 'Kin-Note Studio 16', 'Portable haute performance 16 pouces', laptopCategory.id, 920, 1190, 16, 1, '/images/laptop-kinbook-studio.jpg'],
      ['KT-LAP-AIR', 'Kin-Note Air 13', 'Portable léger pour la mobilité', laptopCategory.id, 745, 990, 16, 2, '/images/laptop-kinbook-air.jpg'],
      ['KT-MOU-WHT', 'Kin-Mouse Wireless Blanc', 'Souris sans fil rechargeable', peripheralCategory.id, 11, 24.9, 16, 8, '/images/mouse-wireless-white.jpg'],
      ['KT-MOU-BLK', 'Kin-Mouse Wireless Noir', 'Souris sans fil ergonomique', peripheralCategory.id, 13, 29.9, 16, 8, '/images/mouse-wireless-black.jpg'],
      ['KT-MOU-PRO', 'Kin-Mouse Pro', 'Souris de précision multi-boutons', peripheralCategory.id, 19, 39.9, 16, 4, '/images/mouse-pro.jpg'],
      ['KT-DSP-24', 'Kin-Display 24', 'Écran IPS Full HD 24 pouces', screenCategory.id, 115, 169, 16, 2, null]
    ];
    for (const [sku, name, description, category, purchase, sale, tax, minStock, image] of products) {
      await connection.execute(
        `INSERT INTO products (sku, name, description, category_id, purchase_price, sale_price, tax_rate, min_stock, image_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name=VALUES(name), description=VALUES(description), category_id=VALUES(category_id),
          purchase_price=VALUES(purchase_price), sale_price=VALUES(sale_price), tax_rate=VALUES(tax_rate),
          min_stock=VALUES(min_stock), image_url=VALUES(image_url)`,
        [sku, name, description, category, purchase, sale, tax, minStock, image]
      );
    }
    await connection.execute(
      'INSERT INTO suppliers (name, contact_name, email, phone, city) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name)',
      ['NovaLink Distribution (démo)', 'Amélie Nsimba', 'achats@novalink.demo', '+243 000 000 101', 'Kinshasa']
    );
    const [[supplier]] = await connection.execute('SELECT id FROM suppliers WHERE email=?', ['achats@novalink.demo']);
    await connection.execute(
      'INSERT INTO clients (name, contact_name, email, phone, city) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name)',
      ['Kivu Numérique (démo)', 'Patrick Ilunga', 'contact@kivunumerique.demo', '+243 000 000 202', 'Goma']
    );
    const [[client]] = await connection.execute('SELECT id FROM clients WHERE email=?', ['contact@kivunumerique.demo']);

    const [[existingPurchase]] = await connection.execute('SELECT id FROM purchase_orders WHERE number=?', [number('PO')]);
    if (!existingPurchase) {
      await connection.beginTransaction();
      try {
        const [laptopRows] = await connection.execute('SELECT id, name, purchase_price, tax_rate FROM products WHERE sku=?', ['KT-LAP-014']);
        const [mouseRows] = await connection.execute('SELECT id, name, purchase_price, tax_rate FROM products WHERE sku=?', ['KT-MOU-WHT']);
        const receiptLines = [
          { product: laptopRows[0], quantity: 6 },
          { product: mouseRows[0], quantity: 20 }
        ];
        let subtotal = 0;
        let taxTotal = 0;
        for (const line of receiptLines) {
          const base = money(line.quantity * line.product.purchase_price);
          const tax = money(base * line.product.tax_rate / 100);
          line.lineTotal = money(base + tax);
          subtotal += base;
          taxTotal += tax;
        }
        subtotal = money(subtotal);
        taxTotal = money(taxTotal);
        const total = money(subtotal + taxTotal);
        const [po] = await connection.execute(
          `INSERT INTO purchase_orders (number, supplier_id, created_by, status, order_date, subtotal, tax_total, total, notes)
           VALUES (?, ?, ?, 'received', CURRENT_DATE(), ?, ?, ?, ?)`,
          [number('PO'), supplier.id, admin.id, subtotal, taxTotal, total, 'Commande fictive de démonstration — réception complète']
        );
        for (const line of receiptLines) {
          const [item] = await connection.execute(
            'INSERT INTO purchase_order_items (purchase_order_id, product_id, quantity, received_qty, unit_cost, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [po.insertId, line.product.id, line.quantity, line.quantity, line.product.purchase_price, line.product.tax_rate, line.lineTotal]
          );
          const [[stockRow]] = await connection.execute('SELECT stock_qty FROM products WHERE id=? FOR UPDATE', [line.product.id]);
          const before = stockRow.stock_qty;
          const after = before + line.quantity;
          await connection.execute('UPDATE products SET stock_qty=? WHERE id=?', [after, line.product.id]);
          await connection.execute(
            `INSERT INTO stock_movements (product_id, movement_type, reference_type, reference_id, quantity, stock_before, stock_after, reason, user_id)
             VALUES (?, 'receipt', 'purchase_order', ?, ?, ?, ?, ?, ?)`,
            [line.product.id, po.insertId, line.quantity, before, after, `Réception ${number('PO')}`, admin.id]
          );
          line.itemId = item.insertId;
        }

        const [quote] = await connection.execute(
          `INSERT INTO quotes (number, client_id, created_by, status, valid_until, subtotal, tax_total, total, notes)
           VALUES (?, ?, ?, 'converted', DATE_ADD(CURRENT_DATE(), INTERVAL 30 DAY), ?, ?, ?, ?)`,
          ['DV-DEMO-001', client.id, admin.id, 948.8, 151.81, 1100.61, 'Devis fictif accepté et converti en commande']
        );
        const saleLines = [
          { product: laptopRows[0], quantity: 1, unitPrice: 899 },
          { product: mouseRows[0], quantity: 2, unitPrice: 24.9 }
        ];
        const [order] = await connection.execute(
          `INSERT INTO sales_orders (number, quote_id, client_id, created_by, status, order_date, subtotal, tax_total, total, notes)
           VALUES (?, ?, ?, ?, 'delivered', CURRENT_DATE(), ?, ?, ?, ?)`,
          ['CMD-DEMO-001', quote.insertId, client.id, admin.id, 948.8, 151.81, 1100.61, 'Commande fictive livrée — scénario de démonstration']
        );
        const orderItems = [];
        for (const line of saleLines) {
          const lineBase = money(line.quantity * line.unitPrice);
          const lineTotal = money(lineBase + lineBase * 16 / 100);
          await connection.execute(
            'INSERT INTO quote_items (quote_id, product_id, quantity, unit_price, tax_rate, line_total) VALUES (?, ?, ?, ?, 16, ?)',
            [quote.insertId, line.product.id, line.quantity, line.unitPrice, lineTotal]
          );
          const [soi] = await connection.execute(
            'INSERT INTO sales_order_items (sales_order_id, product_id, quantity, delivered_qty, unit_price, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, 16, ?)',
            [order.insertId, line.product.id, line.quantity, line.quantity, line.unitPrice, lineTotal]
          );
          orderItems.push({ ...line, itemId: soi.insertId });
        }
        const [delivery] = await connection.execute(
          'INSERT INTO deliveries (number, sales_order_id, created_by) VALUES (?, ?, ?)',
          ['BL-DEMO-001', order.insertId, admin.id]
        );
        for (const line of orderItems) {
          await connection.execute(
            'INSERT INTO delivery_items (delivery_id, sales_order_item_id, product_id, quantity) VALUES (?, ?, ?, ?)',
            [delivery.insertId, line.itemId, line.product.id, line.quantity]
          );
          const [[stockRow]] = await connection.execute('SELECT stock_qty FROM products WHERE id=? FOR UPDATE', [line.product.id]);
          const before = stockRow.stock_qty;
          const after = before - line.quantity;
          await connection.execute('UPDATE products SET stock_qty=? WHERE id=?', [after, line.product.id]);
          await connection.execute(
            `INSERT INTO stock_movements (product_id, movement_type, reference_type, reference_id, quantity, stock_before, stock_after, reason, user_id)
             VALUES (?, 'delivery', 'delivery', ?, ?, ?, ?, ?, ?)`,
            [line.product.id, delivery.insertId, -line.quantity, before, after, 'Livraison BL-DEMO-001', admin.id]
          );
        }
        const [invoice] = await connection.execute(
          `INSERT INTO invoices (number, sales_order_id, client_id, created_by, status, invoice_date, due_date, subtotal, tax_total, total, amount_paid, notes)
           VALUES (?, ?, ?, ?, 'partial', CURRENT_DATE(), DATE_ADD(CURRENT_DATE(), INTERVAL 30 DAY), ?, ?, ?, 400, ?)`,
          ['FAC-DEMO-001', order.insertId, client.id, admin.id, 948.8, 151.81, 1100.61, 'Facture fictive avec paiement partiel']
        );
        for (const line of orderItems) {
          const lineBase = money(line.quantity * line.unitPrice);
          await connection.execute(
            'INSERT INTO invoice_items (invoice_id, product_id, sales_order_item_id, description, quantity, unit_price, tax_rate, line_total) VALUES (?, ?, ?, ?, ?, ?, 16, ?)',
            [invoice.insertId, line.product.id, line.itemId, line.product.name, line.quantity, line.unitPrice, money(lineBase + lineBase * 16 / 100)]
          );
        }
        await connection.execute(
          'INSERT INTO payments (reference, invoice_id, amount, payment_date, method, note, user_id) VALUES (?, ?, ?, CURRENT_DATE(), ?, ?, ?)',
          ['PAY-DEMO-001', invoice.insertId, 400, 'mobile_money', 'Acompte de démonstration fictif', admin.id]
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    }
    console.log('Fictitious demo data is ready.');
  } finally {
    connection.release();
    await db.end();
  }
}

module.exports = { seed };

if (require.main === module) {
  seed().catch((error) => {
    console.error('Seed failed:', error.message);
    process.exitCode = 1;
  });
}
