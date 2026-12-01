const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { writeAudit } = require('../services/audit');
const { verifyCsrf } = require('../middleware/security');

const router = express.Router();
const dummyHash = bcrypt.hash('not-a-real-account-password', 12);
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.'
});

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  const requested = String(req.query.next || '/');
  const nextPath = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/';
  res.render('login', { title: 'Connexion', layout: false, nextPath });
});

router.post('/login', loginLimiter, verifyCsrf, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 190);
    const password = String(req.body.password || '').slice(0, 128);
    const [[user]] = await db.execute('SELECT id, name, email, password_hash, is_active FROM users WHERE email=?', [email]);
    const hash = user && user.is_active ? user.password_hash : await dummyHash;
    const passwordMatches = await bcrypt.compare(password, hash);
    if (!user || !user.is_active || !passwordMatches) {
      req.flash('danger', 'Adresse e-mail ou mot de passe invalide.');
      return res.redirect('/login');
    }
    await new Promise((resolve, reject) => {
      req.session.regenerate((error) => error ? reject(error) : resolve());
    });
    req.session.userId = user.id;
    req.session.csrfToken = require('node:crypto').randomBytes(32).toString('hex');
    await db.execute('UPDATE users SET last_login_at=NOW() WHERE id=?', [user.id]);
    await writeAudit({
      userId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      details: {},
      ip: req.ip
    });
    const requested = String(req.body.next || req.query.next || '/');
    const destination = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/';
    req.session.save((error) => error ? next(error) : res.redirect(destination));
  } catch (error) {
    next(error);
  }
});

router.post('/logout', verifyCsrf, (req, res, next) => {
  const userId = req.user && req.user.id;
  if (userId) {
    writeAudit({ userId, action: 'auth.logout', entityType: 'user', entityId: userId, ip: req.ip }).catch(() => {});
  }
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('kintech.sid');
    res.redirect('/login');
  });
});

module.exports = router;
