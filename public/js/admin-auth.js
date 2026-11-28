(function () {
  const { apiFetch, getToken, clearToken } = window.HotelQR;

  function doLogout() {
    clearToken('admin');
    window.location.href = '/login';
  }

  const desktopBtn = document.getElementById('admin-logout-btn');
  const mobileBtn = document.getElementById('admin-logout-mobile');
  if (desktopBtn) desktopBtn.onclick = doLogout;
  if (mobileBtn) mobileBtn.onclick = doLogout;

  window.HotelAdminAuth = {
    ready: (async function initAdminSession() {
      const token = getToken('admin');
      if (!token) {
        window.location.href = '/login';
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
          if (['kitchen', 'waiter'].includes(data.user.staffType)) {
            document
              .querySelectorAll('[data-hide-for-kitchen-waiter]')
              .forEach((el) => el.classList.add('hidden'));
          }
          // Hide nav links not in pagePermissions
          const perms = Array.isArray(data.user.pagePermissions) ? data.user.pagePermissions : [];
          document.querySelectorAll('[data-page]').forEach((el) => {
            if (!perms.includes(el.dataset.page)) el.classList.add('hidden');
          });
          // Redirect if current page is not permitted
          const currentPage = document.querySelector('[data-active-page]')?.dataset.activePage;
          if (currentPage && !perms.includes(currentPage)) {
            const first = perms[0];
            window.location.href = first ? `/admin/${first}` : '/login';
          }
        }
        return data;
      } catch {
        doLogout();
        return null;
      }
    })(),
  };
})();

