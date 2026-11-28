(function () {
  const { apiFetch, showToast, escapeHtml, vegBadgeHtml } = window.HotelQR;
  const root = document.getElementById('customer-root');
  const hotelId = root.dataset.hotelId;
  const tableId = root.dataset.tableId;

  // Session-only in-memory cart (never saved to localStorage)
  const state = {
    hotel: null,
    table: null,
    session: null,
    sessionOrders: [],
    categories: [],
    items: [],
    selectedCategory: 'ALL',
    dietFilter: 'ALL',
    searchQuery: '',
    cart: [],
    activeItem: null,
    modalQty: 1,
    modalVariants: {},
    viewOnly: false, // true when tableId === '' or ordering disabled
  };

  function canOrder() {
    return (
      !state.viewOnly &&
      state.session &&
      state.session.status === 'active'
    );
  }

  function makeCartKey(menuItemId, variants) {
    const vKey = [...variants]
      .sort((a, b) => a.groupName.localeCompare(b.groupName))
      .map((v) => `${v.groupName}:${v.name}`)
      .join('|');
    return `${menuItemId}__${vKey}`;
  }

  function addToCart(menuItem, qty, selectedVariants, notes) {
    const key = makeCartKey(menuItem._id, selectedVariants);
    const delta = selectedVariants.reduce((s, v) => s + (Number(v.priceDelta) || 0), 0);
    const unitPrice = Number(menuItem.price) + delta;

    const existing = state.cart.find((c) => c.key === key);
    if (existing) {
      existing.qty = Math.min(99, existing.qty + qty);
      if (notes) existing.notes = notes;
    } else {
      state.cart.push({
        key,
        menuItemId: menuItem._id,
        name: menuItem.name,
        isVeg: menuItem.isVeg,
        unitPrice,
        qty,
        selectedVariants,
        notes: notes || '',
      });
    }
    renderStickyCart();
  }

  function renderStickyCart() {
    const bar = document.getElementById('sticky-cart-bar');
    const text = document.getElementById('sticky-cart-text');
    if (!canOrder()) {
      bar.classList.add('hidden');
      return;
    }
    const count = state.cart.reduce((s, i) => s + i.qty, 0);
    const total = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);

    if (count === 0) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    text.textContent = `View Cart (${count} ${count === 1 ? 'item' : 'items'}) — ₹${total.toFixed(0)}`;
  }

  function renderCategories() {
    const container = document.getElementById('category-tabs');
    if (!state.categories.length) {
      container.innerHTML = '';
      return;
    }
    const buttons = [
      `<button type="button" data-cat="ALL" class="cat-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition ${
        state.selectedCategory === 'ALL' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-slate-100 text-slate-700'
      }">All Categories</button>`,
      ...state.categories.map(
        (c) => `<button type="button" data-cat="${escapeHtml(c._id)}" class="cat-btn px-3.5 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition ${
          state.selectedCategory === c._id ? 'bg-emerald-600 text-white shadow-sm' : 'bg-slate-100 text-slate-700'
        }">${escapeHtml(c.name)}</button>`
      ),
    ];
    container.innerHTML = buttons.join('');
    container.querySelectorAll('.cat-btn').forEach((btn) => {
      btn.onclick = () => {
        state.selectedCategory = btn.dataset.cat;
        renderCategories();
        renderItems();
      };
    });
  }

  function renderItems() {
    const list = document.getElementById('menu-items-list');
    const q = state.searchQuery.trim().toLowerCase();

    const filtered = state.items.filter((item) => {
      if (state.selectedCategory !== 'ALL' && item.categoryId !== state.selectedCategory) return false;
      if (state.dietFilter === 'VEG' && !item.isVeg) return false;
      if (state.dietFilter === 'NONVEG' && item.isVeg) return false;
      if (q && !`${item.name} ${item.description}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!filtered.length) {
      list.innerHTML = `
        <div class="bg-white rounded-2xl border border-slate-200 p-10 text-center">
          <h2 class="font-semibold text-slate-800">No dishes match your filter</h2>
          <p class="mt-1 text-sm text-slate-500">Try clearing your search or selecting another category.</p>
        </div>`;
      return;
    }

    list.innerHTML = filtered
      .map((item) => {
        const hasVariants = Array.isArray(item.variants) && item.variants.length > 0;
        const imgHtml = item.imageUrl
          ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" class="w-24 h-24 sm:w-28 sm:h-28 rounded-xl object-cover border border-slate-100 shrink-0" />`
          : `<div class="w-24 h-24 sm:w-28 sm:h-28 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center text-xs font-semibold shrink-0">No Photo</div>`;

        return `
          <div data-item-id="${escapeHtml(item._id)}" class="menu-card bg-white rounded-2xl border border-slate-200 p-3.5 flex gap-3.5 items-stretch shadow-xs transition ${
          item.isAvailable && canOrder() ? 'cursor-pointer hover:border-emerald-300' : 'opacity-65'
        }">
            <div class="flex-1 min-w-0 flex flex-col justify-between">
              <div>
                <div class="flex items-center gap-2">
                  ${vegBadgeHtml(item.isVeg)}
                  ${hasVariants ? '<span class="text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">Customizable</span>' : ''}
                </div>
                <h3 class="mt-1.5 font-semibold text-slate-900 text-base leading-snug">${escapeHtml(item.name)}</h3>
                ${item.description ? `<p class="mt-1 text-xs text-slate-500 line-clamp-2">${escapeHtml(item.description)}</p>` : ''}
              </div>
              <div class="mt-3 flex items-center justify-between">
                <span class="font-display font-bold text-slate-900 text-base">₹${Number(item.price).toFixed(0)}</span>
                ${ 
                  item.isAvailable && canOrder()
                    ? `<button type="button" data-quick-add="${escapeHtml(item._id)}" class="px-3.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 text-xs font-bold transition">+ Add</button>`
                    : item.isAvailable && state.viewOnly
                      ? `<span class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-600 text-xs font-semibold">View Only</span>`
                      : item.isAvailable
                        ? `<span class="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 text-xs font-semibold">Ordering Paused</span>`
                      : `<span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 text-xs font-semibold">Unavailable</span>`
                }
              </div>
            </div>
            ${imgHtml}
          </div>`;
      })
      .join('');

    list.querySelectorAll('.menu-card').forEach((card) => {
      const item = state.items.find((i) => i._id === card.dataset.itemId);
      if (!item || !item.isAvailable || !canOrder()) return;
      card.onclick = () => openItemModal(item);
    });

    list.querySelectorAll('[data-quick-add]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        if (!canOrder()) return;
        const item = state.items.find((i) => i._id === btn.dataset.quickAdd);
        if (!item || !item.isAvailable) return;
        if (item.variants && item.variants.length > 0) {
          openItemModal(item);
          return;
        }
        addToCart(item, 1, [], '');
        showToast(`Added ${item.name} to cart`, 'success');
      };
    });
  }

  function renderSessionOrders() {
    const section = document.getElementById('session-orders');
    if (!state.session || state.viewOnly) {
      section.classList.add('hidden');
      return;
    }

    const paused = state.session.status !== 'active';
    const statusText =
      state.session.status === 'bill_requested'
        ? 'Bill requested — new orders are paused.'
        : state.session.status === 'closed'
          ? 'This table session is closed.'
          : 'You can place additional orders in this session.';
    section.classList.remove('hidden');
    section.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="font-display font-bold text-lg text-slate-900">Your table orders</h2>
            <p class="mt-1 text-xs ${paused ? 'text-amber-700' : 'text-slate-500'}">${escapeHtml(statusText)}</p>
          </div>
          ${
            !paused && state.sessionOrders.length
              ? '<button id="request-session-bill" type="button" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Request Bill</button>'
              : ''
          }
        </div>
        ${
          state.sessionOrders.length
            ? `<div class="mt-4 divide-y divide-slate-100">
              ${state.sessionOrders
                .map(
                  (order) => `
                    <div class="py-3 flex items-start justify-between gap-3">
                      <div>
                        <p class="text-sm font-bold text-slate-800">${escapeHtml(order.orderNumber)}</p>
                        <p class="mt-1 text-xs text-slate-500">${(order.items || [])
                          .map((item) => `${Number(item.qty)} × ${escapeHtml(item.name)}`)
                          .join(', ')}</p>
                      </div>
                      <div class="text-right shrink-0">
                        <p class="text-sm font-semibold text-slate-800">₹${Number(order.totalAmount).toFixed(2)}</p>
                        <p class="mt-1 text-xs text-slate-500">${escapeHtml(order.status)}</p>
                      </div>
                    </div>`
                )
                .join('')}
            </div>`
            : '<p class="mt-4 text-sm text-slate-500">No orders have been placed yet.</p>'
        }
      </div>`;

    const requestButton = document.getElementById('request-session-bill');
    if (requestButton) {
      requestButton.onclick = async () => {
        requestButton.disabled = true;
        requestButton.textContent = 'Requesting...';
        try {
          const data = await apiFetch(`/orders/sessions/${state.session.id}/request-bill`, {
            method: 'POST',
            public: true,
            body: { hotelId },
          });
          state.session = data.session;
          state.sessionOrders = data.orders || [];
          state.cart = [];
          renderItems();
          renderStickyCart();
          renderSessionOrders();
          showToast('Bill requested. New orders are paused.', 'success');
        } catch (err) {
          showToast(err.message || 'Could not request the bill', 'error');
          requestButton.disabled = false;
          requestButton.textContent = 'Request Bill';
        }
      };
    }
  }

  function updateModalButtonPrice() {
    if (!state.activeItem) return;
    const delta = Object.values(state.modalVariants).reduce((s, v) => s + (Number(v.priceDelta) || 0), 0);
    const total = (Number(state.activeItem.price) + delta) * state.modalQty;
    document.getElementById('modal-qty').textContent = state.modalQty;
    document.getElementById('modal-add-btn').textContent = `Add to Cart — ₹${total.toFixed(0)}`;
  }

  function openItemModal(item) {
    if (!canOrder()) return;
    state.activeItem = item;
    state.modalQty = 1;
    state.modalVariants = {};

    const imgWrap = document.getElementById('modal-image-wrap');
    imgWrap.innerHTML = item.imageUrl
      ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" class="w-full h-44 object-cover" />`
      : `<span class="text-sm font-medium text-slate-400">Dish Details</span>`;

    document.getElementById('modal-veg-badge').innerHTML = vegBadgeHtml(item.isVeg);
    document.getElementById('modal-item-name').textContent = item.name;
    document.getElementById('modal-item-desc').textContent = item.description || '';
    document.getElementById('modal-notes').value = '';

    const groups = new Map();
    (item.variants || []).forEach((v) => {
      if (!groups.has(v.groupName)) groups.set(v.groupName, []);
      groups.get(v.groupName).push(v);
      if (!state.modalVariants[v.groupName]) state.modalVariants[v.groupName] = v;
    });

    const varContainer = document.getElementById('modal-variants-container');
    varContainer.innerHTML = [...groups.entries()]
      .map(
        ([groupName, opts]) => `
        <div>
          <p class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Choose ${escapeHtml(groupName)}</p>
          <div class="grid grid-cols-2 gap-2">
            ${opts
              .map((opt) => {
                const selected = state.modalVariants[groupName]?.name === opt.name;
                return `<button type="button" data-group="${escapeHtml(groupName)}" data-opt="${escapeHtml(opt.name)}" class="var-opt-btn p-3 rounded-xl border text-left transition ${
                  selected ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-200 text-slate-700'
                }">
                  <div class="text-sm font-semibold">${escapeHtml(opt.name)}</div>
                  <div class="text-xs text-slate-500">${Number(opt.priceDelta) > 0 ? `+ ₹${Number(opt.priceDelta)}` : 'Included'}</div>
                </button>`;
              })
              .join('')}
          </div>
        </div>`
      )
      .join('');

    varContainer.querySelectorAll('.var-opt-btn').forEach((btn) => {
      btn.onclick = () => {
        const g = btn.dataset.group;
        const o = btn.dataset.opt;
        const found = (item.variants || []).find((v) => v.groupName === g && v.name === o);
        if (found) state.modalVariants[g] = found;
        varContainer.querySelectorAll(`[data-group="${CSS.escape(g)}"]`).forEach((b) => {
          const isSel = b.dataset.opt === o;
          b.className = `var-opt-btn p-3 rounded-xl border text-left transition ${
            isSel ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : 'border-slate-200 text-slate-700'
          }`;
        });
        updateModalButtonPrice();
      };
    });

    updateModalButtonPrice();
    const modal = document.getElementById('item-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function renderCartModal() {
    if (!canOrder()) return;
    document.getElementById('cart-subtitle').textContent = `${state.hotel.name} • ${state.table ? state.table.label : ''}`;
    const container = document.getElementById('cart-items-container');
    const total = state.cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);
    document.getElementById('cart-total-amount').textContent = `₹${total.toFixed(2)}`;

    if (!state.cart.length) {
      document.getElementById('cart-modal').classList.add('hidden');
      document.getElementById('cart-modal').classList.remove('flex');
      return;
    }

    container.innerHTML = state.cart
      .map(
        (item) => `
        <div class="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-start gap-2">
              <div class="mt-1">${vegBadgeHtml(item.isVeg)}</div>
              <div>
                <h3 class="font-semibold text-sm text-slate-900">${escapeHtml(item.name)}</h3>
                ${
                  item.selectedVariants.length
                    ? `<p class="text-xs text-slate-500">${item.selectedVariants.map((v) => `${escapeHtml(v.groupName)}: ${escapeHtml(v.name)}`).join(', ')}</p>`
                    : ''
                }
                <p class="text-xs font-bold text-slate-700 mt-0.5">₹${(item.unitPrice * item.qty).toFixed(0)}</p>
              </div>
            </div>
            <div class="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2 py-1">
              <button type="button" data-cart-dec="${escapeHtml(item.key)}" class="px-1.5 font-bold text-slate-600">-</button>
              <span class="w-5 text-center text-xs font-bold">${item.qty}</span>
              <button type="button" data-cart-inc="${escapeHtml(item.key)}" class="px-1.5 font-bold text-slate-600">+</button>
            </div>
          </div>
          <input type="text" data-cart-note="${escapeHtml(item.key)}" value="${escapeHtml(item.notes)}" placeholder="Add cooking note..." class="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:border-emerald-500 outline-none" />
        </div>`
      )
      .join('');

    container.querySelectorAll('[data-cart-dec]').forEach((btn) => {
      btn.onclick = () => {
        const line = state.cart.find((c) => c.key === btn.dataset.cartDec);
        if (line) line.qty -= 1;
        state.cart = state.cart.filter((c) => c.qty > 0);
        renderStickyCart();
        renderCartModal();
      };
    });
    container.querySelectorAll('[data-cart-inc]').forEach((btn) => {
      btn.onclick = () => {
        const line = state.cart.find((c) => c.key === btn.dataset.cartInc);
        if (line) line.qty = Math.min(99, line.qty + 1);
        renderStickyCart();
        renderCartModal();
      };
    });
    container.querySelectorAll('[data-cart-note]').forEach((input) => {
      input.oninput = () => {
        const line = state.cart.find((c) => c.key === input.dataset.cartNote);
        if (line) line.notes = input.value;
      };
    });
  }

  // Wire static controls
  document.getElementById('menu-search').oninput = (e) => {
    state.searchQuery = e.target.value;
    renderItems();
  };
  document.querySelectorAll('.diet-btn').forEach((btn) => {
    btn.onclick = () => {
      state.dietFilter = btn.dataset.diet;
      document.querySelectorAll('.diet-btn').forEach((b) => {
        const active = b.dataset.diet === state.dietFilter;
        b.className = `diet-btn px-3 py-1.5 rounded-full text-xs font-semibold border shrink-0 ${
          active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
        }`;
      });
      renderItems();
    };
  });

  document.getElementById('close-item-modal').onclick = () => {
    document.getElementById('item-modal').classList.add('hidden');
    document.getElementById('item-modal').classList.remove('flex');
  };
  document.getElementById('modal-qty-minus').onclick = () => {
    state.modalQty = Math.max(1, state.modalQty - 1);
    updateModalButtonPrice();
  };
  document.getElementById('modal-qty-plus').onclick = () => {
    state.modalQty = Math.min(99, state.modalQty + 1);
    updateModalButtonPrice();
  };
  document.getElementById('modal-add-btn').onclick = () => {
    if (!state.activeItem || !canOrder()) return;
    addToCart(
      state.activeItem,
      state.modalQty,
      Object.values(state.modalVariants),
      document.getElementById('modal-notes').value.trim()
    );
    showToast(`Added ${state.activeItem.name} to cart`, 'success');
    document.getElementById('item-modal').classList.add('hidden');
    document.getElementById('item-modal').classList.remove('flex');
  };

  document.getElementById('open-cart-btn').onclick = () => {
    renderCartModal();
    document.getElementById('cart-modal').classList.remove('hidden');
    document.getElementById('cart-modal').classList.add('flex');
  };
  document.getElementById('close-cart-modal').onclick = () => {
    document.getElementById('cart-modal').classList.add('hidden');
    document.getElementById('cart-modal').classList.remove('flex');
  };

  document.getElementById('place-order-btn').onclick = async () => {
    if (!state.cart.length || !canOrder()) return;
    const btn = document.getElementById('place-order-btn');
    btn.disabled = true;
    btn.textContent = 'Placing Order...';
    try {
      const data = await apiFetch('/orders', {
        method: 'POST',
        public: true,
        body: {
          hotelId,
          tableId,
          sessionId: state.session.id,
          items: state.cart.map((c) => ({
            menuItemId: c.menuItemId,
            qty: c.qty,
            selectedVariants: c.selectedVariants.map((v) => ({
              groupName: v.groupName,
              name: v.name,
            })),
            notes: c.notes,
          })),
        },
      });
      state.cart = [];
      showToast(`Order ${data.order.orderNumber} placed!`, 'success');
      state.sessionOrders.push(data.order);
      renderStickyCart();
      renderSessionOrders();
      document.getElementById('cart-modal').classList.add('hidden');
      document.getElementById('cart-modal').classList.remove('flex');
      btn.disabled = false;
      btn.textContent = 'Place Order';
    } catch (err) {
      showToast(err.message || 'Could not place order', 'error');
      btn.disabled = false;
      btn.textContent = 'Place Order';
    }
  };

  // Load initial public menu
  (async function load() {
    try {
      // Use hotel-only endpoint when no tableId (view-only hotel menu QR)
      const endpoint = tableId
        ? `/public/menu/${hotelId}/${tableId}`
        : `/public/menu/${hotelId}`;
      const data = await apiFetch(endpoint, { public: true });
      state.hotel = data.hotel;
      state.table = data.table || null;
      state.session = data.tableSession || null;
      state.sessionOrders = data.sessionOrders || [];
      state.categories = data.categories || [];
      state.items = data.items || [];

      // Determine view-only mode
      state.viewOnly = !tableId || data.hotel.orderingEnabled === false;

      const logoBox = document.getElementById('hotel-logo-box');
      if (data.hotel.logo) {
        logoBox.innerHTML = `<img src="${escapeHtml(data.hotel.logo)}" alt="${escapeHtml(data.hotel.name)}" class="w-full h-full object-cover" />`;
      } else {
        logoBox.textContent = data.hotel.name.charAt(0).toUpperCase();
      }
      document.getElementById('hotel-name').textContent = data.hotel.name;
      document.getElementById('hotel-address').textContent = data.hotel.address || '';

      // Table badge: show table label or 'View Menu' in view-only mode
      const badge = document.getElementById('table-label-badge');
      if (state.viewOnly) {
        badge.textContent = 'View Menu';
        badge.className = 'shrink-0 px-3 py-1.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-xs font-bold';
      } else {
        badge.textContent = state.table ? state.table.label : '';
      }

      document.getElementById('menu-loading').classList.add('hidden');
      document.getElementById('menu-shell').classList.remove('hidden');

      // Show view-only banner
      if (state.viewOnly) {
        document.getElementById('view-only-banner').classList.remove('hidden');
        // Also hide the sticky cart bar permanently
        document.getElementById('sticky-cart-bar').classList.add('hidden');
      }

      renderCategories();
      renderItems();
      renderSessionOrders();
      renderStickyCart();
      if (state.session) {
        window.setInterval(async () => {
          try {
            const latest = await apiFetch(
              `/public/sessions/${state.session.id}?hotelId=${encodeURIComponent(hotelId)}`,
              { public: true }
            );
            const previousStatus = state.session.status;
            state.session = latest.session;
            state.sessionOrders = latest.orders || [];
            if (previousStatus === 'active' && state.session.status !== 'active') {
              state.cart = [];
              ['cart-modal', 'item-modal'].forEach((modalId) => {
                document.getElementById(modalId).classList.add('hidden');
                document.getElementById(modalId).classList.remove('flex');
              });
              showToast('Billing has started; new orders are paused.', 'info');
            }
            renderItems();
            renderSessionOrders();
            renderStickyCart();
          } catch (err) {
            showToast(err.message || 'Could not refresh table session', 'error');
          }
        }, 12000);
      }
    } catch (err) {
      document.getElementById('menu-loading').classList.add('hidden');
      const errBox = document.getElementById('menu-error');
      errBox.classList.remove('hidden');
      errBox.classList.add('flex');
      document.getElementById('error-hotel-name').textContent =
        err.data?.hotelName || 'Menu Unavailable';
      document.getElementById('error-message').textContent =
        err.message || 'Invalid or expired QR link';
    }
  })();
})();

