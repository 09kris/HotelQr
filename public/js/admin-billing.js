(function () {
  const { apiFetch, showToast, escapeHtml } = window.HotelQR;
  const container = document.getElementById('billing-sessions-container');
  let sessions = [];

  function sessionSubtotal(session) {
    return (session.orders || []).reduce((sum, order) => sum + Number(order.totalAmount || 0), 0);
  }

  function sessionItems(session) {
    const itemsByKey = new Map();
    for (const order of session.orders || []) {
      for (const item of order.items || []) {
        const selectedVariants = (item.selectedVariants || []).map((variant) => ({
          groupName: variant.groupName || '',
          name: variant.name || '',
          priceDelta: Number(variant.priceDelta) || 0,
        }));
        const price = Number(item.price) || 0;
        const notes = (item.notes || '').trim();
        const key = JSON.stringify([
          item.menuItemId || item.name || '',
          item.name || '',
          price,
          selectedVariants,
          notes,
        ]);
        const existing = itemsByKey.get(key);
        if (existing) {
          existing.qty += Number(item.qty) || 0;
        } else {
          itemsByKey.set(key, { ...item, price, qty: Number(item.qty) || 0, selectedVariants, notes });
        }
      }
    }
    return [...itemsByKey.values()];
  }

  function renderSessions() {
    if (!sessions.length) {
      container.innerHTML = `
        <div class="bg-white rounded-3xl border border-slate-200 p-12 text-center">
          <h2 class="font-display font-bold text-lg text-slate-800">No bills are waiting</h2>
          <p class="mt-1 text-sm text-slate-500">Customer bill requests will appear here.</p>
        </div>`;
      return;
    }

    container.innerHTML = sessions
      .map((session) => {
        const subtotal = sessionSubtotal(session);
        const items = sessionItems(session);
        const allServed = (session.orders || []).every((order) => order.status === 'Served');
        return `
          <section class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5" data-session="${escapeHtml(session._id)}">
            <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 class="font-display font-bold text-lg text-slate-900">${escapeHtml(session.tableLabel)}</h2>
                <p class="mt-1 text-xs text-slate-500">Bill requested ${new Date(session.billRequestedAt).toLocaleString()}</p>
              </div>
              <span class="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">Payment pending</span>
            </div>
            <div class="mt-4 overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="text-left text-xs uppercase tracking-wide text-slate-500">
                  <tr><th class="pb-2 font-semibold">Item</th><th class="pb-2 text-right font-semibold">Qty</th><th class="pb-2 text-right font-semibold">Amount</th></tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  ${items
                    .map(
                      (item) => `
                        <tr>
                          <td class="py-2 pr-3">
                            <span class="font-semibold text-slate-800">${escapeHtml(item.name || 'Item')}</span>
                            ${
                              item.selectedVariants.length
                                ? `<span class="block text-xs text-slate-500">${item.selectedVariants.map((variant) => `${escapeHtml(variant.groupName)}: ${escapeHtml(variant.name)}`).join(', ')}</span>`
                                : ''
                            }
                            ${item.notes ? `<span class="block text-xs text-amber-700">Note: ${escapeHtml(item.notes)}</span>` : ''}
                          </td>
                          <td class="py-2 text-right text-slate-600">${item.qty}</td>
                          <td class="py-2 text-right font-medium text-slate-800">₹${(item.price * item.qty).toFixed(2)}</td>
                        </tr>`
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
            <div class="mt-3 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-3">
              <label class="text-xs font-semibold text-slate-600">
                Subtotal
                <span class="mt-1 block rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-900">₹${subtotal.toFixed(2)}</span>
              </label>
              <label class="text-xs font-semibold text-slate-600">
                Discount (₹)
                <input data-discount type="number" min="0" max="${subtotal}" step="0.01" value="0" class="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900">
              </label>
              <label class="text-xs font-semibold text-slate-600">
                Tax (%)
                <input data-tax type="number" min="0" max="100" step="0.01" value="0" class="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900">
              </label>
            </div>
            <div class="mt-4 flex flex-wrap items-end justify-between gap-3">
              <label class="text-xs font-semibold text-slate-600">
                Payment method
                <select data-payment-method class="mt-1 block rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900">
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <div class="flex items-center gap-3">
                <div class="text-right">
                  <p class="text-xs font-semibold text-slate-500">Final total</p>
                  <p data-final-total class="font-display text-xl font-extrabold text-emerald-700">₹${subtotal.toFixed(2)}</p>
                </div>
                <button data-close-session type="button" ${allServed ? '' : 'disabled'} class="rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300">Accept Payment &amp; Close</button>
              </div>
            </div>
            ${
              allServed
                ? ''
                : '<p class="mt-3 text-xs font-medium text-amber-700">All orders must be marked Served before payment can be accepted.</p>'
            }
          </section>`;
      })
      .join('');

    container.querySelectorAll('[data-session]').forEach((card) => {
      const session = sessions.find((item) => item._id === card.dataset.session);
      const subtotal = sessionSubtotal(session);
      const discountInput = card.querySelector('[data-discount]');
      const taxInput = card.querySelector('[data-tax]');
      const totalOutput = card.querySelector('[data-final-total]');
      const updateTotal = () => {
        const discount = Math.min(subtotal, Math.max(0, Number(discountInput.value) || 0));
        const taxRate = Math.min(100, Math.max(0, Number(taxInput.value) || 0));
        totalOutput.textContent = `₹${(subtotal - discount + ((subtotal - discount) * taxRate) / 100).toFixed(2)}`;
      };
      discountInput.oninput = updateTotal;
      taxInput.oninput = updateTotal;
      card.querySelector('[data-close-session]').onclick = async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          await apiFetch(`/orders/sessions/${session._id}/pay`, {
            method: 'POST',
            body: {
              discountAmount: Math.min(subtotal, Math.max(0, Number(discountInput.value) || 0)),
              taxRate: Math.min(100, Math.max(0, Number(taxInput.value) || 0)),
              paymentMethod: card.querySelector('[data-payment-method]').value,
            },
          });
          showToast(`${session.tableLabel} paid and session closed`, 'success');
          try {
            const response = await apiFetch(`/orders/sessions/${session._id}/bill`);
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `Table-${session.tableLabel}-receipt.pdf`;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          } catch (receiptError) {
            showToast(receiptError.message || 'Payment completed, but receipt download failed', 'error');
          }
          await loadSessions();
        } catch (err) {
          showToast(err.message || 'Could not close the table session', 'error');
          button.disabled = false;
        }
      };
    });
  }

  async function loadSessions() {
    try {
      const data = await apiFetch('/orders/sessions?status=bill_requested');
      sessions = data.sessions || [];
      renderSessions();
    } catch (err) {
      showToast(err.message || 'Could not load billing queue', 'error');
    }
  }

  document.getElementById('refresh-billing-btn').onclick = loadSessions;
  window.HotelAdminAuth.ready.then((session) => {
    if (!session) return;
    loadSessions();
    window.setInterval(loadSessions, 15000);
  });
})();
