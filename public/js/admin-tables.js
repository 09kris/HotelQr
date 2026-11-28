(function () {
  const { apiFetch, showToast, confirmAction, escapeHtml, getToken } = window.HotelQR;
  let tables = [];
  let activeTable = null;

  async function loadTables() {
    try {
      const data = await apiFetch('/tables');
      tables = data.tables || [];
      renderTables();
    } catch (err) {
      showToast(err.message || 'Failed to load tables', 'error');
    }
  }

  async function downloadQrFile(tableId, label, format) {
    try {
      const res = await fetch(`/api/tables/${tableId}/qrcode?format=${format}`, {
        headers: { Authorization: `Bearer ${getToken('admin')}` },
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-qr.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderTables() {
    const grid = document.getElementById('tables-grid');
    if (!tables.length) {
      grid.innerHTML =
        '<div class="col-span-full bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No tables created yet. Add your first table above.</div>';
      return;
    }

    grid.innerHTML = tables
      .map(
        (t) => `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h3 class="font-display font-bold text-lg text-slate-900">${escapeHtml(t.label)}</h3>
              <a href="/menu/${escapeHtml(t.hotelId)}/${escapeHtml(t._id)}" target="_blank" class="text-xs text-emerald-700 hover:underline">Open Guest Menu &rarr;</a>
            </div>
            <button type="button" data-del-table="${escapeHtml(t._id)}" class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold">Delete</button>
          </div>

          ${
            t.qrImagePath
              ? `<img src="${escapeHtml(t.qrImagePath)}?v=${encodeURIComponent(new Date(t.updatedAt).getTime())}" alt="${escapeHtml(t.label)} QR" class="w-36 h-36 mx-auto rounded-xl border border-slate-100" />`
              : ''
          }

          <div class="flex items-center gap-2">
            <button type="button" data-view-qr="${escapeHtml(t._id)}" class="flex-1 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">View / Print QR</button>
            <button type="button" data-pdf-qr="${escapeHtml(t._id)}" class="py-2 px-3 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">PDF</button>
          </div>
        </div>`
      )
      .join('');

    grid.querySelectorAll('[data-view-qr]').forEach((btn) => {
      btn.onclick = async () => {
        const t = tables.find((x) => x._id === btn.dataset.viewQr);
        if (!t) return;
        activeTable = t;
        try {
          const data = await apiFetch(`/tables/${t._id}/qrcode?format=dataurl`);
          document.getElementById('qr-modal-label').textContent = t.label;
          document.getElementById('qr-modal-img').src = data.dataUrl;
          const link = document.getElementById('qr-modal-link');
          link.href = `/menu/${t.hotelId}/${t._id}`;
          link.textContent = data.qrCodeUrl;
          const modal = document.getElementById('qr-modal');
          modal.classList.remove('hidden');
          modal.classList.add('flex');
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });

    grid.querySelectorAll('[data-pdf-qr]').forEach((btn) => {
      btn.onclick = () => {
        const t = tables.find((x) => x._id === btn.dataset.pdfQr);
        if (t) downloadQrFile(t._id, t.label, 'pdf');
      };
    });

    grid.querySelectorAll('[data-del-table]').forEach((btn) => {
      btn.onclick = async () => {
        const ok = await confirmAction({
          title: 'Delete Table',
          message: 'Deleting this table invalidates its printed QR code. Continue?',
        });
        if (!ok) return;
        try {
          await apiFetch(`/tables/${btn.dataset.delTable}`, { method: 'DELETE' });
          showToast('Table deleted', 'success');
          loadTables();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    });
  }

  document.getElementById('create-table-form').onsubmit = async (e) => {
    e.preventDefault();
    const inp = document.getElementById('new-table-label');
    try {
      await apiFetch('/tables', { method: 'POST', body: { label: inp.value.trim() } });
      inp.value = '';
      showToast('Table & QR code created', 'success');
      loadTables();
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  document.getElementById('close-qr-modal').onclick = () => {
    document.getElementById('qr-modal').classList.add('hidden');
    document.getElementById('qr-modal').classList.remove('flex');
  };
  document.getElementById('qr-download-png').onclick = () => {
    if (activeTable) downloadQrFile(activeTable._id, activeTable.label, 'png');
  };
  document.getElementById('qr-download-pdf').onclick = () => {
    if (activeTable) downloadQrFile(activeTable._id, activeTable.label, 'pdf');
  };

  window.HotelAdminAuth.ready.then((s) => s && loadTables());
})();

