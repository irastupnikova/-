// index.js — сервер калькулятора кухни: API для хранения данных (тот же контракт,
// что window.storage в артефакте Claude.ai) + живая рассылка изменений через Socket.io,
// чтобы у всех открытых страниц общие данные обновлялись без перезагрузки.
require('dotenv').config({ quiet: true });
const path = require('path');
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { initSchema, kvGet, kvSet, kvDelete, kvList } = require('./db');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// --- Простая проверка живости сервера (удобно для мониторинга Timeweb) ---
app.get('/api/health', (req, res) => res.json({ ok: true, time: Date.now() }));

// --- GET значение по ключу ---
app.get('/api/kv/:key', async (req, res) => {
  try {
    const shared = req.query.shared === 'true';
    const value = await kvGet(req.params.key, shared, req.query.deviceId);
    if (value === null) return res.status(404).json({ error: 'not found' });
    res.json({ key: req.params.key, value, shared });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
});

// --- Записать значение по ключу; при shared=true — разослать всем живым клиентам ---
app.put('/api/kv/:key', async (req, res) => {
  try {
    const { value, shared, deviceId } = req.body;
    await kvSet(req.params.key, !!shared, deviceId, value);
    if (shared) {
      io.emit('kv:update', { key: req.params.key, value });
    }
    res.json({ key: req.params.key, value, shared: !!shared });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
});

// --- Удалить значение по ключу ---
app.delete('/api/kv/:key', async (req, res) => {
  try {
    const shared = req.query.shared === 'true';
    await kvDelete(req.params.key, shared, req.query.deviceId);
    if (shared) {
      io.emit('kv:delete', { key: req.params.key });
    }
    res.json({ key: req.params.key, deleted: true, shared });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
});

// --- Список ключей с заданным префиксом ---
app.get('/api/kv-list', async (req, res) => {
  try {
    const shared = req.query.shared === 'true';
    const keys = await kvList(req.query.prefix, shared, req.query.deviceId);
    res.json({ keys });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
});

// --- Отдаём собранный фронтенд (папка frontend-dist кладётся туда же при сборке) ---
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend-dist');
app.use(express.static(FRONTEND_DIR));
app.get(/.*/, (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not found' });
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

io.on('connection', (socket) => {
  // Живое соединение установлено — просто держим его открытым для рассылки kv:update/kv:delete.
  socket.on('disconnect', () => {});
});

const PORT = process.env.PORT || 3000;
initSchema()
  .then(() => {
    server.listen(PORT, () => console.log('Сервер калькулятора кухни запущен на порту ' + PORT));
  })
  .catch((e) => {
    console.error('Не удалось подготовить базу данных при старте:', e);
    process.exit(1);
  });
