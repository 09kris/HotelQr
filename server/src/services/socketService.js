let ioInstance = null;

function initSocket(io, verifyToken) {
  ioInstance = io;

  io.on('connection', (socket) => {
    // Hotel Admin / Staff subscribe to their own hotel's live order room
    socket.on('hotel:join', ({ token }) => {
      if (!token) return;
      try {
        const decoded = verifyToken(token);
        if (decoded && decoded.hotelId && (decoded.role === 'admin' || decoded.role === 'staff')) {
          socket.join(`hotel:${decoded.hotelId}`);
          socket.emit('hotel:joined', { hotelId: decoded.hotelId });
        }
      } catch {
        socket.emit('auth:error', { error: 'Invalid socket token' });
      }
    });

    // Customer subscribes to live updates for their placed order
    socket.on('order:join', ({ orderId }) => {
      if (orderId && typeof orderId === 'string') {
        socket.join(`order:${orderId}`);
      }
    });
  });

  return io;
}

function emitOrderCreated(hotelId, order) {
  if (!ioInstance) return;
  ioInstance.to(`hotel:${String(hotelId)}`).emit('order:created', order);
}

function emitOrderUpdated(hotelId, order) {
  if (!ioInstance) return;
  ioInstance.to(`hotel:${String(hotelId)}`).emit('order:updated', order);
  ioInstance.to(`order:${String(order._id)}`).emit('order:status', {
    _id: order._id,
    orderNumber: order.orderNumber,
    status: order.status,
    totalAmount: order.totalAmount,
    tableLabel: order.tableLabel,
    items: order.items,
    createdAt: order.createdAt,
    completedAt: order.completedAt,
  });
}

function emitSessionUpdated(hotelId, session) {
  if (!ioInstance) return;
  ioInstance.to(`hotel:${String(hotelId)}`).emit('session:updated', session);
  ioInstance.to(`session:${String(session._id)}`).emit('session:updated', session);
}

module.exports = {
  initSocket,
  emitOrderCreated,
  emitOrderUpdated,
  emitSessionUpdated,
};

