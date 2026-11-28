const http = require('http');
const { Server } = require('socket.io');
const config = require('./config/env');
const { connectDB } = require('./config/db');
const { verifyToken } = require('./middleware/auth');
const { initSocket } = require('./services/socketService');
const { createApp } = require('./app');

async function start() {
  await connectDB();

  const app = createApp();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: true,
      credentials: true,
    },
  });

  initSocket(io, verifyToken);

  server.listen(config.port, () => {
    console.log(`HotelQR API server running on http://localhost:${config.port}`);
  });
}

start().catch((err) => {
  const databaseUrl = config.databaseUrl || '';
  const safeDatabaseUrl = databaseUrl.replace(/:\/\/([^:/]+):[^@]*@/, '://$1:***@');
  console.error('Failed to start server:', err.message || err);
  console.error(
    'Database startup failed. Verify DATABASE_URL (including the Supabase transaction/pooler hostname), DATABASE_SSL=true, and network access.',
  );
  if (databaseUrl) {
    console.error(`Configured DATABASE_URL: ${safeDatabaseUrl}`);
  }
  process.exit(1);
});

