(function () {
  const { apiFetch, getToken, clearToken } = window.HotelQR;

  function doLogout() {
    clearToken('admin');
    window.location.href = '/admin/login';
  }

  const desktopBtn = document.getElementById('admin-logout-btn');
  const mobileBtn = document.getElementById('admin-logout-mobile');
  if (desktopBtn) desktopBtn.onclick = doLogout;
  if (mobileBtn) mobileBtn.onclick = doLogout;

  window.HotelAdminAuth = {
    ready: (async function initAdminSession() {
      const token = getToken('admin');
      if (!token) {
        window.location.href = '/admin/login';
        return null;
      }
      try {
        const data = await apiFetch('/auth/me', { scope: 'admin' });
        if (!data.user || data.user.role === 'superadmin') {
          doLogout();
          return null;
        }
        const hotelEl = document.getElementById('sidebar-hotel-name');
        const metaEl = document.getElementById('sidebar-user-meta');
        if (hotelEl) hotelEl.textContent = data.hotel?.name || 'Hotel Portal';
        if (metaEl) metaEl.textContent = `${data.user.name} (${data.user.role})`;

        if (data.user.role === 'staff') {
          document.querySelectorAll('[data-admin-only]').forEach((el) => el.classList.add('hidden'));
        }
        return data;
      } catch {
        doLogout();
        return null;
      }
    })(),
  };
})();

