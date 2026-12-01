const bcrypt = require('bcryptjs');
const db = require('../config/db');
const { writeAudit } = require('../services/audit');

function canWrite(req, res) {
  if (req.user.permissions.has('users.write')) return true;
  req.flash('danger', 'Votre rôle ne vous autorise pas à effectuer cette action.');
  res.redirect('/');
  return false;
}

function reportError(req, res, error) {
  if (error.code === 'ER_DUP_ENTRY') {
    req.flash('danger', 'Un compte utilisant cette adresse e-mail existe déjà.');
  } else if (error.code) {
    console.error(error);
    req.flash('danger', 'La base de données n’a pas pu appliquer cette opération.');
  } else {
    req.flash('danger', error.message || 'Impossible de terminer cette action.');
  }
  res.redirect('/users');
}

async function create(req, res) {
  if (!canWrite(req, res)) return;
  const name = String(req.body.name || '').trim().slice(0, 120);
  const email = String(req.body.email || '').trim().toLowerCase().slice(0, 190);
  const password = String(req.body.password || '');
  const roleId = Number(req.body.roleId);
  try {
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Nom et adresse e-mail valides obligatoires.');
    if (password.length < 12 || password.length > 128) throw new Error('Le mot de passe doit comporter entre 12 et 128 caractères.');
    if (!Number.isSafeInteger(roleId) || roleId <= 0) throw new Error('Choisissez un rôle valide.');
    const [[role]] = await db.execute('SELECT id FROM roles WHERE id=?', [roleId]);
    if (!role) throw new Error('Le rôle choisi n’existe pas.');
    const passwordHash = await bcrypt.hash(password, 12);
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)', [name, email, passwordHash]);
      await connection.execute('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [result.insertId, role.id]);
      await writeAudit({ connection, userId: req.user.id, action: 'users.created', entityType: 'user', entityId: result.insertId, details: { email, roleId }, ip: req.ip });
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    req.flash('success', 'Utilisateur créé.');
    res.redirect('/users');
  } catch (error) {
    reportError(req, res, error);
  }
}

async function setStatus(req, res) {
  if (!canWrite(req, res)) return;
  const id = Number(req.params.id);
  try {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Identifiant invalide.');
    if (id === req.user.id) throw new Error('Vous ne pouvez pas désactiver votre propre compte.');
    const active = req.body.active === '1' ? 1 : 0;
    const [result] = await db.execute('UPDATE users SET is_active=? WHERE id=?', [active, id]);
    if (!result.affectedRows) throw new Error('Utilisateur introuvable.');
    await writeAudit({ userId: req.user.id, action: active ? 'users.activated' : 'users.deactivated', entityType: 'user', entityId: id, ip: req.ip });
    req.flash('success', active ? 'Utilisateur activé.' : 'Utilisateur désactivé.');
    res.redirect('/users');
  } catch (error) {
    reportError(req, res, error);
  }
}

module.exports = { create, setStatus };
