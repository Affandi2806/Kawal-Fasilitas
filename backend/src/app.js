import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import usersRoutes from './routes/users.routes.js';
import laporanRoutes from './routes/laporan.routes.js';
import perbaikanRoutes from './routes/perbaikan.routes.js';
import tugasRoutes from './routes/tugas.routes.js';
import authRoutes from './routes/auth.routes.js';
import { errorHandler, notFound } from './middlewares/errorHandler.js';

export function createApp() {
  const app = express();

  // Di belakang proxy Vercel: req.ip harus IP client asli (dari
  // X-Forwarded-For), bukan IP edge Vercel. Tanpa ini, rate limiter
  // menghitung semua pengguna dalam satu ember yang sama.
  app.set('trust proxy', 1);

  // CORS: hanya domain resmi. Daftar bisa ditambah lewat env
  // CORS_ORIGINS (pisahkan koma). Saat pengembangan lokal
  // (NODE_ENV bukan production), localhost:3000 ikut diizinkan
  // supaya FE lokal tetap bisa memanggil API.
  // Request tanpa header Origin (curl, server-to-server, aplikasi
  // mobile) tetap diizinkan — CORS hanya berlaku untuk browser.
  const allowedOrigins = (process.env.CORS_ORIGINS ?? 'https://kawalfasilitas.web.id')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (process.env.NODE_ENV !== 'production') {
    allowedOrigins.push('http://localhost:3000');
  }
  app.use(cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
  }));
  app.use(express.json({ limit: '2mb' }));

  // Root path: balasan JSON yang wajar, bukan 404 dan bukan error
  // fungsi serverless (FUNCTION_INVOCATION_FAILED di Vercel).
  app.get('/', (_req, res) =>
    res.json({
      success: true,
      message: 'Kawal Fasilitas API',
      health: '/health',
    })
  );

  app.get('/health', (_req, res) =>
    res.json({ success: true, message: 'Kawal Fasilitas API berjalan' })
  );

  app.use('/api/auth', authRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/laporan', laporanRoutes);
  app.use('/api/perbaikan', perbaikanRoutes);
  app.use('/api/tugas', tugasRoutes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
