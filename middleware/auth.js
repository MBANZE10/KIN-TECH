const db = require('../config/db');

async function loadUser(req, res, next) {
  if (!req.session || !req.session.userId) {
    req.user = null;
    return next();
  }
  try {
    const [[user]] = await db.execute(
      'SELECT id, name, email, is_active FROM users WHERE id=?',
      [req.session.userId]
    );
    if (!user || !user.is_active) {
      req.session.userId = null;
      req.user = null;
      return next();
    }
    const [rows] = await db.execute(
      `SELECT DISTINCT r.name AS role, p.slug AS permission
       FROM user_roles ur
       JOIN roles r ON r.id=ur.role_id
       LEFT JOIN role_permissions rp ON rp.role_id=r.id
       LEFT JOIN permissions p ON p.id=rp.permission_id
       WHERE ur.user_id=?`,
      [user.id]
    );
    req.user = {
      ...user,
      roles: [...new Set(rows.map((row) => row.role))],
      permissions: new Set(rows.map((row) => row.permission).filter(Boolean))
    };
    next();
  } catch (error) {
    next(error);
  }
}

function requireLogin(req, res, next) {
  if (req.user) return next();
  const nextPath = encodeURIComponent(req.originalUrl.startsWith('/') ? req.originalUrl : '/');
  return res.redirect(`/login?next=${nextPath}`);
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return requireLogin(req, res, next);
    if (req.user.permissions.has(permission)) return next();
    return res.status(403).render('error', {
      title: 'Accès refusé',
      status: 403,
      message: 'Votre rôle ne vous autorise pas à effectuer cette action.'
    });
  };
}

module.exports = { loadUser, requireLogin, requirePermission };
