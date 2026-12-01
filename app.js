require('dotenv').config();
const path = require('node:path');
const express = require('express');
const expressLayouts = require('express-ejs-layouts');
const session = require('express-session');
const helmet = require('helmet');
const db = require('./config/db');
const { loadUser } = require('./middleware/auth');
const { csrfToken, verifyCsrf, attachLocals } = require('./middleware/security');
const MySQLSessionStore = require('./middleware/mysql-session-store');

if (process.env.NODE_ENV === 'production' && (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32)) {
  throw new Error('Production requires SESSION_SECRET to contain at least 32 characters.');
}

const app = express();
const sessionStore = new MySQLSessionStore(db);

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layout');
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      styleSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: null
    }
  }
}));
app.use('/vendor/bootstrap', express.static(path.join(__dirname, 'node_modules', 'bootstrap', 'dist')));
app.use('/vendor/bootstrap-icons', express.static(path.join(__dirname, 'node_modules', 'bootstrap-icons', 'font')));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: true, limit: '200kb' }));
app.use(express.json({ limit: '200kb' }));
app.use(session({
  name: 'kintech.sid',
  store: sessionStore,
  secret: process.env.SESSION_SECRET || 'local-development-secret-change-before-deploy',
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: 24 * 60 * 60 * 1000
  }
}));
app.use(loadUser);
app.use(csrfToken);
app.use(attachLocals);
app.use((req, res, next) => req.method === 'POST' ? verifyCsrf(req, res, next) : next());

app.get('/health', async (req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});
app.use(require('./routes/auth'));
app.use(require('./routes/pages'));
app.use(require('./routes/actions'));

app.use((req, res) => {
  if (req.accepts('html')) return res.status(404).render('error', { title: 'Page introuvable', status: 404, message: 'Cette page n’existe pas.' });
  res.status(404).json({ error: 'Not found' });
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  if (req.flash) req.flash('danger', 'Une erreur est survenue. Vérifiez les données saisies puis réessayez.');
  if (req.method === 'POST' && req.get('referer')) return res.redirect(req.get('referer'));
  res.status(500).render('error', { title: 'Erreur serveur', status: 500, message: 'Le service n’a pas pu traiter votre demande.' });
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => console.log(`KIN-TECH SIG listening on port ${port}`));
}

module.exports = app;
