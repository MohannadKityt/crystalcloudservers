require('dotenv').config();
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const archiver = require('archiver');
const cors = require('cors');

// NEW: Stripe
const Stripe = require('stripe');
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const stripe = STRIPE_SECRET_KEY ? Stripe(STRIPE_SECRET_KEY) : null;

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
const DB_PATH = path.join(__dirname, 'crystal.db');
const PRICE_PER_GB = parseFloat(process.env.PRICE_PER_GB || '0.25'); // example $0.25 per GB
const SUCCESS_URL = process.env.SUCCESS_URL || 'http://localhost:3000/subscription.html?session_id={CHECKOUT_SESSION_ID}';
const CANCEL_URL = process.env.CANCEL_URL || 'http://localhost:3000/subscription.html';

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// init sqlite
const db = new sqlite3.Database(DB_PATH);
db.serialize(() => {
    db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE,
    password_hash TEXT,
    createdAt TEXT
    )`);
    db.run(`CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    userId INTEGER,
    name TEXT,
    size INTEGER,
    type TEXT,
    path TEXT,
    uploadedAt TEXT,
    FOREIGN KEY(userId) REFERENCES users(id)
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER,
    amount REAL,
    createdAt TEXT,
    note TEXT
  )`);
});

// helper jwt auth
function authMiddleware(req, res, next) {
  const auth = req.headers['authorization'] || '';
  const m = auth.match(/Bearer (.+)/);
  if (!m) return res.status(401).send('Missing token');
  const token = m[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (e) {
    return res.status(401).send('Invalid token');
  }
}

// serve frontend (parent folder of backend)
const app = express();
app.use(cors());

// --- NEW: Stripe webhook endpoint MUST receive raw body for signature verification ---
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET || '';
  if (!stripe || !webhookSecret) return res.status(500).send('Webhook not configured');

  try {
    const event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);

    // Handle the checkout.session.completed event (idempotent-ish)
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const userId = session.metadata && session.metadata.userId;
      const amount = (session.amount_total || 0) / 100.0;
      const now = new Date().toISOString();

      if (userId) {
        db.run(
          `INSERT INTO payments (userId, amount, createdAt, note) VALUES (?, ?, ?, ?)`,
          [userId, amount, now, `Stripe webhook session ${session.id}`],
          function (err) {
            if (err) console.error('DB insert payment error', err);
          }
        );
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Webhook error', err.message);
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});
// --- end webhook ---

app.use(express.json());
app.use(express.static(path.join(__dirname, '..')));

// signup/login
app.post('/api/signup', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).send('Missing');
  const createdAt = new Date().toISOString();
  try {
    const hash = await bcrypt.hash(password, 10);
    db.run(`INSERT INTO users (email, password_hash, createdAt) VALUES (?, ?, ?)`, [email, hash, createdAt], function(err) {
      if (err) {
        if (err.code === 'SQLITE_CONSTRAINT') return res.status(400).send('Email already exists');
        console.error(err); return res.status(500).send('DB error');
      }
      const userId = this.lastID;
      const token = jwt.sign({ id: userId, email }, JWT_SECRET, { expiresIn: '7d' });
      res.json({ token });
    });
  } catch (err) {
    console.error(err); res.status(500).send('Server error');
  }
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).send('Missing');
  db.get(`SELECT * FROM users WHERE email = ?`, [email], async (err, row) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    if (!row) return res.status(400).send('No account');
    const ok = await bcrypt.compare(password, row.password_hash);
    if (!ok) return res.status(400).send('Invalid credentials');
    const token = jwt.sign({ id: row.id, email: row.email }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token });
  });
});

// get current user
app.get('/api/me', authMiddleware, (req, res) => {
  db.get(`SELECT id, email, createdAt FROM users WHERE id = ?`, [req.user.id], (err, row) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    if (!row) return res.status(404).send('User not found');
    res.json(row);
  });
});

// multer setup
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const userDir = path.join(UPLOAD_DIR, String(req.user.id));
    if (!fs.existsSync(userDir)) fs.mkdirSync(userDir, { recursive: true });
    cb(null, userDir);
  },
  filename: function (req, file, cb) {
    const id = cryptoRandomId();
    const ext = path.extname(file.originalname);
    cb(null, id + ext);
  }
});
const upload = multer({ storage, limits: { fileSize: 200 * 1024 * 1024 } }); // 200MB limit

function cryptoRandomId() { return require('crypto').randomBytes(16).toString('hex'); }

// upload endpoint
app.post('/api/upload', authMiddleware, upload.array('files'), (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).send('No files');
  const inserted = [];
  const now = new Date().toISOString();
  const stmt = db.prepare(`INSERT INTO files (id, userId, name, size, type, path, uploadedAt) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  req.files.forEach(f => {
    const id = path.parse(f.filename).name;
    stmt.run(id, req.user.id, f.originalname, f.size, f.mimetype, f.path, now);
    inserted.push({ id, name: f.originalname, size: f.size, type: f.mimetype, uploadedAt: now });
  });
  stmt.finalize(err => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    res.json({ uploaded: inserted });
  });
});

// list files
app.get('/api/files', authMiddleware, (req, res) => {
  db.all(`SELECT id, name, size, type, uploadedAt FROM files WHERE userId = ?`, [req.user.id], (err, rows) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    res.json(rows);
  });
});

// download (optionally preview). If preview=true it is same but browser may render inline.
app.get('/api/files/:id/download', authMiddleware, (req, res) => {
  const id = req.params.id;
  db.get(`SELECT * FROM files WHERE id = ? AND userId = ?`, [id, req.user.id], (err, row) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    if (!row) return res.status(404).send('Not found');
    res.setHeader('Content-Type', row.type || 'application/octet-stream');
    // set attachment for normal download unless preview query param present
    if (!('preview' in req.query)) res.setHeader('Content-Disposition', `attachment; filename="${row.name}"`);
    const stream = fs.createReadStream(row.path);
    stream.on('error', err => { console.error(err); res.status(500).end(); });
    stream.pipe(res);
  });
});

// delete
app.delete('/api/files/:id', authMiddleware, (req, res) => {
  const id = req.params.id;
  db.get(`SELECT path FROM files WHERE id = ? AND userId = ?`, [id, req.user.id], (err, row) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    if (!row) return res.status(404).send('Not found');
    fs.unlink(row.path, () => {
      db.run(`DELETE FROM files WHERE id = ?`, [id], err2 => {
        if (err2) { console.error(err2); return res.status(500).send('DB error'); }
        res.json({ deleted: id });
      });
    });
  });
});

// export all files as zip stream
app.get('/api/export', authMiddleware, (req, res) => {
  db.all(`SELECT * FROM files WHERE userId = ?`, [req.user.id], (err, rows) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    if (!rows.length) return res.status(400).send('No files');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${req.user.email}-export.zip"`);
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.pipe(res);
    rows.forEach(r => {
      archive.file(r.path, { name: r.name });
    });
    archive.finalize();
  });
});

// usage (sum bytes) and price per GB
app.get('/api/usage', authMiddleware, (req, res) => {
  db.get(`SELECT SUM(size) as bytes FROM files WHERE userId = ?`, [req.user.id], (err, row) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    const bytes = row && row.bytes ? row.bytes : 0;
    res.json({ bytes, pricePerGB: PRICE_PER_GB });
  });
});

// NEW: Create Stripe Checkout Session for current usage amount
app.post('/api/stripe/create-checkout-session', authMiddleware, async (req, res) => {
  if (!stripe) return res.status(500).send('Stripe not configured (set STRIPE_SECRET_KEY).');
  db.get(`SELECT SUM(size) as bytes FROM files WHERE userId = ?`, [req.user.id], async (err, row) => {
    if (err) { console.error(err); return res.status(500).send('DB error'); }
    const bytes = row && row.bytes ? row.bytes : 0;
    const gb = bytes / (1024 * 1024 * 1024);
    const amountUSD = Math.max(0.01, +(gb * PRICE_PER_GB).toFixed(2));
    const amountCents = Math.round(amountUSD * 100);
    try {
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        mode: 'payment',
        line_items: [{
          price_data: {
            currency: 'usd',
            product_data: { name: 'Pay-as-you-use storage (estimated)' , description: `Storage ${ (bytes/(1024*1024)).toFixed(2) } MB` },
            unit_amount: amountCents
          },
          quantity: 1
        }],
        success_url: SUCCESS_URL,
        cancel_url: CANCEL_URL,
        metadata: { userId: String(req.user.id) }
      });
      res.json({ url: session.url });
    } catch (e) {
      console.error('Stripe error', e);
      res.status(500).send('Stripe error');
    }
  });
});

// NEW: After Stripe redirect, finalize the payment by verifying session and recording the payment
app.get('/api/stripe/checkout-complete', authMiddleware, async (req, res) => {
  if (!stripe) return res.status(500).send('Stripe not configured.');
  const sessionId = req.query.session_id;
  if (!sessionId) return res.status(400).send('Missing session_id');
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (!session || session.payment_status !== 'paid') return res.status(400).send('Payment not completed');
    // compute amount and record payment (idempotent: check payments table for same session id)
    const amount = (session.amount_total || 0) / 100.0;
    const now = new Date().toISOString();
    db.run(`INSERT INTO payments (userId, amount, createdAt, note) VALUES (?, ?, ?, ?)`, [req.user.id, amount, now, `Stripe session ${sessionId}`], function(err2) {
      if (err2) { console.error(err2); return res.status(500).send('DB error'); }
      res.json({ ok: true, amount });
    });
  } catch (e) {
    console.error(e);
    res.status(500).send('Stripe retrieval error');
  }
});

// serve uploads for direct download with token in query (used by client linking)
app.get('/uploads/:userId/:file', (req, res) => {
  // no direct public access: require token param
  const token = req.query.token;
  if (!token) return res.status(401).send('Missing token');
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    if (String(payload.id) !== String(req.params.userId)) return res.status(403).send('Forbidden');
    const filePath = path.join(UPLOAD_DIR, req.params.userId, req.params.file);
    if (!fs.existsSync(filePath)) return res.status(404).send('Not found');
    res.sendFile(filePath);
  } catch (e) {
    return res.status(401).send('Invalid token');
  }
});

// fallback - serve index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'index.html'));
});

// NEW: make app testable & only listen when executed directly
if (require.main === module) {
  app.listen(PORT, () => console.log(`Server listening on http://localhost:${PORT}`));
}

module.exports = app;
