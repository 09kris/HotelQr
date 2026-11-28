(function () {
  const { apiFetch, showToast, escapeHtml, statusBadgeHtml, getToken } = window.HotelQR;
  let orders = [];
  let billSessions = [];
  let workflowFilter = 'all';
  let hotelId = null;
  let userRole = 'admin';
  let staffType = 'kitchen_waiter';

  const NEXT_STATUS = {
    Placed: 'Preparing',
    Preparing: 'Ready',
    Ready: 'Served',
  };
  let allowedStatuses = null; // null = use staffType defaults, array = explicit permissions

  function playNotification() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      context.resume().then(() => {
        oscillator.frequency.value = 880;
        gain.gain.value = 0.08;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.18);
        oscillator.onended = () => context.close();
      }).catch((err) => {
        console.warn('Order notification audio could not start:', err);
        context.close();
      });
    } catch (err) {
      console.warn('Order notification sound could not be played:', err);
    }
  }

  async function loadOrders() {
    try {
      const data = await apiFetch('/orders?activeOnly=true');
      orders = data.orders || [];
      renderOrders();
    } catch (err) {
      showToast(err.message || 'Failed to load orders', 'error');
    }
  }

  async function loadBillSessions() {
    try {
      const data = await apiFetch('/orders/sessions?status=active');
      billSessions = (data.sessions || []).filter((session) => session.orders?.length);
      renderBillRequests();
    } catch (err) {
      showToast(err.message || 'Could not load active table sessions', 'error');
    }
  }

  function renderBillRequests() {
    const section = document.getElementById('waiter-bill-requests');
    if (userRole !== 'staff' || staffType !== 'waiter') {
      section.classList.add('hidden');
      return;
    }
    section.classList.toggle('hidden', billSessions.length === 0);
    document.getElementById('waiter-bill-request-list').innerHTML = billSessions
      .map(
        (session) => `
          <div class="flex items-center justify-between gap-3 rounded-xl border border-amber-100 bg-white p-3">
            <div>
              <p class="font-semibold text-sm text-slate-900">${escapeHtml(session.tableLabel)}</p>
              <p class="text-xs text-slate-500">${session.orders.length} ${session.orders.length === 1 ? 'order' : 'orders'}</p>
            </div>
            <button type="button" data-request-session="${escapeHtml(session._id)}" class="rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-white hover:bg-amber-600">Request Bill</button>
          </div>`
      )
      .join('');
    section.querySelectorAll('[data-request-session]').forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          await apiFetch(`/orders/sessions/${button.dataset.requestSession}/request-bill`, {
            method: 'POST',
            body: { hotelId },
          });
          showToast('Bill request sent to the cashier', 'success');
          await loadBillSessions();
        } catch (err) {
          showToast(err.message || 'Could not request the bill', 'error');
          button.disabled = false;
        }
      };
    });
  }

  async function updateStatus(orderId, status) {
    try {
      const data = await apiFetch(`/orders/${orderId}/status`, {
        method: 'PATCH',
        body: { status },
      });
      orders = orders.map((o) => (o._id === orderId ? data.order : o));
      renderOrders();
      showToast(`Order marked ${status}`, 'success');
    } catch (err) {
      showToast(err.message || 'Status update failed', 'error');
    }
  }

  async function updateItemStatus(orderId, index, status) {
    try {
      const data = await apiFetch(`/orders/${orderId}/items/${index}/status`, {
        method: 'PATCH',
        body: { status },
      });
      orders = orders.map((order) => (order._id === orderId ? data.order : order));
      renderOrders();
      showToast(`Item marked ${status}`, 'success');
    } catch (err) {
      showToast(err.message || 'Item status update failed', 'error');
    }
  }

  function openBillModal(order) {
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

    const modal = document.getElementById('bill-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function canSetStatus(status) {
    if (userRole !== 'staff') return true;
    if (allowedStatuses && allowedStatuses.length) return allowedStatuses.includes(status);
    if (['kitchen_waiter', 'manager'].includes(staffType)) return true;
    if (staffType === 'kitchen') return ['Preparing', 'Ready'].includes(status);
    if (staffType === 'waiter') return ['Served', 'Cancelled'].includes(status);
    return false;
  }

  function getNextOrderStatus(order) {
    const next = NEXT_STATUS[order.status];
    if (!next) return null;
    return canSetStatus(next) ? next : null;
  }

  function getNextItemStatus(status) {
    const next = { Placed: 'Preparing', Preparing: 'Ready', Ready: 'Served' }[status];
    if (!next) return null;
    return canSetStatus(next) ? next : null;
  }

  function renderOrders() {
    const container = document.getElementById('live-orders-container');
    const visibleOrders = orders
      .filter((order) => !['Completed', 'Cancelled'].includes(order.status))
      .map((order) => {
        const items = (order.items || []).map((item, index) => ({
          ...item,
          _orderItemIndex: index,
        }));
        const roleItems =
          userRole !== 'staff' || ['kitchen_waiter', 'manager'].includes(staffType)
            ? items
            : items.filter((item) => {
                const status = item.status || order.status;
                if (staffType === 'kitchen') return ['Placed', 'Preparing'].includes(status);
                return status === 'Ready';
              });
        return roleItems.length ? { ...order, items: roleItems } : null;
      })
      .filter(Boolean)
      .filter((order) => {
        if (workflowFilter === 'kitchen') {
          return (
            ['Placed', 'Preparing'].includes(order.status) ||
            order.items.some((item) =>
              ['Placed', 'Preparing'].includes(item.status || order.status)
            )
          );
        }
        if (workflowFilter === 'service') {
          return (
            ['Ready', 'Served'].includes(order.status) ||
            order.items.some((item) => ['Ready', 'Served'].includes(item.status))
          );
        }
        return true;
      });
    if (!visibleOrders.length) {
      container.innerHTML = `
        <div class="bg-white rounded-3xl border border-slate-200 p-12 text-center">
          <h2 class="font-display font-bold text-lg text-slate-800">No orders in this view</h2>
          <p class="mt-1 text-sm text-slate-500">New guest orders and ready items will appear here automatically.</p>
        </div>`;
      return;
    }

    // Group active orders by tableLabel
    const byTable = new Map();
    visibleOrders.forEach((o) => {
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
                const next = getNextOrderStatus(order);
                return `
                  <div data-order-id="${escapeHtml(order._id)}" class="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-col justify-between gap-4">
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
                          .map((i) => {
                            const itemStatus = i.status || order.status;
                            const itemNext = getNextItemStatus(itemStatus);
                            return `
                            <li>
                              <div class="flex justify-between gap-2 font-medium text-slate-800">
                                <span>${i.qty} &times; ${escapeHtml(i.name)}</span>
                                ${
                                  userRole !== 'staff' || ['kitchen_waiter', 'manager'].includes(staffType)
                                    ? `<span>₹${(Number(i.price) * Number(i.qty)).toFixed(0)}</span>`
                                    : ''
                                }
                              </div>
                            <div class="mt-1 flex items-center justify-between gap-2">
                              ${statusBadgeHtml(itemStatus)}
                              ${
                                itemNext && itemStatus !== 'Placed'
                                  ? `<button type="button" data-item-index="${i._orderItemIndex}" data-item-next="${itemNext}" class="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-200">Mark ${itemNext}</button>`
                                  : ''
                              }
                            </div>
                              ${
                                i.selectedVariants?.length
                                  ? `<p class="text-xs text-slate-500">${i.selectedVariants.map((v) => escapeHtml(v.name)).join(', ')}</p>`
                                  : ''
                              }
                              ${i.notes ? `<p class="text-xs text-amber-700">Note: ${escapeHtml(i.notes)}</p>` : ''}
                            </li>`;
                            })
                            .join('')}
                      </ul>
                    </div>

                    <div class="pt-3 border-t border-slate-100 space-y-2.5">
                      ${
                        userRole !== 'staff' || ['kitchen_waiter', 'manager'].includes(staffType)
                          ? `<div class="flex items-center justify-between font-bold text-slate-900 text-sm">
                               <span>Total</span>
                               <span>₹${Number(order.totalAmount).toFixed(2)}</span>
                             </div>`
                          : ''
                      }
                      ${
                        userRole === 'admin' && order.statusHistory?.length
                          ? `<div class="text-[11px] text-slate-500 space-y-0.5 border-t border-slate-100 pt-2">
                               <p class="font-semibold text-slate-600 mb-1">Status History</p>
                               ${order.statusHistory.map((h) => `<p>${escapeHtml(h.status)} — ${escapeHtml(h.userName)} · ${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>`).join('')}
                             </div>`
                          : ''
                      }
                      <div class="flex items-center gap-2">
                        ${
                          next
                            ? `<button type="button" data-advance="${escapeHtml(order._id)}" data-next="${next}" class="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition">Mark ${next}</button>`
                            : ''
                        }
                        ${
                          canSetStatus('Cancelled')
                            ? `<button type="button" data-cancel="${escapeHtml(order._id)}" class="py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold transition">Cancel</button>`
                            : ''
                        }
                        ${
                          order.sessionId &&
                          (userRole !== 'staff' ||
                            (staffType !== 'kitchen' && staffType !== 'waiter'))
                            ? `<button type="button" data-request-bill="${escapeHtml(order.sessionId)}" class="py-2.5 px-3 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold transition">Request Bill</button>`
                            : ''
                        }
                        ${
                          userRole !== 'staff' || ['kitchen_waiter', 'manager'].includes(staffType)
                            ? `<button type="button" data-bill="${escapeHtml(order._id)}" class="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition">Summary</button>`
                            : ''
                        }
                      </div>
                    </div>
                  </div>`;
              })
              .join('')}
          </div>
        </section>`
      )
      .join('');

    container.querySelectorAll('[data-cancel]').forEach((btn) => {
      btn.onclick = () => updateStatus(btn.dataset.cancel, 'Cancelled');
    });
    container.querySelectorAll('[data-advance]').forEach((btn) => {
      btn.onclick = () => updateStatus(btn.dataset.advance, btn.dataset.next);
    });
    container.querySelectorAll('[data-request-bill]').forEach((btn) => {
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await apiFetch(`/orders/sessions/${btn.dataset.requestBill}/request-bill`, {
            method: 'POST',
            body: { hotelId },
          });
          btn.textContent = 'Bill Requested';
          showToast('Bill request sent to the cashier', 'success');
        } catch (err) {
          showToast(err.message || 'Could not request the bill', 'error');
          btn.disabled = false;
        }
      };
    });
    container.querySelectorAll('[data-item-index]').forEach((btn) => {
      const order = btn.closest('[data-order-id]');
      if (order) {
        btn.onclick = () =>
          updateItemStatus(order.dataset.orderId, Number(btn.dataset.itemIndex), btn.dataset.itemNext);
      }
    });
    container.querySelectorAll('[data-bill]').forEach((btn) => {
      btn.onclick = () => {
        const order = orders.find((o) => o._id === btn.dataset.bill);
        if (order) openBillModal(order);
      };
    });
  }

  document.getElementById('refresh-orders-btn').onclick = loadOrders;
  document.querySelectorAll('[data-workflow-filter]').forEach((button) => {
    button.onclick = () => {
      workflowFilter = button.dataset.workflowFilter;
      document.querySelectorAll('[data-workflow-filter]').forEach((filter) => {
        const selected = filter === button;
        filter.className = `workflow-filter px-3 py-1.5 rounded-lg text-xs font-bold ${
          selected
            ? 'bg-slate-900 text-white'
            : 'bg-white border border-slate-200 text-slate-700'
        }`;
      });
      renderOrders();
    };
  });
  document.getElementById('close-bill-modal').onclick = () => {
    document.getElementById('bill-modal').classList.add('hidden');
    document.getElementById('bill-modal').classList.remove('flex');
  };
  window.HotelAdminAuth.ready.then((session) => {
    if (!session) return;
    hotelId = session.hotel?.id;
    userRole = session.user?.role || 'admin';
    staffType = session.user?.staffType || 'kitchen_waiter';
    allowedStatuses = Array.isArray(session.user?.allowedStatuses) && session.user.allowedStatuses.length
      ? session.user.allowedStatuses
      : null;
    if (userRole === 'staff' && staffType !== 'kitchen_waiter') {
      workflowFilter = staffType === 'kitchen' ? 'kitchen' : 'service';
      document.getElementById('workflow-filters').classList.add('hidden');
      document.getElementById('live-orders-title').textContent =
        staffType === 'kitchen' ? 'Kitchen Orders' : 'Ready to Serve';
      document.getElementById('live-orders-description').textContent =
        staffType === 'kitchen'
          ? 'Incoming and preparing orders — mark preparation and ready statuses'
          : 'Ready items — mark them served when delivered to the table';
    } else if (userRole === 'staff') {
      document.getElementById('live-orders-title').textContent = 'Kitchen & Waiter Orders';
      document.getElementById('live-orders-description').textContent =
        'All active orders — handle preparation and service statuses';
    }
    loadOrders();
    if (userRole === 'staff' && staffType === 'waiter') loadBillSessions();

    if (typeof io === 'function') {
      const socket = io({ transports: ['websocket', 'polling'] });
      socket.on('connect', () => {
        socket.emit('hotel:join', { token: getToken('admin') });
      });
      socket.on('order:created', (newOrder) => {
        orders = [newOrder, ...orders.filter((o) => o._id !== newOrder._id)];
        renderOrders();
        if (userRole !== 'staff' || staffType !== 'waiter') {
          playNotification();
          showToast(`New order ${newOrder.orderNumber} from ${newOrder.tableLabel}!`, 'info');
        }
      });
      socket.on('order:updated', (updated) => {
        const previous = orders.find((order) => order._id === updated._id);
        if (updated.status === 'Completed') {
          orders = orders.filter((o) => o._id !== updated._id);
        } else {
          orders = orders.map((o) => (o._id === updated._id ? updated : o));
        }
        renderOrders();
        const becameReady =
          updated.status === 'Ready' ||
          (updated.items || []).some(
            (item, index) =>
              item.status === 'Ready' && previous?.items?.[index]?.status !== 'Ready'
          );
        if (becameReady && (userRole !== 'staff' || staffType !== 'kitchen')) {
          playNotification();
          showToast(`${updated.orderNumber} is ready for service`, 'info');
        }
      });
      socket.on('session:updated', (session) => {
        if (userRole === 'staff' && staffType === 'waiter') loadBillSessions();
        if (session.status === 'bill_requested') {
          showToast(`Bill requested for ${session.tableLabel}`, 'info');
        }
      });
    }

    setInterval(loadOrders, 15000);
    if (userRole === 'staff' && staffType === 'waiter') {
      setInterval(loadBillSessions, 15000);
    }
  });
})();

