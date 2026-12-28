// Jumia-style phone shop backend.
// No dependencies required. Data stored in JSON files.
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PRODUCTS_FILE = path.join(__dirname, 'products.json');
const ORDERS_FILE = path.join(__dirname, 'orders.json');
const CARTS_FILE = path.join(__dirname, 'carts.json');

function readJSON(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return def; }
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Cart-Id',
  });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); }
    });
  });
}

const products = readJSON(PRODUCTS_FILE, []);

// Ensure data files exist
if (!fs.existsSync(ORDERS_FILE)) writeJSON(ORDERS_FILE, []);
if (!fs.existsSync(CARTS_FILE)) writeJSON(CARTS_FILE, {});

function getCartId(req) {
  // Header fallback (useful for API clients / testing)
  if (req.headers['x-cart-id']) return req.headers['x-cart-id'];
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)cartId=([^;]+)/);
  return match ? match[1] : null;
}
function setCartCookie(res, cartId) {
  res.setHeader('Set-Cookie', `cartId=${cartId}; Path=/; HttpOnly; SameSite=Lax`);
}

const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split('?')[0];

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Cart-Id',
    });
    return res.end();
  }

  // ---- Static pages ----
  if (req.method === 'GET') {
    if (urlPath === '/' || urlPath === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    }
    if (urlPath === '/cart' || urlPath === '/cart.html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(fs.readFileSync(path.join(__dirname, 'cart.html')));
    }
    if (urlPath === '/checkout' || urlPath === '/checkout.html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(fs.readFileSync(path.join(__dirname, 'checkout.html')));
    }
    if (urlPath === '/dashboard' || urlPath === '/dashboard.html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(fs.readFileSync(path.join(__dirname, 'dashboard.html')));
    }
  }

  // ---- API: products ----
  if (req.method === 'GET' && urlPath === '/api/products') {
    return send(res, 200, { products });
  }
  if (req.method === 'GET' && urlPath.startsWith('/api/products/')) {
    const id = Number(urlPath.split('/').pop());
    const product = products.find((p) => p.id === id);
    if (!product) return send(res, 404, { error: 'Product not found' });
    return send(res, 200, { product });
  }

  // ---- API: cart ----
  if (req.method === 'GET' && urlPath === '/api/cart') {
    let cartId = getCartId(req);
    const carts = readJSON(CARTS_FILE, {});
    if (!cartId) {
      cartId = 'cart_' + Date.now();
    }
    if (!carts[cartId]) {
      carts[cartId] = { items: [] };
      writeJSON(CARTS_FILE, carts);
      setCartCookie(res, cartId);
    }
    return send(res, 200, { cartId, cart: carts[cartId] });
  }

  if (req.method === 'POST' && urlPath === '/api/cart') {
    const carts = readJSON(CARTS_FILE, {});
    let cartId = getCartId(req);
    if (!cartId) {
      cartId = 'cart_' + Date.now();
    }
    if (!carts[cartId]) {
      carts[cartId] = { items: [] };
    }
    let body;
    try { body = await parseBody(req); } catch (e) { return send(res, 400, { error: 'Invalid JSON' }); }
    const productId = Number(body.productId);
    const qty = Math.max(1, Number(body.qty) || 1);
    const product = products.find((p) => p.id === productId);
    if (!product) return send(res, 404, { error: 'Product not found' });
    if (product.stock < qty) return send(res, 400, { error: 'Not enough stock' });

    const cart = carts[cartId];
    const existing = cart.items.find((i) => i.productId === productId);
    if (existing) {
      existing.qty += qty;
    } else {
      cart.items.push({ productId, name: product.name, price: product.price, qty, image: product.image });
    }
    writeJSON(CARTS_FILE, carts);
    setCartCookie(res, cartId);
    return send(res, 200, { cartId, cart });
  }

  if (req.method === 'DELETE' && urlPath.startsWith('/api/cart/')) {
    const itemId = Number(urlPath.split('/').pop());
    const carts = readJSON(CARTS_FILE, {});
    const cartId = getCartId(req);
    if (!cartId || !carts[cartId]) return send(res, 404, { error: 'Cart not found' });
    carts[cartId].items = carts[cartId].items.filter((_, i) => i !== itemId);
    writeJSON(CARTS_FILE, carts);
    return send(res, 200, { cart: carts[cartId] });
  }

  // ---- API: checkout ----
  if (req.method === 'POST' && urlPath === '/api/checkout') {
    const carts = readJSON(CARTS_FILE, {});
    const cartId = getCartId(req);
    if (!cartId || !carts[cartId] || carts[cartId].items.length === 0) {
      return send(res, 400, { error: 'Cart is empty' });
    }
    let body;
    try { body = await parseBody(req); } catch (e) { return send(res, 400, { error: 'Invalid JSON' }); }
    const { name, email, phone, address, paymentMethod } = body;
    if (!name || !email || !phone || !address || !paymentMethod) {
      return send(res, 400, { error: 'All checkout fields are required' });
    }

    const cart = carts[cartId];
    // deduct stock
    for (const item of cart.items) {
      const p = products.find((x) => x.id === item.productId);
      if (p) p.stock -= item.qty;
    }
    writeJSON(PRODUCTS_FILE, products);

    const order = {
      id: 'ORD-' + Date.now(),
      cartId,
      customer: { name, email, phone, address, paymentMethod },
      items: cart.items,
      total: cart.items.reduce((s, i) => s + i.price * i.qty, 0),
      status: 'Confirmed',
      createdAt: new Date().toISOString(),
    };

    const orders = readJSON(ORDERS_FILE, []);
    orders.push(order);
    writeJSON(ORDERS_FILE, orders);

    // clear cart
    carts[cartId].items = [];
    writeJSON(CARTS_FILE, carts);

    return send(res, 201, { message: 'Order placed successfully', order });
  }

  // ---- API: orders (dashboard) ----
  if (req.method === 'GET' && urlPath === '/api/orders') {
    const orders = readJSON(ORDERS_FILE, []);
    return send(res, 200, { orders: orders.slice().reverse() });
  }

  send(res, 404, { error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`Jumia-style phone shop running on http://localhost:${PORT}`);
});
