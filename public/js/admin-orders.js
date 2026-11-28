(function () {
  const { apiFetch, showToast, escapeHtml, statusBadgeHtml, getToken } = window.HotelQR;
  let orders = [];
  let billOrderId = null;

  const NEXT_STATUS = {
    Placed: 'Preparing',
    Preparing: 'Served',
    Served: 'Completed',
  };

  async function loadOrders() {
    try {
      const data = await apiFetch('/orders?activeOnly=true');
      orders = data.orders || [];
      renderOrders();
    } catch (err) {
      showToast(err.message || 'Failed to load orders', 'error');
    }
  }

  async function updateStatus(orderId, status) {
    try {
      const data = await apiFetch(`/orders/${orderId}/status`, {
        method: 'PATCH',
        body: { status },
      });
      if (status === 'Completed') {
        orders = orders.filter((o) => o._id !== orderId);
      } else {
        orders = orders.map((o) => (o._id === orderId ? data.order : o));
      }
      renderOrders();
      showToast(`Order marked ${status}`, 'success');
    } catch (err) {
      showToast(err.message || 'Status update failed', 'error');
    }
  }

  function openBillModal(order) {
    billOrderId = order._id;
    document.getElementById('bill-order-number').textContent = order.orderNumber;
    document.getElementById('bill-table-label').textContent = `${order.tableLabel} • ${new Date(
      order.createdAt
    ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    document.getElementById('bill-total').textContent = `₹${Number(order.totalAmount).toFixed(2)}`;
    document.getElementById('bill-items').innerHTML = (order.items || [])
      .map(
        (i) => `
        <div class="py-2 flex items-center justify-between gap-2">
          <div>
            <span class="font-semibold">${i.qty} &times; ${escapeHtml(i.name)}</span>
            ${
              i.selectedVariants?.length
                ? `<div class="text-xs text-slate-500">${i.selectedVariants.map((v) => escapeHtml(v.name)).join(', ')}</div>`
                : ''
            }
          </div>
          <span class="font-semibold">₹${(Number(i.price) * Number(i.qty)).toFixed(0)}</span>
        </div>`
      )
      .join('');

    const completeBtn = document.getElementById('bill-complete-btn');
    completeBtn.classList.toggle('hidden', order.status === 'Completed');

    const modal = document.getElementById('bill-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function renderOrders() {
    const container = document.getElementById('live-orders-container');
    if (!orders.length) {
      container.innerHTML = `
        <div class="bg-white rounded-3xl border border-slate-200 p-12 text-center">
          <h2 class="font-display font-bold text-lg text-slate-800">No active orders right now</h2>
          <p class="mt-1 text-sm text-slate-500">New guest orders placed via QR scan will appear here automatically.</p>
        </div>`;
      return;
    }

    // Group active orders by tableLabel
    const byTable = new Map();
    orders.forEach((o) => {
      if (!byTable.has(o.tableLabel)) byTable.set(o.tableLabel, []);
      byTable.get(o.tableLabel).push(o);
    });

    container.innerHTML = [...byTable.entries()]
      .map(
        ([tableLabel, tableOrders]) => `
        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="font-display font-bold text-lg text-slate-900">${escapeHtml(tableLabel)}</h2>
            <span class="text-xs font-semibold text-slate-500">${tableOrders.length} active ${tableOrders.length === 1 ? 'order' : 'orders'}</span>
          </div>
          <div class="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            ${tableOrders
              .map((order) => {
                const next = NEXT_STATUS[order.status];
                return `
                  <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col justify-between gap-4">
                    <div>
                      <div class="flex items-center justify-between gap-2">
                        <div>
                          <span class="font-display font-extrabold text-base text-slate-900">${escapeHtml(order.orderNumber)}</span>
                          <p class="text-xs text-slate-400">${new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                        </div>
                        ${statusBadgeHtml(order.status)}
                      </div>
                      <ul class="mt-3 space-y-2 text-sm border-t border-slate-100 pt-3">
                        ${(order.items || [])
                          .map(
                            (i) => `
                            <li>
                              <div class="flex justify-between gap-2 font-medium text-slate-800">
                                <span>${i.qty} &times; ${escapeHtml(i.name)}</span>
                                <span>₹${(Number(i.price) * Number(i.qty)).toFixed(0)}</span>
                              </div>
                              ${
                                i.selectedVariants?.length
                                  ? `<p class="text-xs text-slate-500">${i.selectedVariants.map((v) => escapeHtml(v.name)).join(', ')}</p>`
                                  : ''
                              }
                              ${i.notes ? `<p class="text-xs text-amber-700">Note: ${escapeHtml(i.notes)}</p>` : ''}
                            </li>`
                          )
                          .join('')}
                      </ul>
                    </div>

                    <div class="pt-3 border-t border-slate-100 space-y-2.5">
                      <div class="flex items-center justify-between font-bold text-slate-900 text-sm">
                        <span>Total</span>
                        <span>₹${Number(order.totalAmount).toFixed(2)}</span>
                      </div>
                      <div class="flex items-center gap-2">
                        ${
                          next
                            ? `<button type="button" data-advance="${escapeHtml(order._id)}" data-next="${next}" class="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition">Mark ${next}</button>`
                            : ''
                        }
                        <button type="button" data-bill="${escapeHtml(order._id)}" class="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition">Bill</button>
                      </div>
                    </div>
                  </div>`;
              })
              .join('')}
          </div>
        </section>`
      )
      .join('');

    container.querySelectorAll('[data-advance]').forEach((btn) => {
      btn.onclick = () => updateStatus(btn.dataset.advance, btn.dataset.next);
    });
    container.querySelectorAll('[data-bill]').forEach((btn) => {
      btn.onclick = () => {
        const order = orders.find((o) => o._id === btn.dataset.bill);
        if (order) openBillModal(order);
      };
    });
  }

  document.getElementById('refresh-orders-btn').onclick = loadOrders;
  document.getElementById('close-bill-modal').onclick = () => {
    document.getElementById('bill-modal').classList.add('hidden');
    document.getElementById('bill-modal').classList.remove('flex');
  };
  document.getElementById('bill-complete-btn').onclick = async () => {
    if (!billOrderId) return;
    await updateStatus(billOrderId, 'Completed');
    document.getElementById('bill-modal').classList.add('hidden');
    document.getElementById('bill-modal').classList.remove('flex');
  };

  window.HotelAdminAuth.ready.then((session) => {
    if (!session) return;
    loadOrders();

    if (typeof io === 'function') {
      const socket = io({ transports: ['websocket', 'polling'] });
      socket.on('connect', () => {
        socket.emit('hotel:join', { token: getToken('admin') });
      });
      socket.on('order:created', (newOrder) => {
        orders = [newOrder, ...orders.filter((o) => o._id !== newOrder._id)];
        renderOrders();
        showToast(`New order ${newOrder.orderNumber} from ${newOrder.tableLabel}!`, 'info');
      });
      socket.on('order:updated', (updated) => {
        if (updated.status === 'Completed') {
          orders = orders.filter((o) => o._id !== updated._id);
        } else {
          orders = orders.map((o) => (o._id === updated._id ? updated : o));
        }
        renderOrders();
      });
    }

    setInterval(loadOrders, 15000);
  });
})();

