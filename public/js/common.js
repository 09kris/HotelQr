(function () {
  const ADMIN_TOKEN_KEY = 'hotelqr_admin_token';
  const SUPERADMIN_TOKEN_KEY = 'hotelqr_superadmin_token';

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const palette =
      type === 'success'
        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
        : type === 'error'
        ? 'bg-rose-50 border-rose-200 text-rose-900'
        : 'bg-slate-900 border-slate-700 text-white';

    const el = document.createElement('div');
    el.className = `pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm font-medium ${palette}`;
    el.innerHTML = `<span class="flex-1 leading-snug">${escapeHtml(message)}</span><button type="button" class="opacity-60 hover:opacity-100 font-bold">&times;</button>`;
    el.querySelector('button').onclick = () => el.remove();
    container.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }

  function confirmAction({ title = 'Confirm Action', message, confirmLabel = 'Delete' }) {
    return new Promise((resolve) => {
      const modal = document.getElementById('confirm-modal');
      const titleEl = document.getElementById('confirm-title');
      const msgEl = document.getElementById('confirm-message');
      const okBtn = document.getElementById('confirm-ok');
      const cancelBtn = document.getElementById('confirm-cancel');

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = confirmLabel;
      modal.classList.remove('hidden');
      modal.classList.add('flex');

      function cleanup(result) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        okBtn.onclick = null;
        cancelBtn.onclick = null;
        resolve(result);
      }

      okBtn.onclick = () => cleanup(true);
      cancelBtn.onclick = () => cleanup(false);
    });
  }

  function getToken(scope) {
    const isSuper = scope === 'superadmin' || window.location.pathname.startsWith('/superadmin');
    return localStorage.getItem(isSuper ? SUPERADMIN_TOKEN_KEY : ADMIN_TOKEN_KEY);
  }

  function setToken(scope, token) {
    localStorage.setItem(scope === 'superadmin' ? SUPERADMIN_TOKEN_KEY : ADMIN_TOKEN_KEY, token);
  }

  function clearToken(scope) {
    localStorage.removeItem(scope === 'superadmin' ? SUPERADMIN_TOKEN_KEY : ADMIN_TOKEN_KEY);
  }

  async function apiFetch(path, options = {}) {
    const scope = options.scope || (window.location.pathname.startsWith('/superadmin') ? 'superadmin' : 'admin');
    const token = options.public ? null : getToken(scope);
    const headers = { ...(options.headers || {}) };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(`/api${path}`, {
      method: options.method || 'GET',
      headers,
      body:
        options.body && !(options.body instanceof FormData) && typeof options.body !== 'string'
          ? JSON.stringify(options.body)
          : options.body,
    });

    if (res.status === 401 && !options.skipAuthRedirect) {
      if (window.location.pathname.startsWith('/superadmin')) {
        clearToken('superadmin');
        window.location.href = '/superadmin/login';
      } else if (window.location.pathname.startsWith('/admin')) {
        clearToken('admin');
        window.location.href = '/admin/login';
      }
      throw new Error('Authentication required');
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data.error || 'Request failed');
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    }

    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || 'Request failed');
    }
    return res;
  }

  function statusBadgeHtml(status) {
    const map = {
      Placed: 'bg-amber-100 text-amber-800 border-amber-200',
      Preparing: 'bg-sky-100 text-sky-800 border-sky-200',
      Ready: 'bg-violet-100 text-violet-800 border-violet-200',
      Served: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      Completed: 'bg-slate-200 text-slate-700 border-slate-300',
      pending: 'bg-amber-100 text-amber-800 border-amber-200',
      active: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      suspended: 'bg-rose-100 text-rose-800 border-rose-200',
      rejected: 'bg-slate-200 text-slate-700 border-slate-300',
    };
    const cls = map[status] || 'bg-slate-100 text-slate-700 border-slate-200';
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${cls}">${escapeHtml(status)}</span>`;
  }

  function vegBadgeHtml(isVeg) {
    return `<span class="veg-badge ${isVeg ? '' : 'nonveg'}" title="${
      isVeg ? 'Vegetarian' : 'Non-Vegetarian'
    }"><span></span></span>`;
  }

  window.HotelQR = {
    escapeHtml,
    showToast,
    confirmAction,
    getToken,
    setToken,
    clearToken,
    apiFetch,
    statusBadgeHtml,
    vegBadgeHtml,
  };
})();

