(function () {
  const { apiFetch, escapeHtml, statusBadgeHtml } = window.HotelQR;
  const root = document.getElementById('order-status-root');
  const hotelId = root.dataset.hotelId;
  const orderId = root.dataset.orderId;

  const STEPS = [
    { key: 'Placed', label: 'Order Placed', desc: 'Sent to kitchen' },
    { key: 'Preparing', label: 'Preparing', desc: 'Being freshly prepared' },
    { key: 'Ready', label: 'Ready', desc: 'Waiter notified' },
    { key: 'Served', label: 'Served', desc: 'Delivered to your table' },
  ];

  function renderOrder(order) {
    document.getElementById('order-loading').classList.add('hidden');
    document.getElementById('order-content').classList.remove('hidden');

    document.getElementById('order-number').textContent = order.orderNumber;
    document.getElementById('order-status-badge').innerHTML = statusBadgeHtml(order.status);
    document.getElementById('order-table-label').textContent = order.tableLabel;
    document.getElementById('order-total').textContent = `₹${Number(order.totalAmount).toFixed(2)}`;

    const stepIdx =
      order.status === 'Completed'
        ? STEPS.length
        : Math.max(0, STEPS.findIndex((s) => s.key === order.status));

    document.getElementById('order-stepper').innerHTML = STEPS.map((step, idx) => {
      const done = idx <= stepIdx;
      const current = idx === stepIdx && order.status !== 'Completed';
      return `
        <div class="flex items-center gap-3.5">
          <div class="w-9 h-9 rounded-2xl flex items-center justify-center text-sm font-bold shrink-0 ${
            done ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-400'
          } ${current ? 'ring-4 ring-emerald-100' : ''}">${done ? '✓' : idx + 1}</div>
          <div>
            <p class="text-sm font-bold ${done ? 'text-slate-900' : 'text-slate-400'}">${escapeHtml(step.label)}</p>
            <p class="text-xs text-slate-500">${escapeHtml(step.desc)}</p>
          </div>
        </div>`;
    }).join('');

    document.getElementById('order-items-list').innerHTML = (order.items || [])
      .map(
        (item) => `
        <div class="py-3 flex items-start justify-between gap-3">
          <div>
            <p class="text-sm font-semibold text-slate-800">${item.qty} &times; ${escapeHtml(item.name)}</p>
            ${
              item.selectedVariants?.length
                ? `<p class="text-xs text-slate-500">${item.selectedVariants.map((v) => `${escapeHtml(v.groupName)}: ${escapeHtml(v.name)}`).join(', ')}</p>`
                : ''
            }
            ${item.notes ? `<p class="text-xs text-amber-700 mt-0.5">Note: ${escapeHtml(item.notes)}</p>` : ''}
            <p class="mt-1 text-xs text-slate-500">Status: ${escapeHtml(item.status || order.status)}</p>
          </div>
          <span class="text-sm font-semibold text-slate-900">₹${(Number(item.price) * Number(item.qty)).toFixed(0)}</span>
        </div>`
      )
      .join('');
  }

  async function fetchOrder() {
    try {
      const data = await apiFetch(`/public/orders/${orderId}?hotelId=${hotelId}`, { public: true });
      renderOrder(data.order);
    } catch {
      // Keep retrying via polling
    }
  }

  fetchOrder();

  if (typeof io === 'function') {
    const socket = io({ transports: ['websocket', 'polling'] });
    socket.on('connect', () => socket.emit('order:join', { orderId }));
    socket.on('order:status', (updated) => {
      if (String(updated._id) === String(orderId)) {
        renderOrder(updated);
      }
    });
  }

  // Polling fallback
  setInterval(fetchOrder, 5000);
})();

