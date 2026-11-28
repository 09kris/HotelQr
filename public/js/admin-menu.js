(function () {
  const { apiFetch, showToast, confirmAction, escapeHtml, vegBadgeHtml } = window.HotelQR;

  let categories = [];
  let items = [];
  let filterCat = 'ALL';
  let formVariants = [];

  async function loadAll() {
    try {
      const [catData, itemData] = await Promise.all([
        apiFetch('/categories'),
        apiFetch('/menu-items'),
      ]);
      categories = catData.categories || [];
      items = itemData.items || [];
      renderCategories();
      renderCategorySelects();
      renderItems();
    } catch (err) {
      showToast(err.message || 'Failed to load menu', 'error');
    }
  }

  function renderCategorySelects() {
    const filterSel = document.getElementById('filter-category-select');
    const dishSel = document.getElementById('dish-category');
    filterSel.innerHTML =
      '<option value="ALL">All Categories</option>' +
      categories.map((c) => `<option value="${escapeHtml(c._id)}">${escapeHtml(c.name)}</option>`).join('');
    filterSel.value = filterCat;

    dishSel.innerHTML = categories
      .map((c) => `<option value="${escapeHtml(c._id)}">${escapeHtml(c.name)}</option>`)
      .join('');
  }

  function renderCategories() {
    const list = document.getElementById('categories-list');
    if (!categories.length) {
      list.innerHTML = '<p class="text-slate-400">No categories yet.</p>';
      return;
    }
    list.innerHTML = categories
      .map(
        (cat, idx) => `
        <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <span class="font-semibold text-slate-800 truncate">${escapeHtml(cat.name)}</span>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-move="${idx}" data-dir="-1" class="px-2 py-1 text-xs rounded bg-white border border-slate-200" ${idx === 0 ? 'disabled' : ''}>&uarr;</button>
            <button type="button" data-move="${idx}" data-dir="1" class="px-2 py-1 text-xs rounded bg-white border border-slate-200" ${idx === categories.length - 1 ? 'disabled' : ''}>&darr;</button>
            <button type="button" data-del-cat="${escapeHtml(cat._id)}" class="px-2 py-1 text-xs rounded bg-rose-50 text-rose-600 font-bold">Del</button>
          </div>
        </div>`
      )
      .join('');

    list.querySelectorAll('[data-move]').forEach((btn) => {
      btn.onclick = async () => {
        const i = Number(btn.dataset.move);
        const dir = Number(btn.dataset.dir);
        const target = i + dir;
        if (target < 0 || target >= categories.length) return;
        const copy = [...categories];
        [copy[i], copy[target]] = [copy[target], copy[i]];
        try {
          const data = await apiFetch('/categories/reorder', {
            method: 'PATCH',
            body: { orderedIds: copy.map((c) => c._id) },
          });
          categories = data.categories;
          renderCategories();
          renderCategorySelects();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    list.querySelectorAll('[data-del-cat]').forEach((btn) => {
      btn.onclick = async () => {
        const ok = await confirmAction({
          title: 'Delete Category',
          message: 'Deleting this category will also remove its dishes. Continue?',
        });
        if (!ok) return;
        try {
          await apiFetch(`/categories/${btn.dataset.delCat}`, { method: 'DELETE' });
          showToast('Category deleted', 'success');
          loadAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }

  function renderItems() {
    const list = document.getElementById('menu-items-admin-list');
    const filtered =
      filterCat === 'ALL' ? items : items.filter((i) => i.categoryId === filterCat);

    if (!filtered.length) {
      list.innerHTML = '<p class="text-sm text-slate-400 py-8 text-center">No menu items found.</p>';
      return;
    }

    const catMap = new Map(categories.map((c) => [c._id, c.name]));

    list.innerHTML = filtered
      .map(
        (item) => `
        <div class="p-3.5 rounded-2xl border border-slate-200 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            ${
              item.imageUrl
                ? `<img src="${escapeHtml(item.imageUrl)}" class="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0" />`
                : `<div class="w-16 h-16 rounded-xl bg-slate-100 text-slate-400 text-xs flex items-center justify-center shrink-0">No Img</div>`
            }
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                ${vegBadgeHtml(item.isVeg)}
                <h3 class="font-semibold text-slate-900 truncate">${escapeHtml(item.name)}</h3>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">${escapeHtml(catMap.get(item.categoryId) || '')} • ₹${Number(item.price).toFixed(0)}</p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button type="button" data-toggle-avail="${escapeHtml(item._id)}" class="px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
              item.isAvailable
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }">${item.isAvailable ? 'Available' : 'Unavailable'}</button>
            <button type="button" data-edit-item="${escapeHtml(item._id)}" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700">Edit</button>
            <button type="button" data-del-item="${escapeHtml(item._id)}" class="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-xs font-bold text-rose-600">Delete</button>
          </div>
        </div>`
      )
      .join('');

    list.querySelectorAll('[data-toggle-avail]').forEach((btn) => {
      btn.onclick = async () => {
        const item = items.find((i) => i._id === btn.dataset.toggleAvail);
        if (!item) return;
        try {
          const data = await apiFetch(`/menu-items/${item._id}/availability`, {
            method: 'PATCH',
            body: { isAvailable: !item.isAvailable },
          });
          items = items.map((i) => (i._id === item._id ? data.item : i));
          renderItems();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    list.querySelectorAll('[data-edit-item]').forEach((btn) => {
      btn.onclick = () => {
        const item = items.find((i) => i._id === btn.dataset.editItem);
        if (item) openDishModal(item);
      };
    });

    list.querySelectorAll('[data-del-item]').forEach((btn) => {
      btn.onclick = async () => {
        const ok = await confirmAction({
          title: 'Delete Menu Item',
          message: 'Are you sure you want to delete this dish?',
        });
        if (!ok) return;
        try {
          await apiFetch(`/menu-items/${btn.dataset.delItem}`, { method: 'DELETE' });
          showToast('Dish deleted', 'success');
          loadAll();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }

  function renderVariantsBuilder() {
    const container = document.getElementById('variants-list');
    container.innerHTML = formVariants
      .map(
        (v, idx) => `
        <div class="grid grid-cols-12 gap-2 items-center">
          <input data-v-idx="${idx}" data-v-field="groupName" value="${escapeHtml(v.groupName)}" placeholder="Group (e.g. Size)" class="col-span-4 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
          <input data-v-idx="${idx}" data-v-field="name" value="${escapeHtml(v.name)}" placeholder="Option (e.g. Large)" class="col-span-4 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
          <input data-v-idx="${idx}" data-v-field="priceDelta" type="number" step="1" value="${Number(v.priceDelta) || 0}" placeholder="+₹" class="col-span-3 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
          <button type="button" data-v-del="${idx}" class="col-span-1 text-rose-600 font-bold text-sm">&times;</button>
        </div>`
      )
      .join('');

    container.querySelectorAll('input').forEach((inp) => {
      inp.oninput = () => {
        const idx = Number(inp.dataset.vIdx);
        formVariants[idx][inp.dataset.vField] = inp.value;
      };
    });
    container.querySelectorAll('[data-v-del]').forEach((btn) => {
      btn.onclick = () => {
        formVariants.splice(Number(btn.dataset.vDel), 1);
        renderVariantsBuilder();
      };
    });
  }

  function openDishModal(item = null) {
    if (!categories.length) {
      showToast('Create at least one category first', 'error');
      return;
    }
    document.getElementById('dish-modal-title').textContent = item ? 'Edit Dish' : 'Add Dish';
    document.getElementById('dish-id').value = item?._id || '';
    document.getElementById('dish-name').value = item?.name || '';
    document.getElementById('dish-category').value = item?.categoryId || categories[0]._id;
    document.getElementById('dish-price').value = item?.price ?? '';
    document.getElementById('dish-desc').value = item?.description || '';
    document.getElementById('dish-veg').checked = item ? item.isVeg : true;
    document.getElementById('dish-available').checked = item ? item.isAvailable : true;
    document.getElementById('dish-image-file').value = '';

    const prevWrap = document.getElementById('dish-preview-wrap');
    const prevImg = document.getElementById('dish-preview-img');
    if (item?.imageUrl) {
      prevImg.src = item.imageUrl;
      prevWrap.classList.remove('hidden');
    } else {
      prevWrap.classList.add('hidden');
    }

    formVariants = Array.isArray(item?.variants)
      ? item.variants.map((v) => ({ ...v }))
      : [];
    renderVariantsBuilder();

    const modal = document.getElementById('dish-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  document.getElementById('add-category-form').onsubmit = async (e) => {
    e.preventDefault();
    const inp = document.getElementById('new-category-name');
    try {
      await apiFetch('/categories', {
        method: 'POST',
        body: { name: inp.value.trim(), sortOrder: categories.length },
      });
      inp.value = '';
      showToast('Category added', 'success');
      loadAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('filter-category-select').onchange = (e) => {
    filterCat = e.target.value;
    renderItems();
  };

  document.getElementById('new-item-btn').onclick = () => openDishModal(null);
  document.getElementById('close-dish-modal').onclick = () => {
    document.getElementById('dish-modal').classList.add('hidden');
    document.getElementById('dish-modal').classList.remove('flex');
  };
  document.getElementById('add-variant-btn').onclick = () => {
    formVariants.push({ groupName: 'Size', name: 'Regular', priceDelta: 0 });
    renderVariantsBuilder();
  };
  document.getElementById('dish-image-file').onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    document.getElementById('dish-preview-img').src = URL.createObjectURL(file);
    document.getElementById('dish-preview-wrap').classList.remove('hidden');
  };

  document.getElementById('dish-form').onsubmit = async (e) => {
    e.preventDefault();
    const id = document.getElementById('dish-id').value;
    const fd = new FormData();
    fd.append('name', document.getElementById('dish-name').value.trim());
    fd.append('categoryId', document.getElementById('dish-category').value);
    fd.append('price', document.getElementById('dish-price').value);
    fd.append('description', document.getElementById('dish-desc').value.trim());
    fd.append('isVeg', String(document.getElementById('dish-veg').checked));
    fd.append('isAvailable', String(document.getElementById('dish-available').checked));
    const cleanVariants = formVariants.filter((v) => v.groupName.trim() && v.name.trim());
    fd.append('variants', JSON.stringify(cleanVariants));

    const file = document.getElementById('dish-image-file').files?.[0];
    if (file) fd.append('image', file);

    try {
      await apiFetch(id ? `/menu-items/${id}` : '/menu-items', {
        method: id ? 'PUT' : 'POST',
        body: fd,
      });
      showToast(id ? 'Dish updated' : 'Dish created', 'success');
      document.getElementById('dish-modal').classList.add('hidden');
      document.getElementById('dish-modal').classList.remove('flex');
      loadAll();
    } catch (err) {
      showToast(err.message || 'Save failed', 'error');
    }
  };

  // ── Hotel View-Only Menu QR ──────────────────────────────────────────────
  let _hotelId = null;

  window.HotelAdminAuth.ready.then((session) => {
    if (!session) return;
    _hotelId = session.hotel?._id;
    loadAll();
  });

  async function openHotelQrModal() {
    if (!_hotelId) return;
    const modal = document.getElementById('hotel-qr-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    // Show loading state
    const img = document.getElementById('hotel-qr-img');
    const link = document.getElementById('hotel-qr-link');
    const nameEl = document.getElementById('hotel-qr-name');
    img.src = '';
    link.textContent = 'Loading...';
    link.href = '#';
    nameEl.textContent = '...';

    try {
      const data = await apiFetch(`/hotels/${_hotelId}/menu-qrcode?format=dataurl`);
      img.src = data.qrDataUrl;
      const menuUrl = data.menuUrl;
      link.href = menuUrl;
      link.textContent = menuUrl;

      // Get hotel name from sidebar
      const sidebarName = document.getElementById('sidebar-hotel-name');
      nameEl.textContent = sidebarName ? sidebarName.textContent : 'Your Hotel';
    } catch (err) {
      showToast(err.message || 'Failed to generate QR', 'error');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  document.getElementById('hotel-menu-qr-btn').onclick = openHotelQrModal;

  document.getElementById('close-hotel-qr-modal').onclick = () => {
    const modal = document.getElementById('hotel-qr-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  document.getElementById('hotel-qr-png-btn').onclick = async () => {
    if (!_hotelId) return;
    try {
      const res = await fetch(`/api/hotels/${_hotelId}/menu-qrcode?format=png`, {
        headers: { Authorization: `Bearer ${window.HotelQR.getToken()}` },
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hotel-menu-qr.png';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err.message || 'PNG download failed', 'error');
    }
  };

  document.getElementById('hotel-qr-pdf-btn').onclick = async () => {
    if (!_hotelId) return;
    try {
      const res = await fetch(`/api/hotels/${_hotelId}/menu-qrcode?format=pdf`, {
        headers: { Authorization: `Bearer ${window.HotelQR.getToken()}` },
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hotel-menu-qr.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err.message || 'PDF download failed', 'error');
    }
  };
})();

