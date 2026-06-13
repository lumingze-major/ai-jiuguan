import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import cors from 'cors';
import { initDb, closeDb } from './db/index.js';
import { startCronJobs } from './services/cron.js';
import roomsRouter from './routes/rooms.js';
import charactersRouter from './routes/characters.js';
import gameRouter from './routes/game.js';
import observationsRouter from './routes/observations.js';
import storiesRouter from './routes/stories.js';
import adminRouter from './routes/admin.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(cors({
  origin: function (origin, callback) {
    if (!origin || process.env.NODE_ENV !== 'production') return callback(null, true)
    callback(null, true)
  },
  credentials: true,
}));
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok', timestamp: new Date().toISOString() } });
});

app.use('/api/rooms', roomsRouter);
app.use('/api/characters', charactersRouter);
app.use('/api/game', gameRouter);
app.use('/api/observations', observationsRouter);
app.use('/api/stories', storiesRouter);
app.use('/api/admin', adminRouter);
app.use('/api/messages', gameRouter);

const publicDir = path.resolve(__dirname, '../../public');
app.use(express.static(publicDir));

app.get('*', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

async function start(): Promise<void> {
  await initDb();
  startCronJobs();

  app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}, NODE_ENV=${process.env.NODE_ENV || 'development'}`);
  });
}

process.on('SIGINT', () => {
  closeDb();
  process.exit(0);
});

process.on('SIGTERM', () => {
  closeDb();
  process.exit(0);
});

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

export default app;
