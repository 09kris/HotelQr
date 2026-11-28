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
  console.error('Failed to start server:', err);
  process.exit(1);
});

