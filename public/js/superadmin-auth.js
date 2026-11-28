(function () {
  const { apiFetch, getToken, clearToken } = window.HotelQR;

  function doLogout() {
    clearToken('superadmin');
    window.location.href = '/superadmin/login';
  }

  const desktopBtn = document.getElementById('super-logout-btn');
  const mobileBtn = document.getElementById('super-logout-mobile');
  if (desktopBtn) desktopBtn.onclick = doLogout;
  if (mobileBtn) mobileBtn.onclick = doLogout;

  window.SuperAdminAuth = {
    ready: (async function initSuperSession() {
      const token = getToken('superadmin');
      if (!token) {
        window.location.href = '/superadmin/login';
        return null;
      }
      try {
        const data = await apiFetch('/auth/me', { scope: 'superadmin' });
        if (!data.user || data.user.role !== 'superadmin') {
          doLogout();
          return null;
        }
        const meta = document.getElementById('superadmin-meta');
        if (meta) meta.textContent = data.user.email;
        return data;
      } catch {
        doLogout();
        return null;
      }
    })(),
  };
})();

