const crypto = require('node:crypto');

function csrfToken(req, res, next) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;
  next();
}

function verifyCsrf(req, res, next) {
  const submitted = req.body && req.body._csrf;
  const saved = req.session && req.session.csrfToken;
  if (typeof submitted !== 'string' || typeof saved !== 'string') {
    return res.status(403).render('error', {
      title: 'Requête expirée',
      status: 403,
      message: 'Le formulaire a expiré. Rechargez la page puis réessayez.'
    });
  }
  const submittedBuffer = Buffer.from(submitted);
  const savedBuffer = Buffer.from(saved);
  if (submittedBuffer.length !== savedBuffer.length || !crypto.timingSafeEqual(submittedBuffer, savedBuffer)) {
    return res.status(403).render('error', {
      title: 'Requête refusée',
      status: 403,
      message: 'La vérification de sécurité a échoué. Rechargez la page puis réessayez.'
    });
  }
  next();
}

function attachLocals(req, res, next) {
  res.locals.currentUser = req.user || null;
  res.locals.permissions = req.user ? req.user.permissions : new Set();
  res.locals.can = (permission) => Boolean(req.user && req.user.permissions.has(permission));
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.currency = process.env.APP_CURRENCY || 'USD';
  res.locals.formatMoney = (value) => new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: process.env.APP_CURRENCY || 'USD',
    maximumFractionDigits: 2
  }).format(Number(value || 0));
  res.locals.formatDate = (value) => value
    ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(new Date(value))
    : '—';
  req.flash = (type, message) => {
    req.session.flash = { type, message };
  };
  next();
}

module.exports = { csrfToken, verifyCsrf, attachLocals };
