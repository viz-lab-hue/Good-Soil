/* =====================================================
   GOOD SOIL — Accessible Interactive Core & Universal Cart
   Includes:
   - Universal persistent Shopping Cart with Accessible Drawer (ARIA compliant, keyboard trap, Escape key)
   - Real-time cart synchronization across all pages
   - Real kit images support
   - Mobile navigation drawer
   - Interactive Video Modal
   - Curriculum PDF Download Preview Modal
   - Batch auto-selection & booking scroll
   - Gallery interactive filtering
   - Accessible Toast Notifications
   ===================================================== */

(function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────
  // 0. CENTRAL LEAD CAPTURE (Async sync to /api/lead -> Google Sheets)
  // ─────────────────────────────────────────────────────────────
  const GOOGLE_SHEET_FALLBACK_URL = 'https://script.google.com/macros/s/AKfycbzGYNcsm0XNGDHyqojk1ZVC5zve9VR5cm3xlejo4gpMpb93Hop6_fTsvcHQuio2YHd7/exec';

  function sendLeadToBackend(leadData) {
    try {
      const payload = {
        ...leadData,
        pageUrl: window.location.href,
        submittedAt: new Date().toISOString()
      };

      // Attempt serverless /api/lead first
      fetch('/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(res => {
        if (!res.ok) throw new Error('API route returned status ' + res.status);
        return res.json();
      }).then(res => {
        console.log('Lead synced via /api/lead:', res);
      }).catch(err => {
        // Fallback: If /api/lead is not available (e.g. preview, localhost, or file://), send directly to Google Apps Script
        try {
          fetch(GOOGLE_SHEET_FALLBACK_URL, {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).then(() => {
            console.log('Lead synced directly to Google Sheet fallback');
          }).catch(e => {
            console.warn('Google Sheet fallback error:', e);
          });
        } catch (fbErr) { }
      });
    } catch (e) {
      console.warn('sendLeadToBackend error:', e);
    }
  }
  window.sendLeadToBackend = sendLeadToBackend;

  // ─────────────────────────────────────────────────────────────
  // 1. PERSISTENT CART STORE (localStorage)
  // ─────────────────────────────────────────────────────────────
  const CART_KEY = 'goodsoil_cart_v1';
  let lastFocusedElement = null;

  function getStoredCart() {
    try {
      const data = localStorage.getItem(CART_KEY);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      return [];
    }
  }

  function saveStoredCart(items) {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(items));
      const user = (typeof GoodSoilAuth !== 'undefined' && GoodSoilAuth.getUser) ? GoodSoilAuth.getUser() : null;
      if (user) {
        localStorage.setItem('goodsoil_user_cart_' + user.id, JSON.stringify(items));
      }
      window.dispatchEvent(new CustomEvent('goodsoil:cartupdated', { detail: { items } }));
    } catch (e) {
      console.warn('Could not save cart to localStorage', e);
    }
  }

  window.GoodSoilCart = {
    getItems: getStoredCart,
    addItem: function (item) {
      const items = getStoredCart();
      const existing = items.find(i => i.id === item.id || i.name === item.name);
      if (existing) {
        existing.qty = (existing.qty || 1) + 1;
      } else {
        items.push({
          id: item.id || ('kit_' + Date.now()),
          name: item.name,
          price: Number(item.price) || 0,
          img: item.img || 'images/stem-kits.jpg',
          cat: item.cat || 'STEM Kit',
          age: item.age || 'All ages',
          vendor: item.vendor || '',
          domain: item.domain || '',
          link: item.link || '',
          qty: 1
        });
      }
      saveStoredCart(items);
      showToast('🛒 Added "' + item.name + '" to your cart!');
      openCartDrawer();
    },
    addKitById: function (kitId) {
      const kits = window.GOOD_SOIL_KITS || [];
      const kit = kits.find(k => k.id === kitId);
      if (!kit) {
        showToast('Loading kit catalog, please try again...');
        return;
      }
      this.addItem({
        id: kit.id,
        name: kit.title,
        price: Number(kit.price) || 0,
        img: kit.img || 'images/stem-kits.jpg',
        cat: kit.cat || 'STEM Kit',
        age: kit.age || 'All ages',
        vendor: kit.vendor || '',
        domain: kit.domain || '',
        link: kit.link || ''
      });
    },
    updateQty: function (id, delta) {
      let items = getStoredCart();
      const target = items.find(i => i.id === id);
      if (target) {
        target.qty = (target.qty || 1) + delta;
        if (target.qty <= 0) {
          items = items.filter(i => i.id !== id);
        }
      }
      saveStoredCart(items);
    },
    removeItem: function (id) {
      let items = getStoredCart();
      const removed = items.find(i => i.id === id);
      items = items.filter(i => i.id !== id);
      saveStoredCart(items);
      if (removed) {
        showToast('Removed "' + removed.name + '" from cart');
      }
    },
    clearCart: function () {
      saveStoredCart([]);
      showToast('Cart has been cleared');
    },
    getCount: function () {
      return getStoredCart().reduce((sum, item) => sum + (item.qty || 1), 0);
    },
    getTotal: function () {
      return getStoredCart().reduce((sum, item) => sum + ((item.price || 0) * (item.qty || 1)), 0);
    }
  };

  // Helper for safe HTML escaping
  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ─────────────────────────────────────────────────────────────
  // 1b. USER AUTHENTICATION & ORDER TRACKER (GoodSoilAuth)
  // ─────────────────────────────────────────────────────────────
  const AUTH_KEY = 'goodsoil_auth_user_v1';
  const ORDERS_KEY = 'goodsoil_orders_v1';

  function getStoredUser() {
    try {
      const data = localStorage.getItem(AUTH_KEY);
      return data ? JSON.parse(data) : null;
    } catch (e) {
      return null;
    }
  }

  function saveStoredUser(user) {
    try {
      if (user) {
        localStorage.setItem(AUTH_KEY, JSON.stringify(user));
      } else {
        localStorage.removeItem(AUTH_KEY);
      }
      window.dispatchEvent(new CustomEvent('goodsoil:authchange', { detail: { user } }));
    } catch (e) {
      console.warn('Could not save auth user', e);
    }
  }

  window.GoodSoilAuth = {
    getUser: getStoredUser,
    isLoggedIn: function () {
      return Boolean(getStoredUser());
    },
    login: function (data) {
      let phone = (data.phone || '').trim().replace(/\s+/g, ' ');
      let email = (data.email || '').trim().toLowerCase();
      let name = (data.name || '').trim();

      if (!phone && !email) {
        showToast('⚠️ Please enter your phone number or email.');
        return false;
      }

      if (phone && !phone.startsWith('+')) {
        const digits = phone.replace(/\D/g, '');
        if (digits.length === 10) {
          phone = '+91 ' + digits.slice(0, 5) + ' ' + digits.slice(5);
        }
      }

      const id = 'usr_' + (phone ? phone.replace(/\D/g, '') : email.replace(/[^a-z0-9]/g, ''));
      if (!name) {
        name = phone ? ('Parent (' + phone.slice(-4) + ')') : email.split('@')[0];
      }

      const user = {
        id: id,
        name: name,
        phone: phone,
        email: email,
        method: phone ? 'phone' : 'email',
        loggedInAt: new Date().toISOString()
      };

      saveStoredUser(user);

      // Restore / merge user's saved cart
      try {
        const userCartKey = 'goodsoil_user_cart_' + user.id;
        const savedItems = JSON.parse(localStorage.getItem(userCartKey) || '[]');
        if (savedItems.length > 0) {
          const active = GoodSoilCart.getItems();
          savedItems.forEach(si => {
            const match = active.find(i => i.id === si.id || i.name === si.name);
            if (!match) active.push(si);
          });
          saveStoredCart(active);
        } else {
          localStorage.setItem(userCartKey, JSON.stringify(GoodSoilCart.getItems()));
        }
      } catch (err) { }

      updateAuthUI();
      showToast('🎉 Welcome, ' + user.name + '! Cart synced.');
      closeAuthModal();
      return true;
    },
    logout: function () {
      const user = getStoredUser();
      if (user) {
        try {
          localStorage.setItem('goodsoil_user_cart_' + user.id, JSON.stringify(GoodSoilCart.getItems()));
        } catch (e) { }
      }
      saveStoredUser(null);
      updateAuthUI();
      showToast('👋 You have been logged out. Your cart is saved.');
      closeAuthModal();
    },
    saveOrder: function (orderData) {
      try {
        const orders = JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');
        const user = getStoredUser();
        const order = {
          id: 'GS-' + Math.floor(100000 + Math.random() * 900000),
          date: new Date().toISOString(),
          user: user ? { name: user.name, phone: user.phone, email: user.email } : null,
          items: orderData.items || [],
          total: orderData.total || 0,
          method: orderData.method || 'WhatsApp Order',
          status: 'Confirmed'
        };
        orders.unshift(order);
        localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
        return order;
      } catch (e) {
        return null;
      }
    },
    getOrders: function () {
      try {
        const orders = JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]');
        const user = getStoredUser();
        if (!user) return orders.slice(0, 5);
        return orders.filter(o => {
          if (!o.user) return false;
          return (user.phone && o.user.phone === user.phone) || (user.email && o.user.email === user.email);
        });
      } catch (e) {
        return [];
      }
    }
  };

  // ─────────────────────────────────────────────────────────────
  // AUTH MODAL COMPONENT (Sign in / Account)
  // ─────────────────────────────────────────────────────────────
  function injectAuthModalHTML() {
    if (document.getElementById('auth-modal-container')) return;

    const modalHTML = `
      <div id="auth-modal-container" style="display: none; position: fixed; inset: 0; z-index: 10001; font-family: 'DM Sans', sans-serif;">
        <div id="auth-backdrop" onclick="closeAuthModal()" style="position: absolute; inset: 0; background: rgba(28,27,24,0.65); backdrop-filter: blur(4px); opacity: 0; transition: opacity 0.25s ease;"></div>
        <div id="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title" style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) scale(0.95); width: 92%; max-width: 480px; max-height: 90vh; overflow-y: auto; background: #FFFFFF; border-radius: 28px; box-shadow: 0 20px 50px rgba(0,0,0,0.3); opacity: 0; transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1); padding: 28px 24px; box-sizing: border-box;">
          <div class="mobile-sheet-handle" style="width: 42px; height: 5px; background: #DAD7CE; border-radius: 999px; margin: 0 auto 14px; display: none;"></div>
          <div id="auth-modal-content"></div>
        </div>
      </div>
    `;

    const div = document.createElement('div');
    div.innerHTML = modalHTML;
    document.body.appendChild(div.firstElementChild);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isAuthModalOpen()) {
        closeAuthModal();
      }
    });
  }

  function isAuthModalOpen() {
    const container = document.getElementById('auth-modal-container');
    return container && container.style.display !== 'none';
  }

  function openAuthModal() {
    injectAuthModalHTML();
    renderAuthModal();
    const container = document.getElementById('auth-modal-container');
    const backdrop = document.getElementById('auth-backdrop');
    const dialog = document.getElementById('auth-dialog');
    if (!container || !backdrop || !dialog) return;

    container.style.display = 'block';
    document.body.style.overflow = 'hidden';
    const isMobile = window.innerWidth <= 768;
    requestAnimationFrame(() => {
      backdrop.style.opacity = '1';
      dialog.style.opacity = '1';
      dialog.classList.add('gs-sheet-open');
      dialog.style.transform = isMobile ? 'translateY(0)' : 'translate(-50%, -50%) scale(1)';
    });
  }

  function closeAuthModal() {
    const container = document.getElementById('auth-modal-container');
    const backdrop = document.getElementById('auth-backdrop');
    const dialog = document.getElementById('auth-dialog');
    if (!container || !backdrop || !dialog) return;

    const isMobile = window.innerWidth <= 768;
    backdrop.style.opacity = '0';
    dialog.style.opacity = '0';
    dialog.classList.remove('gs-sheet-open');
    dialog.style.transform = isMobile ? 'translateY(100%)' : 'translate(-50%, -50%) scale(0.95)';
    setTimeout(() => {
      container.style.display = 'none';
      document.body.style.overflow = '';
    }, 250);
  }

  window.openAuthModal = openAuthModal;
  window.closeAuthModal = closeAuthModal;

  function renderAuthModal() {
    const content = document.getElementById('auth-modal-content');
    if (!content) return;

    const user = GoodSoilAuth.getUser();
    if (user) {
      const orders = GoodSoilAuth.getOrders();
      const cartCount = GoodSoilCart.getCount();
      const cartTotal = GoodSoilCart.getTotal();

      content.innerHTML = `
        <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 20px;">
          <div>
            <div style="display: inline-flex; align-items: center; gap: 6px; background: #EBF5EF; color: #1F6B44; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; padding: 4px 10px; border-radius: 999px; margin-bottom: 8px;">
              <span style="width: 6px; height: 6px; border-radius: 50%; background: #1F6B44;"></span> Active Session
            </div>
            <h2 id="auth-modal-title" style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-size: 24px; font-weight: 800; color: #1C1B18;">
              ${escapeHtml(user.name)}
            </h2>
            <div style="font-size: 14px; color: #55524A; margin-top: 2px;">
              ${user.phone ? '📱 ' + escapeHtml(user.phone) : ''}
              ${user.phone && user.email ? ' · ' : ''}
              ${user.email ? '✉️ ' + escapeHtml(user.email) : ''}
            </div>
          </div>
          <button type="button" onclick="closeAuthModal()" aria-label="Close" style="width: 36px; height: 36px; border-radius: 50%; border: 1px solid #ECEAE3; background: #FFFFFF; font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center; color: #55524A;">&times;</button>
        </div>

        <div style="background: #F8FAF7; border: 1px solid #E1E8DE; border-radius: 18px; padding: 16px; margin-bottom: 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
          <div>
            <div style="font-weight: 800; font-size: 15px; color: #1C1B18;">🛒 Saved Kit Cart</div>
            <div style="font-size: 13px; color: #55524A;">${cartCount} ${cartCount === 1 ? 'item' : 'items'} · ₹${cartTotal.toLocaleString('en-IN')}</div>
          </div>
          <button type="button" onclick="closeAuthModal(); openCartDrawer();" style="background: #1F6B44; color: #FFFFFF; border: 0; font-weight: 700; font-size: 13px; padding: 8px 16px; border-radius: 999px; cursor: pointer;">
            View Cart &rarr;
          </button>
        </div>

        <div style="margin-bottom: 20px;">
          <div style="font-weight: 800; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #8A4B2A; margin-bottom: 10px;">
            Your Orders &amp; Registrations
          </div>
          ${orders.length === 0 ? `
            <div style="text-align: center; padding: 24px 12px; background: #FAF9F5; border-radius: 16px; border: 1px dashed #DAD7CE;">
              <span style="font-size: 28px; display: block; margin-bottom: 6px;">📦</span>
              <p style="margin: 0; font-size: 14px; color: #55524A; font-weight: 600;">No past kit orders yet.</p>
              <p style="margin: 4px 0 12px; font-size: 12px; color: #8E8A7F;">Explore our workshop curriculum or class batches to get started.</p>
              <a href="classes.html" onclick="closeAuthModal()" style="display: inline-block; background: #1C1B18; color: #FFFFFF; font-size: 12px; font-weight: 700; padding: 6px 14px; border-radius: 999px; text-decoration: none;">Browse Classes &rarr;</a>
            </div>
          ` : `
            <div style="display: flex; flex-direction: column; gap: 8px; max-height: 200px; overflow-y: auto;">
              ${orders.map(o => `
                <div style="background: #FAF9F5; border: 1px solid #ECEAE3; border-radius: 14px; padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px;">
                  <div>
                    <div style="font-weight: 800; color: #1C1B18;">${o.id} · <span style="color: #1F6B44;">₹${(o.total || 0).toLocaleString('en-IN')}</span></div>
                    <div style="font-size: 11px; color: #8E8A7F;">${new Date(o.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · ${(o.items || []).length} items</div>
                  </div>
                  <span style="background: #EBF5EF; color: #1F6B44; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px;">${o.method || 'WhatsApp'}</span>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div style="border-top: 1px solid #ECEAE3; padding-top: 16px; display: flex; justify-content: space-between; align-items: center;">
          <button type="button" onclick="GoodSoilAuth.logout()" style="background: none; border: 0; color: #C0392B; font-weight: 700; font-size: 13px; cursor: pointer; text-decoration: underline;">
            Log out
          </button>
          <button type="button" onclick="closeAuthModal()" style="background: #ECEAE3; border: 0; color: #1C1B18; font-weight: 700; font-size: 13px; padding: 8px 18px; border-radius: 999px; cursor: pointer;">
            Close
          </button>
        </div>
      `;
    } else {
      content.innerHTML = `
        <div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 16px;">
          <div>
            <div style="display: inline-flex; align-items: center; gap: 6px; background: #FFF4D6; color: #8A4B2A; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; padding: 4px 10px; border-radius: 999px; margin-bottom: 8px;">
              Good Soil Makers Account
            </div>
            <h2 id="auth-modal-title" style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-size: 26px; font-weight: 800; letter-spacing: -0.02em; color: #1C1B18;">
              Sign in to save your cart
            </h2>
            <p style="margin: 4px 0 0; font-size: 14px; color: #55524A; line-height: 1.45;">
              Keep your selected kits safe, track workshop batches, and speed up WhatsApp ordering.
            </p>
          </div>
          <button type="button" onclick="closeAuthModal()" aria-label="Close" style="width: 36px; height: 36px; border-radius: 50%; border: 1px solid #ECEAE3; background: #FFFFFF; font-size: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center; color: #55524A;">&times;</button>
        </div>

        <div style="display: flex; background: #F2F5EF; border-radius: 999px; padding: 4px; gap: 4px; margin-bottom: 18px;">
          <button type="button" id="tab-auth-phone" onclick="switchAuthTab('phone')" style="flex: 1; min-height: 38px; border-radius: 999px; border: 0; background: #1F6B44; color: #FFFFFF; font-weight: 700; font-size: 13px; cursor: pointer; transition: all 0.2s;">
            📱 Phone / WhatsApp
          </button>
          <button type="button" id="tab-auth-email" onclick="switchAuthTab('email')" style="flex: 1; min-height: 38px; border-radius: 999px; border: 0; background: transparent; color: #55524A; font-weight: 700; font-size: 13px; cursor: pointer; transition: all 0.2s;">
            ✉️ Email
          </button>
        </div>

        <form id="form-auth-phone" onsubmit="handleAuthSubmit(event, 'phone')" style="display: flex; flex-direction: column; gap: 14px;">
          <div style="display: flex; flex-direction: column; gap: 5px;">
            <label for="auth-phone-input" style="font-size: 13px; font-weight: 700; color: #1C1B18;">WhatsApp / Mobile Number *</label>
            <div style="display: flex; gap: 8px;">
              <span style="min-height: 46px; padding: 0 12px; background: #FAF9F5; border: 1.5px solid #DAD7CE; border-radius: 12px; display: flex; align-items: center; font-size: 14px; font-weight: 700; color: #55524A;">+91</span>
              <input type="tel" id="auth-phone-input" name="phone" placeholder="91870 32123" pattern="[0-9\\s]{10,13}" required style="flex: 1; min-height: 46px; border-radius: 12px; border: 1.5px solid #DAD7CE; padding: 0 14px; font: 15px 'DM Sans', sans-serif;">
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: 5px;">
            <label for="auth-name-input-phone" style="font-size: 13px; font-weight: 700; color: #1C1B18;">Parent / Maker Name (optional)</label>
            <input type="text" id="auth-name-input-phone" name="name" placeholder="e.g. Vikram Singh" style="min-height: 46px; border-radius: 12px; border: 1.5px solid #DAD7CE; padding: 0 14px; font: 14px 'DM Sans', sans-serif;">
          </div>

          <button type="submit" style="min-height: 48px; border-radius: 999px; border: 0; background: #1F6B44; color: #FFFFFF; font-weight: 800; font-size: 15px; cursor: pointer; box-shadow: 0 4px 14px rgba(31,107,68,0.25); display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 4px;">
            <span>Save Cart &amp; Continue &rarr;</span>
          </button>
        </form>

        <form id="form-auth-email" onsubmit="handleAuthSubmit(event, 'email')" style="display: none; flex-direction: column; gap: 14px;">
          <div style="display: flex; flex-direction: column; gap: 5px;">
            <label for="auth-email-input" style="font-size: 13px; font-weight: 700; color: #1C1B18;">Email Address *</label>
            <input type="email" id="auth-email-input" name="email" placeholder="parent@example.com" required style="min-height: 46px; border-radius: 12px; border: 1.5px solid #DAD7CE; padding: 0 14px; font: 14px 'DM Sans', sans-serif;">
          </div>

          <div style="display: flex; flex-direction: column; gap: 5px;">
            <label for="auth-name-input-email" style="font-size: 13px; font-weight: 700; color: #1C1B18;">Parent / Maker Name (optional)</label>
            <input type="text" id="auth-name-input-email" name="name" placeholder="e.g. Vikram Singh" style="min-height: 46px; border-radius: 12px; border: 1.5px solid #DAD7CE; padding: 0 14px; font: 14px 'DM Sans', sans-serif;">
          </div>

          <button type="submit" style="min-height: 48px; border-radius: 999px; border: 0; background: #1F6B44; color: #FFFFFF; font-weight: 800; font-size: 15px; cursor: pointer; box-shadow: 0 4px 14px rgba(31,107,68,0.25); display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 4px;">
            <span>Save Cart &amp; Continue &rarr;</span>
          </button>
        </form>

        <div style="margin-top: 20px; border-top: 1px solid #ECEAE3; padding-top: 16px; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 12px; color: #55524A;">
          <div style="display: flex; align-items: center; gap: 6px;">
            <span>💾</span> <span>Sync across devices</span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px;">
            <span>⚡</span> <span>1-click WhatsApp order</span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px;">
            <span>📦</span> <span>Track kit dispatch</span>
          </div>
          <div style="display: flex; align-items: center; gap: 6px;">
            <span>🛡️</span> <span>No passwords needed</span>
          </div>
        </div>
      `;
    }
  }

  window.switchAuthTab = function (tab) {
    const phoneForm = document.getElementById('form-auth-phone');
    const emailForm = document.getElementById('form-auth-email');
    const phoneTab = document.getElementById('tab-auth-phone');
    const emailTab = document.getElementById('tab-auth-email');

    if (tab === 'phone') {
      if (phoneForm) phoneForm.style.display = 'flex';
      if (emailForm) emailForm.style.display = 'none';
      if (phoneTab) { phoneTab.style.background = '#1F6B44'; phoneTab.style.color = '#FFFFFF'; }
      if (emailTab) { emailTab.style.background = 'transparent'; emailTab.style.color = '#55524A'; }
    } else {
      if (phoneForm) phoneForm.style.display = 'none';
      if (emailForm) emailForm.style.display = 'flex';
      if (emailTab) { emailTab.style.background = '#1F6B44'; emailTab.style.color = '#FFFFFF'; }
      if (phoneTab) { phoneTab.style.background = 'transparent'; phoneTab.style.color = '#55524A'; }
    }
  };

  window.handleAuthSubmit = function (e, method) {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    const phone = fd.get('phone');
    const email = fd.get('email');
    const name = fd.get('name');

    GoodSoilAuth.login({
      phone: phone,
      email: email,
      name: name,
      method: method
    });
  };

  function updateAuthUI() {
    const user = GoodSoilAuth.getUser();

    document.querySelectorAll('.nav-auth-btn, #nav-auth-btn').forEach(btn => {
      if (user) {
        btn.setAttribute('aria-label', 'My Account (' + (user.name || user.phone) + ')');
        btn.innerHTML = `
          <span style="font-size: 15px;">👤</span>
          <span class="auth-btn-label" style="max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(user.name.split(' ')[0] || user.phone)}</span>
        `;
        btn.style.background = '#F2F5EF';
        btn.style.borderColor = '#CFD9CD';
        btn.style.color = '#1F6B44';
      } else {
        btn.setAttribute('aria-label', 'Sign in to save cart');
        btn.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
          <span class="auth-btn-label">Log in</span>
        `;
        btn.style.background = '#FFFFFF';
        btn.style.borderColor = '#DAD7CE';
        btn.style.color = '#1C1B18';
      }
    });

    if (isCartDrawerOpen()) {
      renderCartDrawer();
    }

    updateMobileMenuAccount();
  }

  function ensureNavAuthBtn() {
    if (document.getElementById('nav-auth-btn')) {
      updateAuthUI();
      return;
    }

    const cartBtn = document.querySelector('button[onclick*="openCartDrawer"], button[aria-label="Open cart"]');
    if (!cartBtn || !cartBtn.parentElement) return;

    const authBtn = document.createElement('button');
    authBtn.type = 'button';
    authBtn.id = 'nav-auth-btn';
    authBtn.className = 'nav-auth-btn';
    authBtn.onclick = function () { openAuthModal(); };
    authBtn.setAttribute('style', "height: 44px; padding: 0 16px; border-radius: 999px; border: 1px solid #DAD7CE; display: inline-flex; align-items: center; gap: 8px; color: #1C1B18; background: #FFFFFF; cursor: pointer; font-family: 'DM Sans', sans-serif; font-weight: 700; font-size: 14px; transition: all 0.2s;");

    cartBtn.parentElement.insertBefore(authBtn, cartBtn.nextSibling);
    updateAuthUI();
  }

  // ─────────────────────────────────────────────────────────────
  // 2. ACCESSIBLE CART DRAWER, PERSISTENT COUPONS & BREAKING NEWS
  // ─────────────────────────────────────────────────────────────
  const COUPON_KEY = 'goodsoil_active_coupon_v1';
  const BUY_INTENT_KEY = 'goodsoil_buy_intent_v1';
  const CART_PHONE_KEY = 'goodsoil_last_phone_v1';

  const GSM_COUPONS = {
    GOODSOIL10: { code: 'GOODSOIL10', pct: 10, mode: 'now', label: '10% Instant Off Active' },
    NEWYEAR15: { code: 'NEWYEAR15', pct: 15, mode: 'wait', label: '15% New Year Pass Reserved' }
  };

  function getSavedCouponCode() {
    try {
      const c = (localStorage.getItem(COUPON_KEY) || '').toUpperCase();
      return GSM_COUPONS[c] ? c : '';
    } catch (e) { return ''; }
  }

  function getSavedBuyIntent() {
    try {
      const v = localStorage.getItem(BUY_INTENT_KEY);
      return v === 'wait' ? 'wait' : 'now';
    } catch (e) { return 'now'; }
  }

  let activeCouponCode = getSavedCouponCode();
  let discountPercent = activeCouponCode ? GSM_COUPONS[activeCouponCode].pct : 0;
  let cartBuyIntent = getSavedBuyIntent();

  function setStoredCoupon(code, notifyToast = false) {
    const clean = (code || '').trim().toUpperCase();
    if (!clean) {
      activeCouponCode = '';
      discountPercent = 0;
      try { localStorage.removeItem(COUPON_KEY); } catch (e) { }
    } else if (GSM_COUPONS[clean]) {
      activeCouponCode = clean;
      discountPercent = GSM_COUPONS[clean].pct;
      if (clean === 'NEWYEAR15') cartBuyIntent = 'wait';
      else if (clean === 'GOODSOIL10' && cartBuyIntent === 'wait') cartBuyIntent = 'now';
      try {
        localStorage.setItem(COUPON_KEY, clean);
        localStorage.setItem(BUY_INTENT_KEY, cartBuyIntent);
      } catch (e) { }
      if (notifyToast) {
        showToast(clean === 'NEWYEAR15'
          ? '🎉 NEWYEAR15 (15% New Year Offer) reserved across your browsing & cart!'
          : '🎟️ GOODSOIL10 (10% OFF) activated across browsing & checkout!');
      }
    } else {
      return false;
    }
    updateCouponUI();
    if (isCartDrawerOpen()) renderCartDrawer();
    return true;
  }

  window.activateSiteCoupon = function (code, openCartIfItems = false) {
    setStoredCoupon(code, true);
    if (openCartIfItems && GoodSoilCart.getCount() > 0) {
      openCartDrawer();
    }
  };

  window.setBuyIntent = function (intent) {
    cartBuyIntent = intent === 'wait' ? 'wait' : 'now';
    try { localStorage.setItem(BUY_INTENT_KEY, cartBuyIntent); } catch (e) { }
    if (cartBuyIntent === 'wait' && (!activeCouponCode || activeCouponCode === 'GOODSOIL10')) {
      setStoredCoupon('NEWYEAR15', false);
    } else if (cartBuyIntent === 'now' && activeCouponCode === 'NEWYEAR15') {
      setStoredCoupon('GOODSOIL10', false);
    }
    renderCartDrawer();
  };

  function updateCouponUI() {
    // Coupon state syncs cleanly inside cart drawer & checkout via activeCouponCode
  }

  function injectBreakingNewsBanner() {
    if (document.getElementById('gsm-breaking-news')) {
      updateCouponUI();
      return;
    }
    const bar = document.createElement('div');
    bar.id = 'gsm-breaking-news';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'New Year Discount Breaking News and Coupons');
    bar.innerHTML = `
      <div class="gsm-bn-inner">
        <span class="gsm-bn-tag"><span class="gsm-bn-dot"></span><span class="gsm-bn-tag-txt">BREAKING NEWS</span></span>
        <div class="gsm-bn-marquee-wrap">
          <div class="gsm-bn-marquee-track">
            <span>🎉 NEW YEAR DISCOUNT COMING SOON &mdash; <strong>15% OFF</strong> STEM Kits &amp; Batches with code <strong class="gsm-bn-code">NEWYEAR15</strong> &nbsp;&bull;&nbsp; Buying today? Use <strong class="gsm-bn-code">GOODSOIL10</strong> inside Cart for <strong>10% OFF</strong> or reserve New Year pricing via WhatsApp!</span>
            <span aria-hidden="true">🎉 NEW YEAR DISCOUNT COMING SOON &mdash; <strong>15% OFF</strong> STEM Kits &amp; Batches with code <strong class="gsm-bn-code">NEWYEAR15</strong> &nbsp;&bull;&nbsp; Buying today? Use <strong class="gsm-bn-code">GOODSOIL10</strong> inside Cart for <strong>10% OFF</strong> or reserve New Year pricing via WhatsApp!</span>
          </div>
        </div>
      </div>
    `;
    const body = document.body;
    if (body) {
      body.insertBefore(bar, body.firstChild);
    }
    updateCouponUI();
  }

  function injectCartDrawerHTML() {
    if (document.getElementById('cart-drawer-container')) return;

    const drawerHTML = `
      <div id="cart-drawer-container" style="display: none; position: fixed; inset: 0; z-index: 10000;">
        <!-- Backdrop -->
        <div id="cart-backdrop" onclick="closeCartDrawer()" style="position: absolute; inset: 0; background: rgba(28,27,24,0.65); backdrop-filter: blur(4px); opacity: 0; transition: opacity 0.3s ease;"></div>
        
        <!-- Drawer Dialog -->
        <aside id="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-heading" style="position: absolute; top: 0; right: 0; bottom: 0; width: 100%; max-width: 450px; background: #FFFFFF; box-shadow: -10px 0 40px rgba(0,0,0,0.25); display: flex; flex-direction: column; transform: translateX(100%); transition: transform 0.32s cubic-bezier(0.16, 1, 0.3, 1); font-family: 'DM Sans', sans-serif;">
          <div class="mobile-sheet-handle" style="width: 42px; height: 5px; background: #DAD7CE; border-radius: 999px; margin: 10px auto 4px; display: none;"></div>
          <!-- Header -->
          <div class="gsm-cart-sec" style="padding: 16px 20px; border-bottom: 1px solid #ECEAE3; display: flex; align-items: center; justify-content: space-between; background: #FAF9F5; flex-shrink: 0; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#1F6B44" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink: 0;"><path d="M5 7h14l-1.5 10.5a2 2 0 0 1-2 1.5h-7a2 2 0 0 1-2-1.5Z"></path><path d="M9 7a3 3 0 0 1 6 0"></path></svg>
              <h2 id="cart-heading" style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-size: 20px; font-weight: 800; color: #1C1B18;">Your Kit Cart</h2>
              <span id="cart-drawer-badge" style="background: #F5B82E; color: #1C1B18; font-weight: 800; font-size: 12.5px; padding: 2px 9px; border-radius: 999px;">0</span>
            </div>
            <button type="button" id="cart-close-btn" onclick="closeCartDrawer()" aria-label="Close shopping cart" style="width: 36px; height: 36px; border-radius: 50%; border: 1px solid #DAD7CE; background: #FFFFFF; display: flex; align-items: center; justify-content: center; cursor: pointer; color: #1C1B18; font-size: 20px; flex-shrink: 0; transition: all 0.15s;">
              &times;
            </button>
          </div>

          <!-- New Year Sale Alert Notice -->
          <div id="cart-shipping-banner" class="gsm-cart-sec" style="background: #E7EDE3; color: #174F33; font-size: 12px; font-weight: 700; padding: 8px 20px; display: flex; align-items: center; gap: 8px; flex-shrink: 0; min-width: 0;">
            <span style="flex-shrink: 0;">🎉</span>
            <span id="shipping-banner-text" style="min-width: 0; line-height: 1.3;">New Year 15% Discount coming soon &middot; Use GOODSOIL10 for 10% OFF now!</span>
          </div>

          <!-- Auth Status Banner -->
          <div id="cart-auth-banner" style="flex-shrink: 0; min-width: 0;"></div>

          <!-- Items List Container -->
          <div id="cart-items-list" class="gsm-cart-sec" style="flex: 1 1 auto; min-height: 100px; overflow-y: auto; overflow-x: hidden; padding: 14px 20px; display: flex; flex-direction: column; gap: 10px; min-width: 0;">
            <!-- Rendered by renderCartDrawer() -->
          </div>

          <!-- Footer Checkout / Total Area -->
          <div id="cart-footer" class="gsm-cart-sec" style="padding: 14px 20px 18px; border-top: 1px solid #ECEAE3; background: #FAF9F5; display: flex; flex-direction: column; gap: 10px; flex-shrink: 0; max-height: 62vh; overflow-y: auto; overflow-x: hidden; min-width: 0;">
            
            <!-- Coupon Code Row -->
            <div style="display: flex; flex-direction: column; gap: 5px; width: 100%; min-width: 0;">
              <div style="display: flex; gap: 6px; width: 100%; min-width: 0;">
                <input type="text" id="promo-input" placeholder="Code: GOODSOIL10 / NEWYEAR15" aria-label="Promo Code" style="flex: 1 1 0%; width: 0; min-width: 0; min-height: 38px; padding: 0 10px; border-radius: 10px; border: 1px solid #DAD7CE; font: 13px 'DM Sans', sans-serif; background: #FFFFFF; text-transform: uppercase;">
                <button type="button" onclick="applyPromoCode()" style="flex-shrink: 0; min-height: 38px; padding: 0 14px; border-radius: 10px; border: 0; background: #1C1B18; color: #FFFFFF; font-weight: 700; font-size: 12.5px; cursor: pointer;">Apply</button>
              </div>
              <div style="display: flex; flex-wrap: wrap; gap: 5px; width: 100%; min-width: 0;">
                <button type="button" onclick="activateSiteCoupon('GOODSOIL10')" style="font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px; border: 1px solid #C5DFD0; background: #EBF5EF; color: #1F6B44; cursor: pointer;">+ GOODSOIL10 (10%)</button>
                <button type="button" onclick="activateSiteCoupon('NEWYEAR15')" style="font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px; border: 1px solid #EADBBA; background: #FFF4D6; color: #8A4B2A; cursor: pointer;">🎉 NEWYEAR15 (15% Soon)</button>
              </div>
              <div id="promo-status" style="font-size: 11.5px; font-weight: 700; display: none; line-height: 1.3;"></div>
            </div>

            <!-- Pricing Breakdown -->
            <div style="display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #55524A; width: 100%; min-width: 0;">
              <div style="display: flex; justify-content: space-between; gap: 8px;">
                <span>Subtotal</span>
                <span id="cart-subtotal-val" style="font-weight: 700; color: #1C1B18; flex-shrink: 0;">₹0</span>
              </div>
              <div id="cart-discount-row" style="display: none; justify-content: space-between; gap: 8px; color: #1F6B44; font-weight: 700;">
                <span id="cart-discount-label">Discount</span>
                <span id="cart-discount-val" style="flex-shrink: 0;">-₹0</span>
              </div>
              <div style="display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid #ECEAE3; padding-top: 6px; font-size: 15.5px; font-weight: 800; color: #1C1B18;">
                <span id="cart-total-label">Total Estimate</span>
                <span id="cart-total-val" style="font-family: 'Bricolage Grotesque', sans-serif; font-size: 19px; color: #1F6B44; flex-shrink: 0;">₹0</span>
              </div>
            </div>

            <!-- Buying Choice (Buy Now vs Wait for New Year Discount) + Contact Capture -->
            <div id="cart-intent-box" style="background: #FFFFFF; border: 1.5px solid #E2E0D8; border-radius: 14px; padding: 10px; display: flex; flex-direction: column; gap: 7px; width: 100%; min-width: 0;">
              <div style="font-size: 10.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #8A4B2A;">Proceed on WhatsApp:</div>
              <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; width: 100%; min-width: 0;">
                <button type="button" id="btn-intent-now" onclick="setBuyIntent('now')" style="min-height: 36px; padding: 4px 6px; border-radius: 9px; border: 1.5px solid #1F6B44; background: #1F6B44; color: #FFFFFF; font: 800 11.5px 'DM Sans', sans-serif; cursor: pointer; line-height: 1.15;">⚡ Buy Now</button>
                <button type="button" id="btn-intent-wait" onclick="setBuyIntent('wait')" style="min-height: 36px; padding: 4px 6px; border-radius: 9px; border: 1.5px solid #DAD7CE; background: #FAF9F5; color: #1C1B18; font: 800 11.5px 'DM Sans', sans-serif; cursor: pointer; line-height: 1.15;">🎉 Wait for Discount</button>
              </div>
              <input type="tel" id="cart-contact-phone" required placeholder="WhatsApp / Contact No. * (+91 98...)" aria-label="Contact Phone Number" style="width: 100%; min-width: 0; min-height: 38px; border-radius: 9px; border: 1.5px solid #DAD7CE; padding: 0 10px; font: 13.5px 'DM Sans', sans-serif; background: #FAF9F5; color: #1C1B18; box-sizing: border-box;">
              <input type="text" id="cart-contact-msg" placeholder="Message (child's age, city, or question)" aria-label="Message for Good Soil Makers" style="width: 100%; min-width: 0; min-height: 36px; border-radius: 9px; border: 1px solid #DAD7CE; padding: 0 10px; font: 13px 'DM Sans', sans-serif; background: #FAF9F5; color: #1C1B18; box-sizing: border-box;">
            </div>

            <!-- Order via WhatsApp Action Button -->
            <button type="button" id="btn-checkout-whatsapp" onclick="checkoutViaWhatsApp()" style="width: 100%; min-height: 44px; border-radius: 999px; border: 0; background: #25D366; color: #FFFFFF; font-weight: 800; font-size: 14px; display: flex; align-items: center; justify-content: center; gap: 7px; cursor: pointer; box-shadow: 0 4px 14px rgba(37,211,102,0.35); transition: transform 0.15s ease;">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="flex-shrink: 0;"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm5.78 14.16c-.24.68-1.39 1.3-1.92 1.38-.49.08-1.12.11-3.23-.76-2.69-1.11-4.43-3.85-4.57-4.03-.13-.19-1.11-1.48-1.11-2.82 0-1.34.7-2 1-2.28.24-.24.52-.3.7-.3.17 0 .35 0 .5.01.16.01.37-.06.58.44.22.52.75 1.83.82 1.97.07.14.11.31.02.49-.09.18-.14.29-.27.45-.14.16-.29.35-.41.48-.14.14-.28.29-.12.57.16.28.71 1.17 1.52 1.89 1.05.93 1.93 1.22 2.21 1.36.28.14.44.12.6-.07.17-.19.71-.83.9-1.11.19-.28.38-.23.64-.14.26.1 1.65.78 1.93.92.28.14.47.21.54.33.07.12.07.7-.17 1.38z"/></svg>
              <span id="btn-checkout-wa-label">Buy Now via WhatsApp &rarr;</span>
            </button>

            <!-- Institutional Invoice / Clear Cart options -->
            <div style="display: flex; justify-content: space-between; align-items: center; font-size: 12px; width: 100%;">
              <a href="classes.html#book" onclick="closeCartDrawer()" style="color: #55524A; text-decoration: underline; font-weight: 500;">Need school quote?</a>
              <button type="button" onclick="GoodSoilCart.clearCart()" style="background: none; border: 0; color: #8A4B2A; cursor: pointer; font-weight: 700; text-decoration: underline;">Clear cart</button>
            </div>
          </div>
        </aside>
      </div>
    `;

    const div = document.createElement('div');
    div.innerHTML = drawerHTML;
    document.body.appendChild(div.firstElementChild);

    // Setup Escape key listener
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isCartDrawerOpen()) {
        closeCartDrawer();
      }
    });
  }

  function isCartDrawerOpen() {
    const container = document.getElementById('cart-drawer-container');
    return container && container.style.display !== 'none';
  }

  function openCartDrawer(triggerElement) {
    injectCartDrawerHTML();
    lastFocusedElement = triggerElement || document.activeElement;

    const container = document.getElementById('cart-drawer-container');
    const backdrop = document.getElementById('cart-backdrop');
    const drawer = document.getElementById('cart-drawer');

    renderCartDrawer();

    container.style.display = 'block';
    document.body.style.overflow = 'hidden';

    // Animation frame
    const isMobile = window.innerWidth <= 768;
    requestAnimationFrame(() => {
      backdrop.style.opacity = '1';
      drawer.classList.add('gs-sheet-open');
      drawer.style.transform = isMobile ? 'translateY(0)' : 'translateX(0)';
      const closeBtn = document.getElementById('cart-close-btn');
      if (closeBtn) closeBtn.focus();
    });
  }

  function closeCartDrawer() {
    const container = document.getElementById('cart-drawer-container');
    const backdrop = document.getElementById('cart-backdrop');
    const drawer = document.getElementById('cart-drawer');

    if (!container || container.style.display === 'none') return;

    const isMobile = window.innerWidth <= 768;
    backdrop.style.opacity = '0';
    drawer.classList.remove('gs-sheet-open');
    drawer.style.transform = isMobile ? 'translateY(100%)' : 'translateX(100%)';

    setTimeout(() => {
      container.style.display = 'none';
      document.body.style.overflow = '';
      if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
        lastFocusedElement.focus();
      }
    }, 300);
  }

  window.openCartDrawer = openCartDrawer;
  window.closeCartDrawer = closeCartDrawer;

  function renderCartDrawer() {
    const items = GoodSoilCart.getItems();
    const count = GoodSoilCart.getCount();
    const subtotal = GoodSoilCart.getTotal();

    const badge = document.getElementById('cart-drawer-badge');
    if (badge) badge.textContent = count;

    const authBanner = document.getElementById('cart-auth-banner');
    if (authBanner) {
      const user = GoodSoilAuth.getUser();
      if (user) {
        authBanner.innerHTML = `
          <div style="background: #EBF5EF; border-bottom: 1px solid #D6E8DC; padding: 10px 24px; font-size: 13px; display: flex; align-items: center; justify-content: space-between; color: #1F6B44;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 15px;">✅</span>
              <span>Cart saved to <strong>${escapeHtml(user.name)}</strong></span>
            </div>
            <button type="button" onclick="openAuthModal()" style="background: none; border: 0; color: #1F6B44; font-weight: 700; text-decoration: underline; cursor: pointer; font-size: 12px;">Account</button>
          </div>
        `;
      } else {
        authBanner.innerHTML = `
          <div style="background: #FFF4D6; border-bottom: 1px solid #ECEAE3; padding: 10px 24px; font-size: 13px; display: flex; align-items: center; justify-content: space-between; color: #8A4B2A;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 15px;">📱</span>
              <span>Sign in to save your cart across devices</span>
            </div>
            <button type="button" onclick="openAuthModal()" style="background: #1C1B18; color: #FFFFFF; border: 0; padding: 5px 12px; border-radius: 999px; font-weight: 700; font-size: 12px; cursor: pointer;">Log In</button>
          </div>
        `;
      }
    }

    const list = document.getElementById('cart-items-list');
    const footer = document.getElementById('cart-footer');
    if (!list) return;

    if (items.length === 0) {
      list.innerHTML = `
        <div style="flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 14px; padding: 48px 12px;">
          <div style="width: 80px; height: 80px; border-radius: 50%; background: #F2F5EF; display: flex; align-items: center; justify-content: center; font-size: 36px;">
            🌱
          </div>
          <h3 style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-size: 22px; color: #1C1B18;">Your cart is empty</h3>
          <p style="margin: 0; color: #55524A; font-size: 15px; max-width: 28ch; line-height: 1.5;">Our custom home-delivery kits are launching soon. In the meantime, all kits and tools are provided in class!</p>
          <a href="classes.html" onclick="closeCartDrawer()" style="margin-top: 10px; background: #1F6B44; color: #FFFFFF; font-weight: 700; padding: 12px 24px; border-radius: 999px; text-decoration: none; font-size: 14px;">Explore Classes &amp; Camps &rarr;</a>
        </div>
      `;
      if (footer) footer.style.display = 'none';
      return;
    }

    if (footer) footer.style.display = 'flex';

    list.innerHTML = items.map(item => `
      <div style="display: flex; gap: 12px; padding: 12px; border-radius: 16px; border: 1px solid #ECEAE3; background: #FFFFFF; align-items: center;">
        <div style="width: 64px; height: 64px; border-radius: 10px; overflow: hidden; background: #F2F5EF; flex-shrink: 0; position: relative; display: flex; align-items: center; justify-content: center;">
          <img src="${escapeHtml(item.img)}" alt="${escapeHtml(item.name)}" onerror="this.onerror=null;this.src='images/stem-kits.jpg';" style="width: 100%; height: 100%; object-fit: contain;">
        </div>
        <div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px;">
          <span style="font-size: 10.5px; font-weight: 800; color: #8A4B2A; letter-spacing: 0.04em;">${escapeHtml((item.vendor || item.cat || 'STEM').toUpperCase())}</span>
          <span style="font-weight: 700; font-size: 14px; color: #1C1B18; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(item.name)}</span>
          <span style="font-weight: 800; font-family: 'Bricolage Grotesque', sans-serif; font-size: 15px; color: #1F6B44;">₹${Number(item.price || 0).toLocaleString('en-IN')}</span>
        </div>
        <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 6px;">
          <button type="button" onclick="GoodSoilCart.removeItem('${escapeHtml(item.id)}')" aria-label="Remove ${escapeHtml(item.name)} from cart" style="border: 0; background: none; color: #8E8A7F; cursor: pointer; font-size: 15px; padding: 2px;">
            &times;
          </button>
          <div style="display: flex; align-items: center; border: 1px solid #DAD7CE; border-radius: 999px; background: #FAF9F5; overflow: hidden;">
            <button type="button" onclick="GoodSoilCart.updateQty('${escapeHtml(item.id)}', -1)" aria-label="Decrease quantity" style="width: 26px; height: 26px; border: 0; background: none; cursor: pointer; font-weight: 700; color: #1C1B18;">-</button>
            <span style="min-width: 20px; text-align: center; font-size: 12.5px; font-weight: 700;">${item.qty}</span>
            <button type="button" onclick="GoodSoilCart.updateQty('${escapeHtml(item.id)}', 1)" aria-label="Increase quantity" style="width: 26px; height: 26px; border: 0; background: none; cursor: pointer; font-weight: 700; color: #1C1B18;">+</button>
          </div>
        </div>
      </div>
    `).join('');

    // Sync Coupon UI & Input
    const promoInput = document.getElementById('promo-input');
    const promoStatus = document.getElementById('promo-status');
    const couponInfo = activeCouponCode ? GSM_COUPONS[activeCouponCode] : null;
    if (promoInput && activeCouponCode && promoInput.value.trim().toUpperCase() !== activeCouponCode) {
      promoInput.value = activeCouponCode;
    }
    if (promoStatus) {
      if (couponInfo) {
        promoStatus.style.display = 'block';
        promoStatus.style.color = couponInfo.mode === 'wait' ? '#8A4B2A' : '#1F6B44';
        promoStatus.textContent = couponInfo.mode === 'wait'
          ? '🎉 NEWYEAR15 (15% New Year Pass) reserved — get notified before stock runs out!'
          : '✓ GOODSOIL10 applied — 10% instant discount unlocked!';
      } else {
        promoStatus.style.display = 'none';
      }
    }

    // Update pricing
    const subtotalEl = document.getElementById('cart-subtotal-val');
    const discountRow = document.getElementById('cart-discount-row');
    const discountLabel = document.getElementById('cart-discount-label');
    const discountEl = document.getElementById('cart-discount-val');
    const totalLabel = document.getElementById('cart-total-label');
    const totalEl = document.getElementById('cart-total-val');

    if (subtotalEl) subtotalEl.textContent = '₹' + subtotal.toLocaleString('en-IN');

    let discountAmount = 0;
    if (discountPercent > 0) {
      discountAmount = Math.round(subtotal * (discountPercent / 100));
      if (discountRow) discountRow.style.display = 'flex';
      if (discountLabel) {
        discountLabel.textContent = activeCouponCode === 'NEWYEAR15'
          ? 'New Year Pass (15% Est.)'
          : 'Coupon GOODSOIL10 (10%)';
      }
      if (discountEl) discountEl.textContent = '-₹' + discountAmount.toLocaleString('en-IN');
    } else {
      if (discountRow) discountRow.style.display = 'none';
    }

    const finalTotal = Math.max(0, subtotal - discountAmount);
    if (totalLabel) totalLabel.textContent = cartBuyIntent === 'wait' ? 'Est. New Year Total' : 'Total Estimate';
    if (totalEl) totalEl.textContent = '₹' + finalTotal.toLocaleString('en-IN');

    // Sync Intent Toggle + Phone Pre-fill + CTA label
    const btnNow = document.getElementById('btn-intent-now');
    const btnWait = document.getElementById('btn-intent-wait');
    const waLabel = document.getElementById('btn-checkout-wa-label');
    if (btnNow && btnWait) {
      if (cartBuyIntent === 'wait') {
        btnNow.style.background = '#FAF9F5';
        btnNow.style.color = '#1C1B18';
        btnNow.style.borderColor = '#DAD7CE';
        btnWait.style.background = '#F5B82E';
        btnWait.style.color = '#1C1B18';
        btnWait.style.borderColor = '#1C1B18';
      } else {
        btnNow.style.background = '#1F6B44';
        btnNow.style.color = '#FFFFFF';
        btnNow.style.borderColor = '#1F6B44';
        btnWait.style.background = '#FAF9F5';
        btnWait.style.color = '#1C1B18';
        btnWait.style.borderColor = '#DAD7CE';
      }
    }
    if (waLabel) {
      waLabel.textContent = cartBuyIntent === 'wait'
        ? 'Reserve New Year Discount on WhatsApp →'
        : 'Buy Now via WhatsApp →';
    }
    const phoneInput = document.getElementById('cart-contact-phone');
    if (phoneInput && !phoneInput.value) {
      const u = GoodSoilAuth.getUser();
      let savedPhone = '';
      try { savedPhone = localStorage.getItem(CART_PHONE_KEY) || ''; } catch (e) { }
      const prefill = (u && u.phone) ? u.phone : savedPhone;
      if (prefill) phoneInput.value = prefill;
    }
  }

  function applyPromoCode() {
    const input = document.getElementById('promo-input');
    const status = document.getElementById('promo-status');
    if (!input || !status) return;

    const code = input.value.trim().toUpperCase();
    if (!code) {
      setStoredCoupon('', false);
      return;
    }
    if (GSM_COUPONS[code]) {
      setStoredCoupon(code, true);
    } else {
      status.style.display = 'block';
      status.style.color = '#C85A32';
      status.textContent = 'Invalid code. Try GOODSOIL10 (10% now) or NEWYEAR15 (15% New Year)!';
    }
  }
  window.applyPromoCode = applyPromoCode;

  function checkoutViaWhatsApp() {
    const items = GoodSoilCart.getItems();
    if (items.length === 0) return;

    const phoneEl = document.getElementById('cart-contact-phone');
    const msgEl = document.getElementById('cart-contact-msg');
    const contactPhone = (phoneEl?.value || '').trim();
    const customerNote = (msgEl?.value || '').trim();

    if (!contactPhone || contactPhone.replace(/\D/g, '').length < 7) {
      showToast('📱 Please enter your WhatsApp / Contact number first');
      if (phoneEl) {
        phoneEl.style.borderColor = '#C85A32';
        phoneEl.focus();
      }
      return;
    }
    if (phoneEl) phoneEl.style.borderColor = '#DAD7CE';
    try { localStorage.setItem(CART_PHONE_KEY, contactPhone); } catch (e) { }

    const user = GoodSoilAuth.getUser();
    const subtotal = GoodSoilCart.getTotal();
    const discountAmount = Math.round(subtotal * (discountPercent / 100));
    const total = Math.max(0, subtotal - discountAmount);
    const intentLabel = cartBuyIntent === 'wait'
      ? 'WAIT FOR NEW YEAR DISCOUNT (15% Drop Alert)'
      : 'BUY NOW (Order / Availability Check)';

    let text = cartBuyIntent === 'wait'
      ? "Hi Good Soil Makers! 🎉 Please put me on the *New Year Discount* waitlist & notify me when it drops for these kits:\n\n"
      : "Hi Good Soil Makers! ⚡ I'm interested in *buying these kits now*:\n\n";

    text += `*Preference:* ${intentLabel}\n`;
    text += `*Contact No:* ${contactPhone}\n`;
    if (user && user.name) {
      text += `*Name:* ${user.name}\n`;
    }
    if (customerNote) {
      text += `*Message:* ${customerNote}\n`;
    }
    text += "\n*Selected Kits:*\n";
    items.forEach((item, idx) => {
      const vTag = item.vendor ? ` (${item.vendor})` : '';
      text += `${idx + 1}. *${item.name}*${vTag} x${item.qty} — ₹${(Number(item.price || 0) * item.qty).toLocaleString('en-IN')}\n`;
    });

    if (discountPercent > 0 && activeCouponCode) {
      text += `\n*Coupon (${activeCouponCode} · ${discountPercent}%):* -₹${discountAmount.toLocaleString('en-IN')}`;
    }
    text += `\n*${cartBuyIntent === 'wait' ? 'Est. Discounted Total' : 'Total Amount'}:* ₹${total.toLocaleString('en-IN')}\n\nThank you!`;

    // Save order / waitlist entry in auth history
    GoodSoilAuth.saveOrder({
      items: items.map(i => ({ name: i.name, qty: i.qty, price: i.price })),
      total: total,
      method: cartBuyIntent === 'wait' ? 'New Year Waitlist (WhatsApp)' : 'Buy Now (WhatsApp)'
    });

    // Auto-sync order / waitlist lead to Google Sheet
    sendLeadToBackend({
      type: cartBuyIntent === 'wait' ? 'New Year Discount Waitlist' : 'Kit Order — Buy Now',
      name: user ? user.name : 'Store Visitor',
      phone: contactPhone,
      email: user ? (user.email || '') : '',
      format: items.map(i => `${i.name} (x${i.qty})`).join(', '),
      details: `Intent: ${intentLabel} | Coupon: ${activeCouponCode || 'None'} (${discountPercent}%) | Subtotal: ₹${subtotal} | Total: ₹${total} | Msg: ${customerNote || 'N/A'}`
    });

    const encoded = encodeURIComponent(text);
    const waUrl = `https://wa.me/919187032123?text=${encoded}`;

    if (cartBuyIntent === 'now') {
      GoodSoilCart.clearCart();
      showToast('⚡ Opening WhatsApp with your order & contact details!');
    } else {
      showToast('🎉 New Year discount alert requested on WhatsApp! Cart kept saved.');
    }
    closeCartDrawer();

    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isMobile) {
      window.location.href = waUrl;
    } else {
      const win = window.open(waUrl, '_blank');
      if (!win) {
        window.location.href = waUrl;
      }
    }
  }
  window.checkoutViaWhatsApp = checkoutViaWhatsApp;

  // Sync navbar cart counters whenever cart changes
  function updateNavCartBadges() {
    const count = GoodSoilCart.getCount();
    document.querySelectorAll('[data-cart-counter], #cart-counter, #nav-cart-badge, .bottom-tab-badge').forEach(badge => {
      badge.textContent = count;
      if (badge.classList.contains('bottom-tab-badge')) {
        badge.style.display = count > 0 ? 'inline-block' : 'none';
      }
    });
  }

  window.addEventListener('goodsoil:cartupdated', () => {
    updateNavCartBadges();
    if (isCartDrawerOpen()) {
      renderCartDrawer();
    }
  });

  // ─────────────────────────────────────────────────────────────
  // 3. ACCESSIBLE TOAST NOTIFICATIONS
  // ─────────────────────────────────────────────────────────────
  function showToast(message) {
    let toast = document.getElementById('goodsoil-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'goodsoil-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.style.cssText = 'position: fixed; bottom: 28px; right: 28px; background: #1C1B18; color: #FFFFFF; padding: 14px 24px; border-radius: 999px; font-family: "DM Sans", sans-serif; font-weight: 700; font-size: 14px; box-shadow: 0 12px 36px rgba(0,0,0,0.28); z-index: 10001; transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.3s ease; opacity: 0; transform: translateY(20px); pointer-events: none; border: 1px solid rgba(255,255,255,0.15);';
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';

    clearTimeout(toast._timeout);
    toast._timeout = setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(20px)';
    }, 2800);
  }
  window.showToast = showToast;

  // ─────────────────────────────────────────────────────────────
  // 4. ACCESSIBLE VIDEO & VERTICAL REEL MODAL PLAYER
  // ─────────────────────────────────────────────────────────────
  function openVideoModal(videoSrc, title, caption, isVertical, posterSrc) {
    let modal = document.getElementById('goodsoil-video-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'goodsoil-video-modal';
      modal.style.cssText = 'position: fixed; inset: 0; z-index: 10002; display: flex; align-items: center; justify-content: center; background: rgba(14,14,12,0.88); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); padding: 16px; font-family: "DM Sans", sans-serif; box-sizing: border-box;';
      document.body.appendChild(modal);
      modal.onclick = function (e) {
        if (e.target === modal) closeVideoModal();
      };
    }

    const heroInlineVid = document.getElementById('hero-inline-video');
    if (heroInlineVid && !heroInlineVid.paused) {
      try { heroInlineVid.pause(); } catch (e) { }
    }

    const t = title || 'Good Soil Makers Hands-On Workshop Reel';
    const c = caption || 'Filmed live on location at Good Soil Makers Centre, New Delhi';
    const vertical = typeof isVertical === 'boolean' ? isVertical : Boolean(videoSrc && (videoSrc.includes('reel') || videoSrc.includes('vertical')));
    const poster = posterSrc || 'images/hero-workshop.jpg';

    const maxWidth = vertical ? '420px' : '820px';
    const aspectRatio = vertical ? '9 / 16' : '16 / 9';

    let mediaHTML = '';
    if (videoSrc && (videoSrc.endsWith('.mp4') || videoSrc.endsWith('.webm') || videoSrc.endsWith('.mov'))) {
      mediaHTML = `
        <video id="goodsoil-active-video" controls autoplay playsinline preload="auto" style="width: 100%; height: 100%; object-fit: contain; background: #000000;" onerror="this.style.display='none'; document.getElementById('goodsoil-video-fallback').style.display='flex';">
          <source src="${escapeHtml(videoSrc)}" type="video/mp4" onerror="var v=document.getElementById('goodsoil-active-video'); if(v) v.style.display='none'; var fb=document.getElementById('goodsoil-video-fallback'); if(fb) fb.style.display='flex';">
        </video>
        <div id="goodsoil-video-fallback" style="display: none; position: relative; width: 100%; height: 100%; align-items: center; justify-content: center; background: #1C1B18;">
          <img src="${escapeHtml(poster)}" alt="${escapeHtml(t)}" style="width: 100%; height: 100%; object-fit: cover; opacity: 0.85;">
          <div style="position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0,0,0,0.2) 0%, rgba(0,0,0,0.85) 100%);"></div>
          <div style="position: absolute; top: 16px; left: 16px; background: #F5B82E; color: #1C1B18; font-weight: 800; font-size: 11px; padding: 4px 10px; border-radius: 999px; letter-spacing: 0.05em;">
            EDITED CLIP LANDING SOON
          </div>
          <div style="width: 68px; height: 68px; border-radius: 50%; background: #F5B82E; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 10px rgba(245,184,46,0.3); z-index: 2;">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="#1C1B18"><path d="M8 5.5v13l11-6.5Z"></path></svg>
          </div>
          <div style="position: absolute; bottom: 18px; left: 16px; right: 16px; text-align: center; font-size: 12px; color: #DCEBE2;">
            Workshop session preview
          </div>
        </div>
      `;
    } else {
      mediaHTML = `
        <div style="position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #1C1B18;">
          <img src="${escapeHtml(poster)}" alt="${escapeHtml(t)}" style="width: 100%; height: 100%; object-fit: cover; opacity: 0.88;">
          <div style="position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0,0,0,0.2) 0%, rgba(0,0,0,0.8) 100%);"></div>
          <div style="position: absolute; top: 16px; left: 16px; background: #F5B82E; color: #1C1B18; font-weight: 800; font-size: 11px; padding: 4px 10px; border-radius: 999px;">
            WORKSHOP HIGHLIGHT
          </div>
          <div style="width: 68px; height: 68px; border-radius: 50%; background: #F5B82E; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 0 10px rgba(245,184,46,0.3); z-index: 2;">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="#1C1B18"><path d="M8 5.5v13l11-6.5Z"></path></svg>
          </div>
        </div>
      `;
    }

    modal.innerHTML = `
      <div style="position: relative; width: 100%; max-width: ${maxWidth}; background: #1C1B18; border-radius: 26px; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,0.5); border: 1px solid #3A3832; max-height: 94vh; display: flex; flex-direction: column;">
        <div style="padding: 14px 18px; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #2A2925; background: #252420;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="width: 8px; height: 8px; border-radius: 50%; background: #F5B82E; display: inline-block;"></span>
            <span style="color: #FFFFFF; font-weight: 700; font-size: 14px; font-family: 'Bricolage Grotesque', sans-serif;">${escapeHtml(t)}</span>
          </div>
          <button type="button" onclick="closeVideoModal()" aria-label="Close video player" style="background: none; border: 0; color: #FFFFFF; font-size: 26px; cursor: pointer; padding: 0 6px; line-height: 1;">&times;</button>
        </div>
        <div style="aspect-ratio: ${aspectRatio}; position: relative; background: #000000; overflow: hidden; max-height: 72vh;">
          ${mediaHTML}
        </div>
        <div style="padding: 14px 20px; background: #1C1B18; border-top: 1px solid #2A2925;">
          <div style="font-size: 13px; color: #CFCBC0; line-height: 1.45;">${escapeHtml(c)}</div>
        </div>
      </div>
    `;

    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  }

  function closeVideoModal() {
    const modal = document.getElementById('goodsoil-video-modal');
    if (modal) {
      const vid = modal.querySelector('video');
      if (vid) {
        try {
          vid.pause();
          vid.currentTime = 0;
        } catch (e) { }
      }
      modal.style.display = 'none';
      document.body.style.overflow = '';
    }
    const heroInlineVid = document.getElementById('hero-inline-video');
    if (heroInlineVid) {
      heroInlineVid.play().catch(() => { });
    }
  }

  window.openVideoModal = openVideoModal;
  window.closeVideoModal = closeVideoModal;

  // ─────────────────────────────────────────────────────────────
  // 5. ACCESSIBLE CURRICULUM REDIRECTION & MODAL
  // ─────────────────────────────────────────────────────────────
  function openPdfModal(moduleTitle) {
    let modal = document.getElementById('goodsoil-pdf-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'goodsoil-pdf-modal';
      modal.style.cssText = 'position: fixed; inset: 0; z-index: 10005; display: flex; align-items: flex-start; justify-content: center; background: rgba(14,14,12,0.8); backdrop-filter: blur(8px); padding: 16px; font-family: "DM Sans", sans-serif; box-sizing: border-box; overflow-y: auto;';
      modal.onclick = function (e) { if (e.target === modal) closePdfModal(); };
      document.body.appendChild(modal);
    }

    const title = moduleTitle || '25-Class Master Curriculum';

    modal.innerHTML = `
      <div style="position: relative; margin: auto; width: 100%; max-width: 580px; max-height: 90vh; overflow-y: auto; background: #1C1B18; color: #FFFFFF; border-radius: 28px; box-shadow: 0 24px 60px rgba(0,0,0,0.4); border: 1px solid #33312B; box-sizing: border-box;">
        <div style="padding: 20px 24px; border-bottom: 1px solid #33312B; display: flex; justify-content: space-between; align-items: center; background: #252420; border-top-left-radius: 28px; border-top-right-radius: 28px;">
          <div style="display: flex; align-items: center; gap: 10px;">
            <span style="font-size: 22px;">📄</span>
            <div>
              <div style="font-size: 11px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #F5B82E;">Official Syllabus Guide</div>
              <h3 style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-size: 20px; color: #FFFFFF;">${title}</h3>
            </div>
          </div>
          <button type="button" onclick="closePdfModal()" aria-label="Close" style="background: none; border: 0; color: #B8B4A9; font-size: 28px; cursor: pointer; line-height: 1;">&times;</button>
        </div>
        
        <div style="padding: 24px; display: flex; flex-direction: column; gap: 16px;">
          <p style="margin: 0; font-size: 14px; color: #DCEBE2; line-height: 1.55;">
            Fill in your contact preferences below to receive the complete 25-class curriculum syllabus, project milestones, and build guides:
          </p>

          <!-- Direct Contact Badges -->
          <div style="display: flex; flex-wrap: wrap; gap: 10px;">
            <a href="mailto:info@goodsoilmakers.com?subject=Good%20Soil%20Makers%20Curriculum%20Request%3A%20${encodeURIComponent(title)}" style="display: inline-flex; align-items: center; gap: 8px; background: #2A2925; color: #FFFFFF; border: 1px solid #44413A; padding: 8px 16px; border-radius: 999px; font-size: 13px; font-weight: 700; text-decoration: none;">
              <span>✉ info@goodsoilmakers.com</span>
            </a>
            <a href="https://wa.me/919187032123?text=${encodeURIComponent('Hi Good Soil Makers Team, I would like to request the curriculum guide for ' + title)}" target="_blank" style="display: inline-flex; align-items: center; gap: 8px; background: #128C7E; color: #FFFFFF; padding: 8px 16px; border-radius: 999px; font-size: 13px; font-weight: 700; text-decoration: none;">
              <span>💬 WhatsApp +91 91870 32123</span>
            </a>
          </div>

          <!-- Contact Inquiry Form with Dropdowns (matching Book a class) -->
          <form id="modal-curr-form" onsubmit="event.preventDefault(); handleModalCurriculumSubmit('${title.replace(/'/g, "\\'")}', this)" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin-top: 4px;">
            <div style="display: flex; flex-direction: column; gap: 6px;">
              <label for="modal-curr-name" style="font-size: 13px; font-weight: 700; color: #E8E5DC;">Parent / Educator name</label>
              <input id="modal-curr-name" type="text" required placeholder="Your name" style="min-height: 46px; border-radius: 12px; border: 1px solid #55524A; background: #2A2925; color: #FFFFFF; padding: 0 14px; font: 15px 'DM Sans', sans-serif;">
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px;">
              <label for="modal-curr-contact" style="font-size: 13px; font-weight: 700; color: #E8E5DC;">Email or WhatsApp phone</label>
              <input id="modal-curr-contact" type="text" required placeholder="name@email.com or +91 98..." style="min-height: 46px; border-radius: 12px; border: 1px solid #55524A; background: #2A2925; color: #FFFFFF; padding: 0 14px; font: 15px 'DM Sans', sans-serif;">
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px;">
              <label for="modal-curr-age" style="font-size: 13px; font-weight: 700; color: #E8E5DC;">Student age group</label>
              <select id="modal-curr-age" style="min-height: 46px; border-radius: 12px; border: 1px solid #55524A; background: #2A2925; color: #FFFFFF; padding: 0 14px; font: 15px 'DM Sans', sans-serif;">
                <option value="junior">Junior (7–10 yrs · Grades 1–4)</option>
                <option value="senior">Senior (10–14+ yrs · Grades 5–9)</option>
                <option value="both">Both age groups / Whole school</option>
              </select>
            </div>
            <div style="display: flex; flex-direction: column; gap: 6px;">
              <label for="modal-curr-role" style="font-size: 13px; font-weight: 700; color: #E8E5DC;">I am inquiring as</label>
              <select id="modal-curr-role" style="min-height: 46px; border-radius: 12px; border: 1px solid #55524A; background: #2A2925; color: #FFFFFF; padding: 0 14px; font: 15px 'DM Sans', sans-serif;">
                <option value="parent">Parent exploring classes for my child</option>
                <option value="school">School / STEM Lab coordinator</option>
                <option value="educator">Educator or Community Maker</option>
              </select>
            </div>
            <button type="submit" style="grid-column: 1 / -1; min-height: 50px; border-radius: 999px; border: 0; background: #F5B82E; color: #1C1B18; font: 800 15px 'DM Sans', sans-serif; cursor: pointer; margin-top: 6px; transition: transform 0.15s ease;">
              Send Me the Curriculum Guide &rarr;
            </button>
          </form>

          <div id="modal-curr-success" style="display: none; background: #1F6B44; color: #FFFFFF; padding: 18px 20px; border-radius: 16px; text-align: center;">
            <div style="font-size: 17px; font-weight: 800; margin-bottom: 4px;">🎉 Request Received!</div>
            <p style="margin: 0 0 12px; font-size: 14px; color: #DCEBE2;">Our team will dispatch the full Master Curriculum guide to you shortly.</p>
            <a id="modal-curr-wa-btn" href="#" target="_blank" style="display: inline-flex; align-items: center; justify-content: center; gap: 8px; background: #25D366; color: #FFFFFF; text-decoration: none; font-weight: 800; font-size: 13px; padding: 10px 20px; border-radius: 999px;">
              <span>Confirm on WhatsApp &rarr;</span>
            </a>
          </div>

        </div>
      </div>
    `;
    modal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
  }

  function handleModalCurriculumSubmit(title, formEl) {
    const name = document.getElementById('modal-curr-name')?.value.trim() || '';
    const contact = document.getElementById('modal-curr-contact')?.value.trim() || '';
    const ageSelect = document.getElementById('modal-curr-age');
    const ageText = ageSelect?.options[ageSelect.selectedIndex]?.text || '';
    const roleSelect = document.getElementById('modal-curr-role');
    const roleText = roleSelect?.options[roleSelect.selectedIndex]?.text || '';

    try {
      const list = JSON.parse(localStorage.getItem('goodsoil_curriculum_requests') || '[]');
      list.push({ title, name, contact, age: ageText, role: roleText, date: new Date().toISOString() });
      localStorage.setItem('goodsoil_curriculum_requests', JSON.stringify(list));
    } catch (err) {
      console.warn('Could not store locally', err);
    }

    // Auto-sync to Google Sheet
    sendLeadToBackend({
      type: 'Track Guide Request',
      name: name,
      phone: contact.includes('@') ? '' : contact,
      email: contact.includes('@') ? contact : '',
      age: ageText,
      format: title,
      details: `Inquiring As: ${roleText}`
    });

    const msg = `Hi Good Soil Makers Team! I would like to request the curriculum guide for ${title}.\n\nName: ${name}\nContact: ${contact}\nAge: ${ageText}\nRole: ${roleText}`;
    const waUrl = `https://wa.me/919187032123?text=${encodeURIComponent(msg)}`;
    const waBtn = document.getElementById('modal-curr-wa-btn');
    if (waBtn) waBtn.href = waUrl;

    if (formEl) formEl.style.display = 'none';
    const successEl = document.getElementById('modal-curr-success');
    if (successEl) successEl.style.display = 'block';

    showToast('🎉 Curriculum request received! Connecting to WhatsApp...');

    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isMobile) {
      window.location.href = waUrl;
    } else {
      const win = window.open(waUrl, '_blank');
      if (!win) {
        window.location.href = waUrl;
      }
    }
  }

  function closePdfModal() {
    const modal = document.getElementById('goodsoil-pdf-modal');
    if (modal) {
      modal.style.display = 'none';
      document.body.style.overflow = '';
    }
  }

  function triggerPdfDownload(title) {
    openPdfModal(title);
  }

  window.openPdfModal = openPdfModal;
  window.closePdfModal = closePdfModal;
  window.triggerPdfDownload = triggerPdfDownload;
  window.handleModalCurriculumSubmit = handleModalCurriculumSubmit;

  // ─────────────────────────────────────────────────────────────
  // 5b. RESPONSIVE MOBILE NAVIGATION SYSTEM
  // ─────────────────────────────────────────────────────────────
  function injectMobileNav() {
    // 1. Inject responsive CSS styles for navigation across all pages
    if (!document.getElementById('goodsoil-mobile-styles')) {
      const style = document.createElement('style');
      style.id = 'goodsoil-mobile-styles';
      style.textContent = `
        /* Global tap & touch optimizations */
        header {
          position: sticky;
          top: 0;
          z-index: 100;
        }
        #gs-nav-progress {
          position: fixed;
          top: 0;
          left: 0;
          height: 3px;
          width: 0%;
          background: linear-gradient(90deg, #1F6B44, #F5B82E);
          z-index: 10050;
          opacity: 0;
          pointer-events: none;
          transition: width 0.25s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
        }
        #page-content {
          display: block;
          min-height: calc(100vh - 68px);
          transition: opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1), transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .gs-page-leaving {
          opacity: 0 !important;
          transform: translateY(6px) !important;
          will-change: opacity, transform;
          transition: opacity 0.13s cubic-bezier(0.4, 0, 1, 1), transform 0.13s cubic-bezier(0.4, 0, 1, 1) !important;
        }
        .gs-page-prep-enter {
          opacity: 0 !important;
          transform: translateY(10px) !important;
          will-change: opacity, transform;
          transition: none !important;
        }
        .gs-page-entering {
          opacity: 1 !important;
          transform: translateY(0) !important;
          will-change: opacity, transform;
          transition: opacity 0.24s cubic-bezier(0.22, 1, 0.36, 1), transform 0.24s cubic-bezier(0.22, 1, 0.36, 1) !important;
        }
        #cart-drawer.gs-sheet-open {
          transform: translateX(0) !important;
        }
        #auth-dialog.gs-sheet-open {
          transform: translate(-50%, -50%) scale(1) !important;
        }

        /* Shared Component Styles (Guaranteed across all SPA tab switches!) */
        .age-tab, .format-btn {
          min-height: 42px;
          padding: 0 20px;
          border-radius: 999px;
          border: 1px solid #E2E0D8;
          font: 700 14px 'DM Sans', sans-serif;
          cursor: pointer;
          white-space: nowrap;
          transition: background 0.2s cubic-bezier(0.16, 1, 0.3, 1),
                      color 0.2s cubic-bezier(0.16, 1, 0.3, 1),
                      border-color 0.2s ease,
                      transform 0.15s ease,
                      box-shadow 0.2s ease;
        }
        .age-tab:active, .format-btn:active { transform: scale(0.96); }
        .age-tab.active, .format-btn.active {
          background: #1C1B18 !important;
          color: #FFFFFF !important;
          border-color: #1C1B18 !important;
          box-shadow: 0 4px 12px rgba(28,27,24,0.16);
        }
        .age-tab.inactive, .format-btn.inactive {
          background: #FFFFFF !important;
          color: #1C1B18 !important;
        }
        .age-tab.inactive:hover, .format-btn.inactive:hover {
          background: #F2F5EF !important;
          border-color: #1F6B44 !important;
        }
        .shop-input, .shop-select {
          min-height: 42px;
          border-radius: 999px;
          border: 1.5px solid #DAD7CE;
          background: #FFFFFF;
          color: #1C1B18;
          font: 500 14px 'DM Sans', sans-serif;
          padding: 0 16px;
          outline: none;
          transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        .shop-input:focus, .shop-select:focus {
          border-color: #1F6B44;
          box-shadow: 0 0 0 3px rgba(31,107,68,0.12);
        }
        .kit-ext-btn {
          min-height: 40px;
          padding: 0 16px;
          border-radius: 999px;
          background: #1C1B18;
          color: #FFFFFF !important;
          font: 700 13px 'DM Sans', sans-serif;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          white-space: nowrap;
          transition: background 0.2s ease, transform 0.15s ease;
        }
        .kit-ext-btn:hover { background: #1F6B44; color: #FFFFFF !important; transform: translateY(-1px); }
        #live-kit-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(265px, 1fr));
          gap: 20px;
        }
        .gs-cat-scroll {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          align-items: center;
        }
        .format-btn {
          min-height: 40px; padding: 0 18px; border-radius: 999px;
          border: 1px solid #E2E0D8; font: 700 14px 'DM Sans', sans-serif;
          cursor: pointer; white-space: nowrap; transition: all 0.18s ease;
        }
        .format-btn.active { background: #1C1B18; color: #FFFFFF; border-color: #1C1B18; box-shadow: 0 4px 12px rgba(28,27,24,0.16); }
        .format-btn.inactive { background: #FFFFFF; color: #1C1B18; }
        .format-btn.inactive:hover { background: #F2F5EF; border-color: #1F6B44; }
        .age-tab {
          min-height: 44px; padding: 0 22px; border-radius: 999px; border: 0;
          font: 700 15px 'DM Sans', sans-serif; cursor: pointer; transition: all 0.2s ease;
        }
        .age-tab.active { background: #1C1B18; color: #FFFFFF; box-shadow: 0 4px 14px rgba(28,27,24,0.18); }
        .age-tab.inactive { background: transparent; color: #1C1B18; }
        .age-tab.inactive:hover { background: #E7EDE3; }
        .shop-input, .shop-select {
          min-height: 44px; border-radius: 999px; border: 1.5px solid #DAD7CE;
          background: #FFFFFF; color: #1C1B18; font: 500 14px 'DM Sans', sans-serif;
          padding: 0 18px; outline: none; max-width: 100%;
        }
        .shop-input:focus, .shop-select:focus { border-color: #1F6B44; box-shadow: 0 0 0 3px rgba(31,107,68,0.12); }
        .slider-container { position: relative; width: 100%; }
        .slider-track {
          display: flex; gap: 20px; overflow-x: auto; scroll-snap-type: x mandatory;
          scroll-behavior: smooth; -webkit-overflow-scrolling: touch; padding: 10px 4px 24px;
          scrollbar-width: none;
        }
        .slider-track::-webkit-scrollbar { display: none; }
        .slider-card { flex: 0 0 340px; scroll-snap-align: start; }
        .slider-arrow {
          position: absolute; top: 50%; transform: translateY(-50%); z-index: 8;
          width: 44px; height: 44px; border-radius: 50%;
          background: rgba(255,255,255,0.96); backdrop-filter: blur(8px);
          border: 1px solid #ECEAE3; color: #1C1B18; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 4px 16px rgba(0,0,0,0.14); padding: 0;
        }
        .slider-arrow svg { width: 22px; height: 22px; pointer-events: none; }
        .slider-arrow-left { left: -18px; }
        .slider-arrow-right { right: -18px; }
        .mobile-only-block { display: none; }
        .desktop-only-inline { display: inline; }
        button, a, input, select {
          touch-action: manipulation;
        }
        *, *::before, *::after {
          box-sizing: border-box;
          -webkit-tap-highlight-color: transparent;
        }
        html, body {
          overflow-x: hidden !important;
          max-width: 100vw !important;
          width: 100% !important;
        }
        @media (max-width: 768px) {
          html, body {
            overflow-x: clip !important;
            max-width: 100vw !important;
            width: 100% !important;
            position: relative !important;
          }
          body > div, #page-content, section, section > div {
            min-width: 0 !important;
            max-width: 100vw !important;
          }
          #page-content, body > div:first-of-type {
            width: 100% !important;
            overflow-x: clip !important;
          }
          .mobile-only-block { display: block !important; }
          .desktop-only-block { display: none !important; }
          .desktop-only-inline { display: none !important; }
          header {
            position: sticky !important;
            top: 0 !important;
            z-index: 1000 !important;
            width: 100% !important;
            max-width: 100vw !important;
            background: rgba(255, 255, 255, 0.96) !important;
            backdrop-filter: blur(12px) !important;
            -webkit-backdrop-filter: blur(12px) !important;
            box-shadow: 0 4px 16px rgba(28, 27, 24, 0.06) !important;
          }
          header nav {
            padding: 10px 12px !important;
            gap: 6px !important;
            justify-content: space-between !important;
            align-items: center !important;
            flex-wrap: nowrap !important;
            width: 100% !important;
            max-width: 100vw !important;
            box-sizing: border-box !important;
          }
          header nav > a {
            gap: 6px !important;
            min-width: 0 !important;
            flex-shrink: 1 !important;
          }
          header nav > a svg {
            width: 26px !important;
            height: 26px !important;
            flex-shrink: 0 !important;
          }
          header nav > a span {
            font-size: clamp(14.5px, 4vw, 18px) !important;
            white-space: nowrap !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
          }
          /* Hide desktop links from header bar on mobile */
          header nav > div:first-of-type {
            display: none !important;
          }
          header nav > div:last-of-type {
            gap: 6px !important;
            flex-shrink: 0 !important;
          }
          /* Hide desktop 'Book a class' button in top bar on small screens */
          header nav > div:last-of-type > a[href*="classes.html#book"] {
            display: none !important;
          }
          header nav button[aria-label="Open cart"] {
            width: 38px !important;
            height: 38px !important;
          }
          .nav-auth-btn {
            height: 38px !important;
            padding: 0 9px !important;
            font-size: 13px !important;
          }
          .nav-auth-btn .auth-btn-label {
            display: none !important;
          }
          .goodsoil-mobile-toggle {
            display: inline-flex !important;
            flex-shrink: 0 !important;
            width: 38px !important;
            height: 38px !important;
          }
          section {
            padding-left: 14px !important;
            padding-right: 14px !important;
            max-width: 100vw !important;
            box-sizing: border-box !important;
          }
          .mobile-tight-section {
            padding-top: 20px !important;
            padding-bottom: 18px !important;
          }
          .age-tab, .format-btn {
            min-height: 36px !important;
            padding: 0 13px !important;
            font-size: 12.5px !important;
          }
          .gs-cat-scroll {
            display: flex !important;
            flex-wrap: nowrap !important;
            overflow-x: auto !important;
            -webkit-overflow-scrolling: touch;
            scrollbar-width: none;
            width: 100% !important;
            max-width: 100% !important;
            min-width: 0 !important;
            padding-bottom: 2px;
          }
          .gs-cat-scroll::-webkit-scrollbar { display: none; }
          div[role="tablist"] {
            display: inline-flex !important;
            flex-wrap: nowrap !important;
            overflow-x: auto !important;
            -webkit-overflow-scrolling: touch;
            scrollbar-width: none;
            max-width: 100% !important;
            min-width: 0 !important;
          }
          div[role="tablist"]::-webkit-scrollbar { display: none; }
          .curriculum-path-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
          }
          .curriculum-path-grid > div:last-child {
            grid-column: 1 / -1 !important;
          }
          .slider-container {
            width: 100% !important;
            max-width: 100% !important;
            min-width: 0 !important;
            overflow-x: clip !important;
            overflow-y: visible !important;
          }
          .slider-track {
            min-width: 0 !important;
            max-width: 100% !important;
            padding: 10px 6px 18px !important;
            gap: 14px !important;
            scroll-padding-left: 6px !important;
          }
          .slider-arrow { width: 34px !important; height: 34px !important; }
          .slider-arrow svg { width: 16px !important; height: 16px !important; }
          .slider-arrow-left {
            left: 2px !important;
          }
          .slider-arrow-right {
            right: 2px !important;
          }
          .slider-card {
            flex: 0 0 calc(100% - 12px) !important;
            max-width: calc(100% - 12px) !important;
            box-sizing: border-box !important;
          }
          #reels-slider .reel-card {
            flex: 0 0 164px !important;
            max-width: 164px !important;
          }
          /* Mobile 2-Column Compact Kit Shop Grid */
          #live-kit-grid {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 10px !important;
            width: 100% !important;
            min-width: 0 !important;
          }
          #live-kit-grid > * {
            min-width: 0 !important;
            max-width: 100% !important;
          }
          #shop-hero-section { padding: 10px 14px 4px !important; gap: 6px !important; }
          #shop-hero-section h1 { font-size: 20px !important; }
          .shop-hero-sub, .shop-partner-box { display: none !important; }
          .shop-mobile-bar-actions { display: flex !important; align-items: center; gap: 6px; flex-wrap: nowrap; }
          .shop-controls-card { padding: 8px 10px !important; gap: 7px !important; border-radius: 16px !important; }
          .shop-controls-extra { display: none !important; }
          .shop-controls-extra.open { display: grid !important; }
          #shop-live-sec { padding: 4px 14px 48px !important; gap: 10px !important; }
          .gs-kit-card {
            padding: 10px !important;
            border-radius: 16px !important;
            gap: 7px !important;
            min-width: 0 !important;
            overflow: hidden !important;
          }
          .gs-kit-card .gs-kit-thumb {
            aspect-ratio: 1 / 1 !important;
            border-radius: 12px !important;
            padding: 6px !important;
          }
          .gs-kit-card .gs-kit-age-pill {
            display: none !important;
          }
          .gs-kit-card .gs-kit-vendor-pill {
            font-size: 9.5px !important;
            padding: 2px 7px !important;
            top: 6px !important;
            left: 6px !important;
          }
          .gs-kit-card .gs-kit-desc {
            display: none !important;
          }
          .gs-kit-card .gs-kit-title {
            font-size: 13px !important;
            line-height: 1.25 !important;
          }
          .gs-kit-card .gs-kit-price {
            font-size: 15px !important;
          }
          .gs-kit-card .gs-kit-price-lbl,
          .gs-kit-card .gs-kit-was {
            display: none !important;
          }
          .gs-kit-card .gs-kit-footer {
            flex-direction: column !important;
            align-items: stretch !important;
            gap: 6px !important;
            padding-top: 8px !important;
          }
          .gs-kit-card .kit-ext-btn {
            width: 100% !important;
            min-height: 34px !important;
            padding: 0 8px !important;
            font-size: 11px !important;
          }
          .gs-kit-card .gs-kit-redirect-meta {
            font-size: 10px !important;
          }
          /* Compact kit filters row on mobile */
          .shop-controls-card {
            padding: 12px !important;
            border-radius: 18px !important;
            gap: 10px !important;
            width: 100% !important;
            min-width: 0 !important;
            overflow: hidden !important;
          }
          .shop-controls-row {
            display: grid !important;
            grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
            gap: 8px !important;
            width: 100% !important;
            min-width: 0 !important;
          }
          .shop-controls-row .shop-search-wrap {
            grid-column: 1 / -1 !important;
            min-width: 0 !important;
          }
          .shop-controls-row .shop-select-vendor {
            grid-column: 1 / -1 !important;
            min-width: 0 !important;
          }
          .shop-input, .shop-select {
            min-height: 38px !important;
            padding: 0 12px !important;
            font-size: 14px !important;
            width: 100% !important;
            min-width: 0 !important;
          }
          #kit-search-input {
            padding-left: 38px !important;
          }
          /* Prevent iOS Safari auto-zoom on input tap */
          input, select, textarea {
            font-size: 16px !important;
          }
          /* Remove unused bottom safe padding now that mobile bar sits under header */
          body {
            padding-bottom: 0 !important;
          }

          /* Native Bottom-Sheet styling for Cart Drawer */
          #cart-drawer {
            top: auto !important;
            bottom: 0 !important;
            left: 0 !important;
            right: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            max-height: 90vh !important;
            overflow-x: hidden !important;
            box-sizing: border-box !important;
            border-radius: 26px 26px 0 0 !important;
            transform: translateY(100%);
            box-shadow: 0 -12px 40px rgba(0,0,0,0.3) !important;
            padding-bottom: env(safe-area-inset-bottom, 16px) !important;
          }
          #cart-auth-banner > div {
            padding: 8px 14px !important;
            font-size: 12px !important;
          }
          .gsm-cart-sec {
            padding-left: 14px !important;
            padding-right: 14px !important;
          }
          #cart-drawer.gs-sheet-open {
            transform: translateY(0) !important;
          }
          .mobile-sheet-handle {
            display: block !important;
          }

          /* Native Bottom-Sheet styling for Auth Modal */
          #auth-dialog {
            top: auto !important;
            bottom: 0 !important;
            left: 0 !important;
            right: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            border-radius: 26px 26px 0 0 !important;
            transform: translateY(100%);
            max-height: 88vh !important;
            padding: 16px 20px calc(24px + env(safe-area-inset-bottom, 14px)) !important;
            box-shadow: 0 -12px 40px rgba(0,0,0,0.3) !important;
          }
          #auth-dialog.gs-sheet-open {
            transform: translateY(0) !important;
          }

          /* Kit Detail Modal Mobile Bottom Sheet */
          #kit-detail-modal {
            padding: 0 !important;
            align-items: flex-end !important;
          }
          #kit-detail-modal > div {
            border-radius: 26px 26px 0 0 !important;
            max-width: 100% !important;
            max-height: 88vh !important;
            padding: 20px 18px calc(24px + env(safe-area-inset-bottom, 14px)) !important;
          }

          /* Carousel Dots */
          .slider-dots-container {
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            gap: 7px !important;
            padding: 12px 0 4px !important;
            width: 100% !important;
          }
          .slider-dot {
            width: 8px !important;
            height: 8px !important;
            border-radius: 999px !important;
            background: #DAD7CE !important;
            border: 0 !important;
            padding: 0 !important;
            cursor: pointer !important;
            transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1) !important;
          }
          .slider-dot.active {
            width: 22px !important;
            background: #1F6B44 !important;
          }
          .slider-container:has(.slider-arrow.dark) .slider-dot {
            background: #55524A !important;
          }
          .slider-container:has(.slider-arrow.dark) .slider-dot.active {
            background: #F5B82E !important;
          }

          /* Mobile Top Sub-Header Navigation Bar (directly below header bar) */
          #goodsoil-bottom-bar {
            display: block !important;
            position: relative !important;
            width: 100% !important;
            background: rgba(255, 255, 255, 0.98) !important;
            border-top: 1px solid #ECEAE3 !important;
          }
          #goodsoil-bottom-bar-inner {
            display: flex !important;
            align-items: center !important;
            justify-content: space-around !important;
            height: 52px !important;
            max-width: 520px !important;
            margin: 0 auto !important;
            padding: 0 4px !important;
          }
          .bottom-tab {
            display: flex !important;
            flex-direction: column !important;
            align-items: center !important;
            justify-content: center !important;
            gap: 2px !important;
            text-decoration: none !important;
            color: #6E6A60 !important;
            font-size: 10.5px !important;
            font-weight: 700 !important;
            font-family: 'DM Sans', sans-serif !important;
            padding: 4px 6px !important;
            border-radius: 10px !important;
            transition: color 0.22s cubic-bezier(0.16, 1, 0.3, 1), transform 0.16s cubic-bezier(0.16, 1, 0.3, 1) !important;
            position: relative !important;
            flex: 1 !important;
            max-width: 76px !important;
          }
          .bottom-tab svg {
            width: 19px !important;
            height: 19px !important;
            transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), stroke 0.2s ease, fill 0.2s ease !important;
          }
          .bottom-tab.active {
            color: #1F6B44 !important;
          }
          .bottom-tab.active svg {
            transform: translateY(-2px) scale(1.12) !important;
          }
          .bottom-tab-badge {
            position: absolute !important;
            top: -4px !important;
            right: -8px !important;
            background: #F5B82E !important;
            color: #1C1B18 !important;
            font-size: 10px !important;
            font-weight: 800 !important;
            border-radius: 999px !important;
            padding: 1px 6px !important;
            min-width: 14px !important;
            text-align: center !important;
            box-shadow: 0 2px 6px rgba(0,0,0,0.2) !important;
          }
          .bottom-tab-wa {
            color: #128C7E !important;
          }
          .bottom-tab:active {
            transform: scale(0.92) !important;
          }

          /* Kit Card Mobile Styling */
          .goodsoil-kit-card {
            border-radius: 20px !important;
            padding: 14px !important;
            background: #FFFFFF !important;
            border: 1px solid #ECEAE3 !important;
            box-shadow: 0 4px 14px rgba(28,27,24,0.04) !important;
            display: flex !important;
            flex-direction: column !important;
            gap: 12px !important;
          }
          .goodsoil-kit-card:active {
            transform: scale(0.98) !important;
          }
        }
        @media (min-width: 769px) {
          #goodsoil-bottom-bar {
            display: none !important;
          }
          .slider-dots-container {
            display: none !important;
          }
          .mobile-sheet-handle {
            display: none !important;
          }
          .goodsoil-mobile-toggle {
            display: none !important;
          }
          #goodsoil-mobile-menu {
            display: none !important;
          }
        }
        .goodsoil-mobile-toggle {
          display: none;
          width: 44px;
          height: 44px;
          border-radius: 22px;
          border: 1px solid #DAD7CE;
          background: #FFFFFF;
          color: #1C1B18;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          font-size: 20px;
          transition: background 0.2s, border-color 0.2s;
        }
        .goodsoil-mobile-toggle:hover {
          background: #F2F5EF;
          border-color: #1F6B44;
        }
        #goodsoil-mobile-menu {
          display: none;
          position: fixed;
          top: 58px;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(28,27,24,0.6);
          backdrop-filter: blur(4px);
          z-index: 9998;
        }
        #goodsoil-mobile-menu-inner {
          background: #FFFFFF;
          border-bottom: 3px solid #1F6B44;
          box-shadow: 0 16px 40px rgba(0,0,0,0.2);
          padding: 20px 24px 28px;
          display: flex;
          flex-direction: column;
          gap: 16px;
          max-height: calc(100vh - 80px);
          overflow-y: auto;
          animation: slideDownNav 0.22s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes slideDownNav {
          from { transform: translateY(-16px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
        .mobile-nav-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 14px;
          border-radius: 12px;
          text-decoration: none;
          color: #1C1B18;
          font-family: 'DM Sans', sans-serif;
          font-weight: 700;
          font-size: 15px;
          transition: background 0.15s ease;
        }
        .mobile-nav-item:hover, .mobile-nav-item.active {
          background: #F2F5EF;
          color: #1F6B44;
        }

        /* ─── GOOD SOIL BLUEPRINT STUDIO (ONE BOARD · MANY BUILDS) ─── */
        .gsm-bp-section {
          scroll-margin-top: 84px;
          background-color: #FBF9F5;
          background-image:
            linear-gradient(to right, rgba(28, 27, 24, 0.045) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(28, 27, 24, 0.045) 1px, transparent 1px);
          background-size: 26px 26px;
          border-top: 1px solid #E5E0D5;
          border-bottom: 1px solid #E5E0D5;
        }
        .gsm-bp-section .slider-container {
          position: relative;
          width: 100%;
        }
        .gsm-bp-section .slider-track {
          display: flex;
          overflow-x: auto;
          scroll-snap-type: x mandatory;
          gap: 20px;
          scrollbar-width: none;
          -webkit-overflow-scrolling: touch;
        }
        .gsm-bp-section .slider-track::-webkit-scrollbar {
          display: none;
        }
        .gsm-bp-section .slider-arrow {
          position: absolute;
          top: 50%;
          transform: translateY(-50%);
          z-index: 8;
          width: 44px;
          height: 44px;
          border-radius: 50%;
          background: rgba(255, 255, 255, 0.96);
          border: 1.5px solid #1C1B18;
          color: #1C1B18;
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 2px 3px 0 #1C1B18;
          transition: all 0.2s ease;
          padding: 0;
        }
        .gsm-bp-section .slider-arrow svg {
          width: 20px;
          height: 20px;
          pointer-events: none;
        }
        .gsm-bp-section .slider-arrow:hover {
          background: #F5B82E;
          transform: translateY(-50%) scale(1.06);
        }
        .gsm-bp-section .slider-arrow-left { left: -14px; }
        .gsm-bp-section .slider-arrow-right { right: -14px; }
        .gsm-bp-jump-strip {
          display: flex;
          flex-wrap: nowrap;
          gap: 8px;
          overflow-x: auto;
          scrollbar-width: none;
          -webkit-overflow-scrolling: touch;
          padding: 4px 2px 6px;
        }
        .gsm-bp-jump-strip::-webkit-scrollbar { display: none; }
        .gsm-bp-jump-pill {
          flex: 0 0 auto;
          min-height: 36px;
          padding: 0 14px;
          border-radius: 999px;
          border: 1.5px solid #1C1B18;
          background: #FFFFFF;
          color: #1C1B18;
          font: 700 12.5px 'DM Sans', sans-serif;
          cursor: pointer;
          white-space: nowrap;
          box-shadow: 2px 2px 0 #1C1B18;
          transition: transform 0.14s ease, background 0.16s ease, color 0.16s ease;
        }
        .gsm-bp-jump-pill:hover {
          background: #FFF4D6;
          transform: translate(-1px, -1px);
        }
        .gsm-bp-jump-pill.active {
          background: #1C1B18;
          color: #F5B82E;
        }
        .gsm-bp-card {
          flex: 0 0 392px;
          scroll-snap-align: start;
          min-width: 0;
          background-color: #FAF7F0;
          background-image:
            linear-gradient(to right, rgba(28, 27, 24, 0.035) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(28, 27, 24, 0.035) 1px, transparent 1px);
          background-size: 20px 20px;
          border: 2px solid #1C1B18;
          border-radius: 24px;
          padding: 20px 18px 18px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          box-shadow: 0 10px 24px rgba(28, 27, 24, 0.07);
        }
        .gsm-bp-pill {
          display: inline-flex;
          align-items: center;
          background: #F5B82E;
          color: #1C1B18;
          border: 1.5px solid #1C1B18;
          box-shadow: 2px 2px 0 #1C1B18;
          padding: 3px 10px;
          font: 800 11px 'DM Sans', sans-serif;
          letter-spacing: 0.05em;
          text-transform: uppercase;
        }
        .gsm-bp-num {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          background: #1F6B44;
          color: #FFFFFF;
          border: 2px solid #1C1B18;
          box-shadow: 2px 2px 0 #1C1B18;
          font: 800 15px 'Bricolage Grotesque', sans-serif;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .gsm-bp-mat {
          position: relative;
          background: #1F6B44;
          background-image:
            linear-gradient(to right, rgba(255,255,255,0.09) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(255,255,255,0.09) 1px, transparent 1px);
          background-size: 16px 16px;
          border: 1.5px solid #1C1B18;
          border-radius: 14px;
          padding: 7px;
          transform: rotate(-0.8deg);
          margin: 4px 2px;
        }
        .gsm-bp-tape-l, .gsm-bp-tape-r {
          position: absolute;
          top: -6px;
          width: 44px;
          height: 13px;
          background: rgba(245, 184, 46, 0.9);
          border: 1px solid rgba(28, 27, 24, 0.25);
          z-index: 3;
          pointer-events: none;
        }
        .gsm-bp-tape-l { left: 16px; transform: rotate(-6deg); }
        .gsm-bp-tape-r { right: 16px; transform: rotate(5deg); }
        .gsm-bp-board {
          background: #181714;
          border-radius: 10px;
          padding: 8px;
          transform: rotate(0.8deg);
          border: 1.5px solid #2C2A24;
          box-shadow: 0 6px 16px rgba(0, 0, 0, 0.28);
        }
        .gsm-bp-board svg {
          display: block;
          width: 100%;
          height: auto;
        }
        .gsm-bp-steps {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 8px;
        }
        .gsm-bp-step {
          display: flex;
          align-items: flex-start;
          gap: 6px;
          font-size: 11.5px;
          font-weight: 700;
          line-height: 1.3;
          color: #1C1B18;
        }
        .gsm-bp-step-dot {
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: #1F6B44;
          color: #FFFFFF;
          font-size: 10.5px;
          font-weight: 800;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          margin-top: 1px;
        }
        .gsm-bp-tag {
          font-size: 11px;
          font-weight: 700;
          background: #1F6B44;
          color: #FFFFFF;
          padding: 4px 9px;
          border-radius: 6px;
          white-space: nowrap;
        }
        .gsm-bp-chip-link {
          background: #FFFFFF;
          color: #1C1B18;
          border: 1.5px solid #1C1B18;
          box-shadow: 2px 2px 0 #1C1B18;
          padding: 5px 8px;
          font: 800 10.5px 'DM Sans', sans-serif;
          text-transform: uppercase;
          cursor: pointer;
          text-align: center;
          transition: transform 0.12s ease, background 0.15s ease;
        }
        .gsm-bp-chip-link:hover {
          background: #F5B82E;
          transform: translate(-1px, -1px);
        }
        .gsm-bp-chip-link.accent {
          background: #F5B82E;
        }
        .gsm-bp-organ-btn {
          border: 1px solid #DAD7CE;
          background: #FFFFFF;
          color: #1C1B18;
          border-radius: 999px;
          padding: 4px 10px;
          font: 700 11px 'DM Sans', sans-serif;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        .gsm-bp-organ-btn.active {
          background: #1F6B44;
          color: #FFFFFF;
          border-color: #1F6B44;
        }
        /* ─── BREAKING NEWS BAR + KIT ADD-TO-CART BUTTONS ─── */
        #gsm-breaking-news {
          background: #1C1B18;
          color: #FFFFFF;
          border-bottom: 2px solid #F5B82E;
          font-family: 'DM Sans', sans-serif;
          position: relative;
          z-index: 12;
          width: 100% !important;
          max-width: 100% !important;
          overflow: hidden !important;
          box-sizing: border-box !important;
        }
        .gsm-bn-inner {
          max-width: 1280px;
          width: 100%;
          margin: 0 auto;
          padding: 7px 18px;
          display: flex;
          align-items: center;
          gap: 12px;
          box-sizing: border-box;
        }
        .gsm-bn-tag {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          background: #DC2626;
          color: #FFFFFF;
          font-size: 10.5px;
          font-weight: 800;
          letter-spacing: 0.06em;
          padding: 3px 9px;
          border-radius: 999px;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .gsm-bn-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #FFFFFF;
          animation: gsmBnPulse 1.2s ease-in-out infinite;
        }
        @keyframes gsmBnPulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.45; transform: scale(0.8); }
        }
        .gsm-bn-marquee-wrap {
          flex: 1 1 0% !important;
          width: 0 !important;
          min-width: 0 !important;
          overflow: hidden !important;
          font-size: 13px;
          line-height: 1.3;
        }
        .gsm-bp-marquee-noop {}
        .gsm-bn-marquee-track {
          display: flex !important;
          flex-wrap: nowrap !important;
          white-space: nowrap !important;
          width: max-content !important;
          max-width: none !important;
          gap: 48px;
          animation: gsmBnScroll 26s linear infinite;
        }
        @keyframes gsmBnScroll {
          from { transform: translateX(0); }
          to { transform: translateX(-50%); }
        }
        .gsm-bn-code {
          background: rgba(245, 184, 46, 0.2);
          color: #F5B82E;
          border: 1px dashed #F5B82E;
          padding: 0 5px;
          border-radius: 4px;
          font-family: ui-monospace, monospace;
        }
        .kit-cart-btn {
          min-height: 40px;
          padding: 0 14px;
          border-radius: 999px;
          border: 0;
          background: #1F6B44;
          color: #FFFFFF;
          font: 800 13px 'DM Sans', sans-serif;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          white-space: nowrap;
          transition: background 0.18s ease, transform 0.15s ease;
        }
        .kit-cart-btn:hover {
          background: #174F33;
          transform: translateY(-1px);
        }
        .kit-ext-link-sub {
          font-size: 11px;
          font-weight: 700;
          color: #1C1B18 !important;
          text-decoration: underline !important;
          white-space: nowrap;
        }
        @media (max-width: 768px) {
          .gsm-bn-inner { padding: 5px 10px; gap: 8px; }
          .gsm-bn-tag { padding: 2px 7px; font-size: 9.5px; }
          .gsm-bn-marquee-wrap { font-size: 12px; }
          .gs-kit-card .kit-cart-btn {
            width: 100% !important;
            min-height: 34px !important;
            padding: 0 8px !important;
            font-size: 11.5px !important;
          }
        }
        @media (max-width: 768px) {
          .gsm-bp-section, .gsm-bp-section > div {
            max-width: 100% !important;
            min-width: 0 !important;
            overflow-x: clip !important;
          }
          .gsm-bp-jump-strip {
            width: 100% !important;
            max-width: 100% !important;
            min-width: 0 !important;
          }
          .gsm-bp-card {
            flex: 0 0 calc(100% - 12px) !important;
            max-width: calc(100% - 12px) !important;
            box-sizing: border-box !important;
            padding: 16px 14px !important;
          }
          .gsm-bp-steps {
            grid-template-columns: 1fr !important;
            gap: 5px !important;
          }
        }
      `;
      document.head.appendChild(style);
    }

    // 2. Add Hamburger button to nav if not present
    const navActions = document.querySelector('header nav > div:last-of-type');
    if (navActions && !document.getElementById('goodsoil-mobile-btn')) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.id = 'goodsoil-mobile-btn';
      toggleBtn.className = 'goodsoil-mobile-toggle';
      toggleBtn.setAttribute('aria-label', 'Toggle mobile navigation menu');
      toggleBtn.setAttribute('aria-expanded', 'false');
      toggleBtn.innerHTML = `
        <svg id="goodsoil-burger-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="3" y1="12" x2="21" y2="12"></line>
          <line x1="3" y1="6" x2="21" y2="6"></line>
          <line x1="3" y1="18" x2="21" y2="18"></line>
        </svg>
      `;
      toggleBtn.onclick = toggleMobileNav;
      navActions.appendChild(toggleBtn);
    }

    // 3. Inject Mobile Menu Drawer container
    if (!document.getElementById('goodsoil-mobile-menu')) {
      const menu = document.createElement('div');
      menu.id = 'goodsoil-mobile-menu';
      menu.onclick = function (e) {
        if (e.target === menu) closeMobileNav();
      };

      const path = (window.location.pathname || '').toLowerCase();
      const isClasses = path.includes('classes');
      const isShop = path.includes('shop');
      const isCurric = path.includes('curriculum');

      menu.innerHTML = `
        <div id="goodsoil-mobile-menu-inner">
          <div id="mobile-menu-auth-card" style="margin-bottom: 14px;"></div>
          <div style="display: flex; flex-direction: column; gap: 4px;">
            <a href="classes.html" class="mobile-nav-item ${isClasses ? 'active' : ''}" onclick="closeMobileNav()">
              <span>Classes &amp; Camps</span>
            </a>
            <a href="shop.html" class="mobile-nav-item ${isShop ? 'active' : ''}" onclick="closeMobileNav()">
              <span>Kit Shop</span>
            </a>
            <a href="curriculum.html" class="mobile-nav-item ${isCurric ? 'active' : ''}" onclick="closeMobileNav()">
              <span>Curriculum</span>
            </a>
          </div>

          <div style="border-top: 1px solid #ECEAE3; padding-top: 12px; display: flex; flex-direction: column; gap: 8px;">
            <a href="classes.html#book" onclick="closeMobileNav()" style="background: #1C1B18; color: #FFFFFF; text-decoration: none; font-weight: 800; font-size: 15px; padding: 12px; border-radius: 999px; text-align: center; display: block; box-shadow: 0 4px 12px rgba(0,0,0,0.12);">
              Book a class &rarr;
            </a>
            <div style="font-size: 12px; color: #55524A; text-align: center; padding-top: 2px;">
              <a href="mailto:info@goodsoilmakers.com" style="color: #1F6B44; font-weight: 700; text-decoration: none;">info@goodsoilmakers.com</a>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(menu);
    }
  }

  function toggleMobileNav() {
    const menu = document.getElementById('goodsoil-mobile-menu');
    const btn = document.getElementById('goodsoil-mobile-btn');
    if (!menu) return;

    if (menu.style.display === 'block') {
      closeMobileNav();
    } else {
      menu.style.display = 'block';
      if (btn) {
        btn.setAttribute('aria-expanded', 'true');
        btn.innerHTML = `<span style="font-size: 24px; line-height: 1; font-weight: 800;">&times;</span>`;
      }
      document.body.style.overflow = 'hidden';
    }
  }

  function closeMobileNav() {
    const menu = document.getElementById('goodsoil-mobile-menu');
    const btn = document.getElementById('goodsoil-mobile-btn');
    if (menu) menu.style.display = 'none';
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      btn.innerHTML = `
        <svg id="goodsoil-burger-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="3" y1="12" x2="21" y2="12"></line>
          <line x1="3" y1="6" x2="21" y2="6"></line>
          <line x1="3" y1="18" x2="21" y2="18"></line>
        </svg>
      `;
    }
    document.body.style.overflow = '';
  }

  function updateMobileMenuAccount() {
    const card = document.getElementById('mobile-menu-auth-card');
    if (!card) return;
    const user = GoodSoilAuth.getUser();
    if (user) {
      card.innerHTML = `
        <div style="background: #F8FAF7; border: 1px solid #E1E8DE; border-radius: 16px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px;">
          <div style="display: flex; align-items: center; justify-content: space-between;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 16px;">👤</span>
              <strong style="font-size: 14px; color: #1C1B18;">${escapeHtml(user.name)}</strong>
            </div>
            <span style="background: #EBF5EF; color: #1F6B44; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 999px;">SIGNED IN</span>
          </div>
          <div style="font-size: 12px; color: #55524A;">${escapeHtml(user.phone || user.email)}</div>
          <div style="display: flex; gap: 8px; margin-top: 4px;">
            <button type="button" onclick="closeMobileNav(); openAuthModal();" style="flex: 1; min-height: 34px; border-radius: 999px; border: 1px solid #1F6B44; background: #FFFFFF; color: #1F6B44; font-weight: 700; font-size: 12px; cursor: pointer;">My Account</button>
            <button type="button" onclick="GoodSoilAuth.logout();" style="min-height: 34px; padding: 0 12px; border-radius: 999px; border: 1px solid #DAD7CE; background: #FAF9F5; color: #8A4B2A; font-weight: 700; font-size: 12px; cursor: pointer;">Log out</button>
          </div>
        </div>
      `;
    } else {
      card.innerHTML = `
        <div style="background: #FFF4D6; border: 1px solid #EADBBA; border-radius: 16px; padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px;">
          <div>
            <div style="font-weight: 800; font-size: 13px; color: #8A4B2A;">Save Cart &amp; Kits</div>
            <div style="font-size: 12px; color: #55524A;">Sign in with phone or email</div>
          </div>
          <button type="button" onclick="closeMobileNav(); openAuthModal();" style="min-height: 34px; padding: 0 14px; border-radius: 999px; border: 0; background: #1C1B18; color: #FFFFFF; font-weight: 700; font-size: 12px; cursor: pointer;">Log In</button>
        </div>
      `;
    }
  }


  // ─────────────────────────────────────────────────────────────
  // 5c. STICKY MOBILE SUB-HEADER NAVIGATION BAR
  // ─────────────────────────────────────────────────────────────
  function injectMobileBottomBar() {
    if (document.getElementById('goodsoil-bottom-bar')) return;

    const path = (window.location.pathname || '').toLowerCase();
    const isClasses = path.includes('classes');
    const isShop = path.includes('shop');
    const isCurric = path.includes('curriculum');
    const isHome = !isClasses && !isShop && !isCurric;

    const bar = document.createElement('nav');
    bar.id = 'goodsoil-bottom-bar';
    bar.setAttribute('aria-label', 'Mobile quick navigation');
    bar.innerHTML = `
      <div id="goodsoil-bottom-bar-inner">
        <a href="index.html" class="bottom-tab ${isHome ? 'active' : ''}">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
            <polyline points="9 22 9 12 15 12 15 22"></polyline>
          </svg>
          <span>Home</span>
        </a>

        <a href="classes.html" class="bottom-tab ${isClasses ? 'active' : ''}">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"></path>
            <path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-2.05 9a22 22 0 0 1-3.95 2l-3-3z"></path>
          </svg>
          <span>Classes</span>
        </a>

        <a href="shop.html" class="bottom-tab ${isShop ? 'active' : ''}">
          <div style="position: relative; display: inline-flex;">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"></path>
              <path d="m3.3 7 8.7 5 8.7-5"></path>
              <path d="M12 22V12"></path>
            </svg>
            <span class="bottom-tab-badge" data-cart-counter style="display: none;">0</span>
          </div>
          <span>Kits</span>
        </a>

        <a href="curriculum.html" class="bottom-tab ${isCurric ? 'active' : ''}">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path>
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path>
          </svg>
          <span>Curriculum</span>
        </a>

        <a href="https://wa.me/919187032123?text=Hi%20Good%20Soil%2C%20I%20have%20an%20enquiry%20about%20kits%20and%20classes" target="_blank" class="bottom-tab bottom-tab-wa" aria-label="Chat on WhatsApp">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
            <path d="M12 0C5.373 0 0 5.373 0 12c0 2.625.846 5.059 2.284 7.034L.789 23.492a.5.5 0 00.612.638l4.584-1.212A11.945 11.945 0 0012 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-2.24 0-4.326-.684-6.05-1.854l-.422-.3-2.956.782.814-2.888-.328-.468A9.955 9.955 0 012 12C2 6.486 6.486 2 12 2s10 4.486 10 10-4.486 10-10 10z"/>
          </svg>
          <span>Chat</span>
        </a>
      </div>
    `;
    const headerEl = document.querySelector('header');
    if (headerEl) {
      headerEl.appendChild(bar);
    } else {
      document.body.prepend(bar);
    }
  }

  // ─────────────────────────────────────────────────────────────
  // 5d. CAROUSEL DOTS CONTROLLER (Swipe indicators on mobile)
  // ─────────────────────────────────────────────────────────────
  function initCarouselDots() {
    const tracks = ['reels-slider', 'tracks-slider', 'moments-slider', 'industry-slider', 'batches-slider', 'modules-grid', 'blueprint-slider'];
    tracks.forEach(trackId => {
      const track = document.getElementById(trackId);
      if (!track) return;
      const container = track.closest('.slider-container');
      if (!container) return;

      const dotsId = trackId + '-dots';
      let dotsContainer = document.getElementById(dotsId);
      if (!dotsContainer) {
        dotsContainer = document.createElement('div');
        dotsId && (dotsContainer.id = dotsId);
        dotsContainer.className = 'slider-dots-container';
        container.appendChild(dotsContainer);
      }

      const cards = track.querySelectorAll(':scope > *');
      if (cards.length <= 1) return;

      dotsContainer.innerHTML = '';
      cards.forEach((card, idx) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'slider-dot' + (idx === 0 ? ' active' : '');
        dot.setAttribute('aria-label', 'Go to slide ' + (idx + 1));
        dot.onclick = () => {
          const cardWidth = card.getBoundingClientRect().width;
          const gap = 20;
          track.scrollTo({ left: (cardWidth + gap) * idx, behavior: 'smooth' });
        };
        dotsContainer.appendChild(dot);
      });

      let isScrolling;
      track.addEventListener('scroll', () => {
        clearTimeout(isScrolling);
        isScrolling = setTimeout(() => {
          const firstCard = track.querySelector(':scope > *');
          if (!firstCard) return;
          const cardWidth = firstCard.getBoundingClientRect().width + 20;
          const activeIndex = Math.round(track.scrollLeft / cardWidth);
          const dots = dotsContainer.querySelectorAll('.slider-dot');
          dots.forEach((d, i) => {
            if (i === activeIndex) d.classList.add('active');
            else d.classList.remove('active');
          });
        }, 50);
      }, { passive: true });
    });
  }

  window.toggleMobileNav = toggleMobileNav;
  window.closeMobileNav = closeMobileNav;

  // ─────────────────────────────────────────────────────────────
  // 6. INITIALIZATION & GLOBAL EVENT WIRING
  // ─────────────────────────────────────────────────────────────
  function initGalleryFilters() {
    const gallerySection = document.getElementById('gallery');
    if (!gallerySection) return;
    const filterBtns = gallerySection.querySelectorAll('div > button[type="button"]');
    filterBtns.forEach(btn => {
      btn.onclick = function () {
        filterBtns.forEach(b => {
          b.style.background = '#FFFFFF';
          b.style.color = '#1C1B18';
          b.style.border = '1px solid #DAD7CE';
        });
        this.style.background = '#1C1B18';
        this.style.color = '#FFFFFF';
        this.style.border = '0';

        const filterType = this.textContent.trim().toLowerCase();
        const photoTiles = gallerySection.querySelectorAll('.tile[role="img"]');
        const videoTile = gallerySection.querySelector('.tile button[aria-label="Play featured video"]')?.closest('.tile');

        if (filterType === 'videos') {
          photoTiles.forEach(t => t.style.opacity = '0.35');
          if (videoTile) { videoTile.style.opacity = '1'; videoTile.style.transform = 'scale(1.03)'; }
        } else if (filterType === 'photos') {
          photoTiles.forEach(t => t.style.opacity = '1');
          if (videoTile) { videoTile.style.opacity = '0.35'; videoTile.style.transform = ''; }
        } else {
          photoTiles.forEach(t => t.style.opacity = '1');
          if (videoTile) { videoTile.style.opacity = '1'; videoTile.style.transform = ''; }
        }
      };
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    injectBreakingNewsBanner();
    injectCartDrawerHTML();
    injectAuthModalHTML();
    injectMobileNav();
    injectMobileBottomBar();
    if (typeof window.initMakerBlueprints === 'function') window.initMakerBlueprints();
    initCarouselDots();
    initGalleryFilters();
    ensureNavAuthBtn();
    updateNavCartBadges();
    updateAuthUI();
    updateCouponUI();

    window.addEventListener('goodsoil:authchange', () => {
      updateAuthUI();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // CAROUSEL / SLIDER CONTROLLER (Left / Right navigation)
  // ─────────────────────────────────────────────────────────────
  window.slideCarousel = function (trackId, direction) {
    const track = document.getElementById(trackId);
    if (!track) return;
    const firstChild = track.querySelector(':scope > *');
    const cardWidth = firstChild ? firstChild.getBoundingClientRect().width : 320;
    const gap = 20;
    const scrollAmount = (cardWidth + gap) * direction;

    const maxScroll = track.scrollWidth - track.clientWidth;
    const currentScroll = track.scrollLeft;

    if (direction > 0 && currentScroll >= maxScroll - 20) {
      track.scrollTo({ left: 0, behavior: 'smooth' });
    } else if (direction < 0 && currentScroll <= 20) {
      track.scrollTo({ left: maxScroll, behavior: 'smooth' });
    } else {
      track.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  // ─────────────────────────────────────────────────────────────
  // WORKSHOP ENQUIRY FORM HANDLER
  // ─────────────────────────────────────────────────────────────
  window.handleWorkshopEnquiry = function (e) {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);
    const data = {
      name: fd.get('name') || '',
      phone: fd.get('phone') || '',
      email: fd.get('email') || '',
      age: fd.get('age') || '',
      role: fd.get('role') || '',
      interest: fd.get('interest') || '',
      message: fd.get('message') || '',
      date: new Date().toISOString()
    };

    // Save to localStorage
    try {
      const existing = JSON.parse(localStorage.getItem('goodsoil_workshop_enquiries') || '[]');
      existing.push(data);
      localStorage.setItem('goodsoil_workshop_enquiries', JSON.stringify(existing));
    } catch (err) { /* silently continue */ }

    const ageLabel = { junior: 'Junior (7–10)', senior: 'Senior (10–14+)', both: 'Both / Not sure' }[data.age] || 'Not specified';
    const interestLabel = {
      'weekend-classes': 'Weekend Batch Classes',
      'holiday-camp': 'Holiday Camps',
      'school-workshop': 'School Workshop / Assembly',
      'curriculum': 'Curriculum / Teaching Material',
      'industry-day': 'Industry Day / Demo Visit',
      'other': 'Other'
    }[data.interest] || 'Not specified';

    // Auto-sync enquiry to Google Sheet
    sendLeadToBackend({
      type: 'Workshop Enquiry',
      name: data.name,
      phone: data.phone,
      email: data.email,
      age: ageLabel,
      format: interestLabel,
      details: (data.role ? 'Role: ' + data.role + '\n' : '') + (data.message || '')
    });

    const waMsg = [
      '📋 *New Workshop Enquiry*',
      '',
      '👤 Name: ' + data.name,
      '📱 Phone: ' + data.phone,
      data.email ? '✉ Email: ' + data.email : '',
      '🎯 Age group: ' + ageLabel,
      '🏷 Role: ' + (data.role || 'Not specified'),
      '📌 Interest: ' + interestLabel,
      data.message ? '💬 Message: ' + data.message : ''
    ].filter(Boolean).join('\n');

    const waUrl = 'https://wa.me/919187032123?text=' + encodeURIComponent(waMsg);

    // Update fallback link and swap UI
    const successCard = document.getElementById('enquiry-success');
    const waLink = document.getElementById('enquiry-wa-link');
    if (waLink) waLink.href = waUrl;
    if (successCard) {
      form.style.display = 'none';
      successCard.style.display = 'block';
    }

    // Show success
    if (typeof showToast === 'function') {
      showToast('✅ Enquiry submitted! Opening WhatsApp...');
    }

    // Direct synchronous WhatsApp launch (avoids browser popup blocker)
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (isMobile) {
      window.location.href = waUrl;
    } else {
      const win = window.open(waUrl, '_blank');
      if (!win) {
        window.location.href = waUrl;
      }
    }
  };

  // ─────────────────────────────────────────────────────────────
  // CALIBRATED SMOOTH SCROLL TO CARDS (#book, #enquiry, #curriculum-contact-dropdown)
  // ─────────────────────────────────────────────────────────────
  window.scrollToCard = function (targetElOrSelector, customOffset) {
    const el = typeof targetElOrSelector === 'string'
      ? document.querySelector(targetElOrSelector)
      : targetElOrSelector;
    if (!el) return;

    const header = document.querySelector('header');
    const headerHeight = header ? header.getBoundingClientRect().height : 68;
    const padding = customOffset !== undefined ? customOffset : 14;

    const rect = el.getBoundingClientRect();
    const targetY = Math.max(0, rect.top + window.pageYOffset - headerHeight - padding);

    window.scrollTo({
      top: targetY,
      behavior: 'smooth'
    });
  };


  // ─────────────────────────────────────────────────────────────
  // 7. SEAMLESS SPA-STYLE NAVIGATION ROUTER (Zero White Flicker)
  // ─────────────────────────────────────────────────────────────
  const pageCache = new Map();
  const PRECACHE_PAGES = ['index.html', 'classes.html', 'curriculum.html', 'shop.html'];
  let isTransitioningPage = false;

  function setNavProgress(pct, show) {
    let bar = document.getElementById('gs-nav-progress');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'gs-nav-progress';
      document.body.appendChild(bar);
    }
    if (show) {
      bar.style.opacity = '1';
      bar.style.width = pct + '%';
    } else {
      bar.style.width = '100%';
      setTimeout(() => {
        bar.style.opacity = '0';
        setTimeout(() => { bar.style.width = '0%'; }, 220);
      }, 160);
    }
  }

  function storePageCache(key, title, rawHtml) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const main = doc.getElementById('page-content');
    if (!main) return null;
    const entry = { title: doc.title, html: main.innerHTML, doc: doc };
    pageCache.set(key, entry);
    try {
      sessionStorage.setItem('gs_pg_v17_' + key, JSON.stringify({ title: doc.title, rawHtml: rawHtml }));
    } catch (e) { }
    return entry;
  }

  function getCachedOrStoredPage(key) {
    if (pageCache.has(key)) return pageCache.get(key);
    try {
      const saved = sessionStorage.getItem('gs_pg_v17_' + key);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.rawHtml) {
          return storePageCache(key, parsed.title, parsed.rawHtml);
        }
      }
    } catch (e) { }
    return null;
  }

  function prefetchPages() {
    if (!window.fetch) return;
    const run = () => {
      const currPath = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
      const currMain = document.getElementById('page-content');
      if (currMain) {
        pageCache.set(currPath, {
          title: document.title,
          html: currMain.innerHTML,
          doc: document
        });
      }

      PRECACHE_PAGES.forEach(page => {
        const key = page.toLowerCase();
        if (currPath === key || (currPath === '' && key === 'index.html')) return;
        if (pageCache.has(key)) return;
        fetch(page)
          .then(res => {
            if (!res.ok) throw new Error('Status ' + res.status);
            return res.text();
          })
          .then(html => {
            storePageCache(key, null, html);
          })
          .catch(() => { });
      });
    };

    setTimeout(run, 120);
  }

  function updateActiveNavState(targetPath) {
    const norm = (targetPath || window.location.pathname || '').toLowerCase();
    const isClasses = norm.includes('classes');
    const isShop = norm.includes('shop');
    const isCurric = norm.includes('curriculum');
    const isHome = !isClasses && !isShop && !isCurric;

    // 1. Mobile Bottom Bar tabs
    document.querySelectorAll('#goodsoil-bottom-bar .bottom-tab').forEach(tab => {
      const href = (tab.getAttribute('href') || '').toLowerCase();
      if (tab.classList.contains('bottom-tab-wa')) return;
      let active = false;
      if (isHome && (href.includes('index') || href === '/' || href === '')) active = true;
      else if (isClasses && href.includes('classes')) active = true;
      else if (isShop && href.includes('shop')) active = true;
      else if (isCurric && href.includes('curriculum')) active = true;

      if (active) tab.classList.add('active');
      else tab.classList.remove('active');
    });

    // 2. Desktop Header Nav links
    document.querySelectorAll('header nav a.nav-link').forEach(link => {
      const href = (link.getAttribute('href') || '').toLowerCase();
      const isActive = (isClasses && href.includes('classes')) ||
        (isShop && href.includes('shop')) ||
        (isCurric && href.includes('curriculum'));
      if (isActive) {
        link.classList.add('active');
        link.style.color = '#1F6B44';
        link.style.fontWeight = '700';
      } else {
        link.classList.remove('active');
        link.style.color = '#1C1B18';
        link.style.fontWeight = '500';
      }
    });

    // 3. Mobile Hamburger Menu items
    document.querySelectorAll('#goodsoil-mobile-menu .mobile-nav-item').forEach(item => {
      const href = (item.getAttribute('href') || '').toLowerCase();
      const isActive = (isClasses && href.includes('classes')) ||
        (isShop && href.includes('shop')) ||
        (isCurric && href.includes('curriculum'));
      if (isActive) item.classList.add('active');
      else item.classList.remove('active');
    });
  }

  function ensureKitsLoaded(cb) {
    if (window.GOOD_SOIL_KITS) {
      if (typeof cb === 'function') cb();
      return;
    }
    const existing = document.querySelector('script[src*="kits_data.js"]');
    if (existing) {
      existing.addEventListener('load', () => { if (typeof cb === 'function') cb(); });
      return;
    }
    const s = document.createElement('script');
    s.src = 'kits_data.js?v=1';
    s.onload = () => { if (typeof cb === 'function') cb(); };
    document.body.appendChild(s);
  }

  function executePageScripts(doc) {
    if (!doc) return;
    const scripts = doc.querySelectorAll('script');
    scripts.forEach(s => {
      if (s.src && (s.src.includes('goodsoil.js') || s.src.includes('kits_data.js'))) return;
      try {
        const newScript = document.createElement('script');
        if (s.src) {
          newScript.src = s.src;
          document.body.appendChild(newScript);
        } else if (s.textContent) {
          // Use Function to evaluate safely in window scope
          (new Function(s.textContent)).call(window);
        }
      } catch (err) {
        console.warn('Script execution notice:', err);
      }
    });
  }

  function reinitCurrentPage(targetPath, hash) {
    const p = targetPath.toLowerCase();

    // Classes page
    if (p.includes('classes')) {
      if (typeof window.switchFormat === 'function') {
        window.switchFormat('weekend');
      }
      if (hash === '#book') {
        setTimeout(() => {
          if (typeof window.scrollToBookingCard === 'function') window.scrollToBookingCard();
          else if (window.scrollToCard) window.scrollToCard('#book', 14);
        }, 80);
      }
    }

    // Curriculum page
    if (p.includes('curriculum')) {
      if (typeof window.renderModules === 'function') {
        window.renderModules();
      }
    }

    // Shop page
    if (p.includes('shop')) {
      ensureKitsLoaded(() => {
        if (typeof window.renderLiveKits === 'function') {
          window.renderLiveKits();
        }
      });
    }

    // Home page
    if (!p || p === 'index.html') {
      const heroInlineVid = document.getElementById('hero-inline-video');
      if (heroInlineVid) {
        heroInlineVid.play().catch(() => { });
      }
    }

    // Common initializations across all pages
    injectBreakingNewsBanner();
    if (typeof window.initMakerBlueprints === 'function') window.initMakerBlueprints();
    if (typeof initCarouselDots === 'function') initCarouselDots();
    if (typeof initGalleryFilters === 'function') initGalleryFilters();
    if (typeof updateNavCartBadges === 'function') updateNavCartBadges();
    if (typeof ensureNavAuthBtn === 'function') ensureNavAuthBtn();
    if (typeof updateAuthUI === 'function') updateAuthUI();
    updateCouponUI();
    wireUniversalTriggers();
  }

  async function navigateTo(targetUrl, targetHash, isPopState = false) {
    if (isTransitioningPage) return;

    const currentPath = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
    const targetUrlObj = new URL(targetUrl, window.location.href);
    const targetPath = (targetUrlObj.pathname.split('/').pop() || 'index.html').toLowerCase();
    const hash = targetHash !== undefined ? targetHash : targetUrlObj.hash;

    // If navigating to an anchor on the same page, smoothly scroll to card
    if (currentPath === targetPath && hash) {
      if (!isPopState) {
        window.history.pushState(null, '', targetUrlObj.pathname + hash);
      }
      if (window.scrollToCard) {
        window.scrollToCard(hash, 14);
      }
      return;
    }

    isTransitioningPage = true;

    // Immediately highlight target tab in bottom navigation bar
    updateActiveNavState(targetPath);

    // Close any open drawers/modals cleanly on page transition
    document.body.style.overflow = '';
    if (typeof closeMobileNav === 'function') closeMobileNav();
    if (typeof closeKitDetailModal === 'function') closeKitDetailModal();
    if (typeof closeVideoModal === 'function') closeVideoModal();
    if (typeof closePdfModal === 'function') closePdfModal();

    try {
      const main = document.getElementById('page-content');
      let cached = getCachedOrStoredPage(targetPath);

      // Start smooth leave glide right away
      const leavePromise = main
        ? new Promise(r => {
          main.classList.remove('gs-page-entering', 'gs-page-prep-enter');
          main.classList.add('gs-page-leaving');
          setTimeout(r, 125);
        })
        : Promise.resolve();

      if (!cached) {
        setNavProgress(45, true);
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null;
        const res = await fetch(targetUrlObj.pathname, controller ? { signal: controller.signal } : undefined);
        if (timeoutId) clearTimeout(timeoutId);
        if (!res.ok) throw new Error('Fetch status ' + res.status);
        setNavProgress(85, true);
        const html = await res.text();
        cached = storePageCache(targetPath, null, html);
        if (!cached) throw new Error('No #page-content container in target document');
      }

      await leavePromise;

      if (main) {
        main.classList.remove('gs-page-leaving');
        main.classList.add('gs-page-prep-enter');
      }

      document.title = cached.title;
      if (main) {
        main.innerHTML = cached.html;
      }

      if (!isPopState) {
        window.history.pushState(null, '', targetUrlObj.pathname + (hash || ''));
      }

      if (!hash) {
        window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
      }

      if (cached.doc) {
        executePageScripts(cached.doc);
      }
      reinitCurrentPage(targetPath, hash);

      if (hash) {
        setTimeout(() => {
          if (window.scrollToCard) window.scrollToCard(hash, 14);
        }, 60);
      }

      if (main) {
        // Trigger clean glide-in on next frame after DOM + scroll settle
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            main.classList.remove('gs-page-prep-enter');
            main.classList.add('gs-page-entering');
            setTimeout(() => {
              main.classList.remove('gs-page-entering');
            }, 250);
          });
        });
      }
      setNavProgress(100, false);
    } catch (err) {
      setNavProgress(100, false);
      const main = document.getElementById('page-content');
      if (main) main.classList.remove('gs-page-leaving', 'gs-page-prep-enter', 'gs-page-entering');
      console.warn('Seamless navigation fallback:', err);
      if (navigator.onLine === false && typeof showToast === 'function') {
        showToast('📶 Connection offline — reload once connected to view this page.');
      } else {
        window.location.href = targetUrl;
      }
    } finally {
      isTransitioningPage = false;
    }
  }

  function wireUniversalTriggers() {
    // 1. Cart triggers
    document.querySelectorAll('[data-open-cart], a[aria-label="Cart"], button[aria-label="Open cart"], a[href="shop.html"][aria-label="Cart"]').forEach(btn => {
      btn.onclick = function (e) {
        e.preventDefault();
        openCartDrawer(this);
      };
    });

    // 2. Video triggers
    document.querySelectorAll('button[aria-label="Play workshop reel"], button[aria-label="Play featured video"]').forEach(btn => {
      btn.onclick = function (e) {
        e.preventDefault();
        openVideoModal();
      };
    });

    // 3. Newsletter forms
    document.querySelectorAll('footer form, form.newsletter-form').forEach(f => {
      const emailInput = f.querySelector('input[type="email"]');
      if (emailInput && !f.dataset.wired) {
        f.dataset.wired = 'true';
        f.addEventListener('submit', function (e) {
          e.preventDefault();
          const email = emailInput.value.trim();
          if (email) {
            try {
              const subs = JSON.parse(localStorage.getItem('goodsoil_subscribers') || '[]');
              subs.push({ email, timestamp: new Date().toISOString() });
              localStorage.setItem('goodsoil_subscribers', JSON.stringify(subs));
            } catch (err) { }

            sendLeadToBackend({
              type: 'Newsletter Subscriber',
              email: email,
              format: 'Camp Dates Alert'
            });

            showToast('🎉 Thank you! ' + email + ' has been subscribed to camp dates.');
            emailInput.value = '';
          }
        });
      }
    });

    // 4. Smooth scroll triggers for #enquiry and #book
    document.querySelectorAll('a[href="#enquiry"]').forEach(a => {
      a.onclick = function (e) {
        const enq = document.getElementById('enquiry');
        if (enq) {
          e.preventDefault();
          window.scrollToCard(enq, 14);
        }
      };
    });
    document.querySelectorAll('a[href="#book"], a[href="classes.html#book"]').forEach(a => {
      a.onclick = function (e) {
        const currentPath = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
        if (currentPath.includes('classes')) {
          e.preventDefault();
          if (typeof window.scrollToBookingCard === 'function') window.scrollToBookingCard(e);
          else window.scrollToCard('#book', 14);
        }
      };
    });
  }

  // Accessible Enter/Space activation for interactive cards with role="button" tabindex="0"
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const btnCard = e.target && e.target.closest ? e.target.closest('[role="button"][tabindex="0"]') : null;
    if (!btnCard || btnCard.tagName === 'BUTTON' || btnCard.tagName === 'A') return;
    e.preventDefault();
    btnCard.click();
  });

  // Intercept internal link clicks document-wide for instantaneous, flicker-free transitions
  document.addEventListener('click', function (e) {
    const link = e.target.closest('a');
    if (!link) return;

    // Skip new window / modified clicks
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (link.target && link.target !== '_self') return;
    if (link.hasAttribute('download')) return;

    const href = link.getAttribute('href');
    if (!href || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('tel:') || href.includes('wa.me')) return;

    try {
      const targetUrl = new URL(link.href, window.location.href);
      if (targetUrl.origin !== window.location.origin) return;

      const targetPath = (targetUrl.pathname.split('/').pop() || 'index.html').toLowerCase();
      const isKnownPage = ['index.html', 'classes.html', 'curriculum.html', 'shop.html', ''].includes(targetPath);
      if (!isKnownPage) return;

      // Handle seamless transition!
      e.preventDefault();
      navigateTo(targetUrl.pathname, targetUrl.hash);
    } catch (err) { }
  });

  // Handle browser Back / Forward buttons seamlessly
  window.addEventListener('popstate', function () {
    const path = window.location.pathname.split('/').pop() || 'index.html';
    navigateTo(path, window.location.hash, true);
  });

  // Start pre-caching pages and wire initial universal triggers
  document.addEventListener('DOMContentLoaded', function () {
    prefetchPages();
    wireUniversalTriggers();
    updateActiveNavState();
  });

  // ─────────────────────────────────────────────────────────────
  // 7. INTERACTIVE ARDUINO BOARD ANATOMY & PROJECT BLUEPRINTS
  // ─────────────────────────────────────────────────────────────
  const ANATOMY_ORGANS = {
    power: {
      label: '1 · Power & Protection',
      text: '7–12V battery feeds high current straight to the motors while the 5V regulator & diode protect the Arduino brain.'
    },
    brain: {
      label: '2 · Arduino Brain (ATmega328P)',
      text: '16 MHz microcontroller reads sensor inputs thousands of times per second and runs student Block or C++ logic.'
    },
    driver: {
      label: '3 · Dual Motor Driver',
      text: 'L298N / TB6612 H-Bridge translates tiny 5V logic signals into forward, reverse, and PWM speed control for DC gearmotors.'
    },
    sensors: {
      label: '4 · Sensor Header (A0–A5 · D2–D13)',
      text: 'Plug-and-play pins accept ultrasonic sonar, IR arrays, flame sensors, LDR light cells, soil probes, or servos.'
    }
  };

  let bpPatCounter = 0;
  function bpSvgWrap(inner, showLegend = true) {
    const patId = `gsmBpGrid_${++bpPatCounter}`;
    return `<svg viewBox="0 0 340 206" xmlns="http://www.w3.org/2000/svg" style="font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;">
      <defs>
        <pattern id="${patId}" width="16" height="16" patternUnits="userSpaceOnUse">
          <path d="M 16 0 L 0 0 0 16" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="0.7"/>
        </pattern>
      </defs>
      <rect x="0" y="0" width="340" height="206" rx="8" fill="#181714"/>
      <rect x="0" y="0" width="340" height="206" rx="8" fill="url(#${patId})"/>
      ${inner}
      ${showLegend ? `
        <line x1="20" y1="191" x2="34" y2="191" stroke="#F5B82E" stroke-width="2.2"/>
        <text x="40" y="194" fill="#B8B4A9" font-size="8.5" font-weight="700">POWER</text>
        <line x1="100" y1="191" x2="114" y2="191" stroke="#4ADE80" stroke-width="2.2"/>
        <text x="120" y="194" fill="#B8B4A9" font-size="8.5" font-weight="700">SIGNAL</text>
        <line x1="184" y1="191" x2="198" y2="191" stroke="#FAF7F0" stroke-width="2.2"/>
        <text x="204" y="194" fill="#B8B4A9" font-size="8.5" font-weight="700">MOTOR / ACTUATOR</text>
      ` : ''}
    </svg>`;
  }

  function bpNode(x, y, w, h, title, sub, stroke = '#7A766D', fill = '#22201C', titleCol = '#FAF7F0', subCol = '#A6A195') {
    const cx = x + w / 2;
    const cy1 = sub ? y + h * 0.44 : y + h * 0.56;
    const cy2 = y + h * 0.76;
    return `<g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="1.35"/>
      <text x="${cx}" y="${cy1}" text-anchor="middle" fill="${titleCol}" font-size="9.5" font-weight="800">${title}</text>
      ${sub ? `<text x="${cx}" y="${cy2}" text-anchor="middle" fill="${subCol}" font-size="7.5" font-weight="600">${sub}</text>` : ''}
    </g>`;
  }

  function bpStandardProjectSvg(spec) {
    const hub = `
      <rect x="116" y="79" width="108" height="62" rx="7" fill="#18211B" stroke="#4ADE80" stroke-width="1.4"/>
      <rect x="124" y="86" width="92" height="21" rx="4" fill="#1F6B44" stroke="#86EFAC" stroke-width="1"/>
      <text x="170" y="100" text-anchor="middle" fill="#FFFFFF" font-size="9.5" font-weight="800">${spec.brainLabel || 'ARDUINO BRAIN'}</text>
      <rect x="124" y="111" width="92" height="19" rx="4" fill="#2A2413" stroke="#F5B82E" stroke-width="1.1"/>
      <text x="170" y="124" text-anchor="middle" fill="#FDE047" font-size="8.5" font-weight="800">${spec.driverLabel || 'MOTOR DRIVER'}</text>
      <text x="170" y="138" text-anchor="middle" fill="#86EFAC" font-size="7">GOOD SOIL CORE</text>
      <path d="M 80 42 L 106 42 L 106 94 L 116 94" fill="none" stroke="#F5B82E" stroke-width="1.8"/>
      ${bpNode(16, 26, 64, 30, spec.pwrTitle || '7-12 V', spec.pwrSub || 'BATTERY', '#F5B82E', '#2A2413', '#FDE047')}
      <line x1="116" y1="112" x2="72" y2="112" stroke="#FAF7F0" stroke-width="1.8"/>
      <line x1="224" y1="112" x2="268" y2="112" stroke="#FAF7F0" stroke-width="1.8"/>
      ${bpNode(12, 95, 60, 34, spec.leftTitle || 'MOTOR L', spec.leftSub || 'CHASSIS', '#8E8A7F')}
      ${bpNode(268, 95, 60, 34, spec.rightTitle || 'MOTOR R', spec.rightSub || 'CHASSIS', '#8E8A7F')}
    `;
    return bpSvgWrap(hub + spec.extraSvg);
  }

  const BLUEPRINT_PROJECTS = [
    {
      id: 'line-follower',
      badge: '01',
      eyebrow: 'PROJECT 01',
      level: 'BEGINNER → PRO',
      title: 'LINE FOLLOWER ROBOT',
      desc: 'Reads high-contrast paths using infrared emitters and steers smoothly.',
      steps: ['Mount IR bar up front', 'Calibrate black vs white', 'Tune steering loop'],
      tags: ['Analog sensing', 'PID control', 'PWM drive'],
      svg: bpStandardProjectSvg({
        extraSvg: `
          ${bpNode(110, 16, 120, 34, '8-CH IR SENSOR ARRAY', 'O  O  O  O  O  O  O  O', '#4ADE80', '#16281E', '#D9F99D', '#4ADE80')}
          <path d="M130 50 L142 79 M146 50 L153 79 M162 50 L164 79 M178 50 L176 79 M194 50 L187 79 M210 50 L198 79" stroke="#4ADE80" stroke-width="1.4"/>
          <path d="M138 141 L138 154 M202 141 L202 154" stroke="#4ADE80" stroke-width="1.4"/>
          <circle cx="138" cy="164" r="10" fill="#22201C" stroke="#7A766D" stroke-width="1.1"/>
          <text x="138" y="167" text-anchor="middle" fill="#FAF7F0" font-size="7.5" font-weight="700">L</text>
          <circle cx="202" cy="164" r="10" fill="#22201C" stroke="#7A766D" stroke-width="1.1"/>
          <text x="202" y="167" text-anchor="middle" fill="#FAF7F0" font-size="7.5" font-weight="700">R</text>
          <text x="170" y="167" text-anchor="middle" fill="#A6A195" font-size="7">CALIBRATE</text>
          <path d="M 266 164 Q 284 146 300 160 T 326 154" fill="none" stroke="#F5B82E" stroke-width="3" stroke-linecap="round"/>
          <text x="296" y="176" text-anchor="middle" fill="#8E8A7F" font-size="7">THE TRACK</text>
        `
      })
    },
    {
      id: 'obstacle-bot',
      badge: '02',
      eyebrow: 'PROJECT 02',
      level: 'BEGINNER FRIENDLY',
      title: 'OBSTACLE AVOIDER ROVER',
      desc: 'Fires ultrasonic sound pings to map nearby walls and steer around them.',
      steps: ['Mount sonar at front', 'Time ultrasonic echo', 'Turn clear at 15 cm'],
      tags: ['Distance sensing', 'Pulse timing', 'Reactive logic'],
      svg: bpStandardProjectSvg({
        extraSvg: `
          <path d="M 152 16 Q 170 6 188 16" fill="none" stroke="#4ADE80" stroke-width="1.5"/>
          <path d="M 158 21 Q 170 14 182 21" fill="none" stroke="#4ADE80" stroke-width="1.5"/>
          <rect x="132" y="25" width="76" height="28" rx="5" fill="#16281E" stroke="#4ADE80" stroke-width="1.35"/>
          <circle cx="150" cy="39" r="8" fill="#181714" stroke="#4ADE80" stroke-width="1.2"/>
          <circle cx="190" cy="39" r="8" fill="#181714" stroke="#4ADE80" stroke-width="1.2"/>
          <text x="216" y="42" text-anchor="start" fill="#86EFAC" font-size="8" font-weight="700">HC-SR04</text>
          <line x1="146" y1="53" x2="152" y2="79" stroke="#F5B82E" stroke-width="1.5"/>
          <line x1="162" y1="53" x2="164" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="184" y1="53" x2="178" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="194" y1="53" x2="188" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="170" y1="141" x2="170" y2="155" stroke="#4ADE80" stroke-width="1.5"/>
          <circle cx="170" cy="160" r="6" fill="#F5B82E"/>
          <text x="170" y="176" text-anchor="middle" fill="#A6A195" font-size="7.5">ALERT LED</text>
          <rect x="262" y="148" width="22" height="14" rx="3" fill="#22201C" stroke="#FAF7F0" stroke-width="1.1"/>
          <path d="M 290 150 Q 296 155 290 160 M 295 147 Q 303 155 295 163" fill="none" stroke="#4ADE80" stroke-width="1.3"/>
          <rect x="310" y="142" width="5" height="24" rx="1" fill="#F5B82E"/>
          <text x="292" y="176" text-anchor="middle" fill="#8E8A7F" font-size="7">15 CM → TURN</text>
        `
      })
    },
    {
      id: 'fire-bot',
      badge: '03',
      eyebrow: 'PROJECT 03',
      level: 'SENSORS + SAFETY',
      title: 'FIRE EXTINGUISHING BOT',
      desc: 'Spots open flame infrared rays, aims a servo nozzle, and sprays mist.',
      steps: ['Wire IR flame sensor', 'Mount pump + servo arm', 'Code aim & spray loop'],
      tags: ['IR flame spectrum', 'Relay switching', 'Autonomous aim'],
      svg: bpStandardProjectSvg({
        extraSvg: `
          ${bpNode(115, 22, 110, 30, 'IR FLAME SENSOR', '760–1100 nm DETECTOR', '#F5B82E', '#2A2413', '#FDE047', '#F5B82E')}
          <line x1="142" y1="52" x2="148" y2="79" stroke="#F5B82E" stroke-width="1.5"/>
          <line x1="170" y1="52" x2="170" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="196" y1="52" x2="192" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="170" y1="141" x2="170" y2="152" stroke="#FAF7F0" stroke-width="1.6"/>
          ${bpNode(118, 152, 104, 24, '5V PUMP + SERVO', 'RELAY WATER NOZZLE', '#4ADE80', '#16281E', '#D9F99D', '#86EFAC')}
          <path d="M 278 164 C 276 154 282 146 286 142 C 288 150 293 156 290 164 Z" fill="#F5B82E"/>
          <path d="M 300 156 Q 312 148 324 152 M 300 159 Q 313 158 325 162" fill="none" stroke="#4ADE80" stroke-width="1.4" stroke-dasharray="2 2"/>
          <text x="298" y="176" text-anchor="middle" fill="#8E8A7F" font-size="7">FLAME → SPRAY</text>
        `
      })
    },
    {
      id: 'soil-monitor',
      badge: '04',
      eyebrow: 'PROJECT 04',
      level: 'ECO & AGRI-STEM',
      title: 'SMART SOIL & NIGHT AUTO',
      desc: 'Reads pot moisture or ambient darkness to trigger water pumps or lamps.',
      steps: ['Probe soil or LDR sensor', 'Set analog threshold', 'Trigger pump / lamp relay'],
      tags: ['Voltage dividers', 'Threshold logic', 'Agri-tech automation'],
      svg: bpSvgWrap(`
        <rect x="116" y="79" width="108" height="62" rx="7" fill="#18211B" stroke="#4ADE80" stroke-width="1.4"/>
        <text x="170" y="106" text-anchor="middle" fill="#FFFFFF" font-size="10" font-weight="800">ARDUINO BRAIN</text>
        <text x="170" y="121" text-anchor="middle" fill="#F5B82E" font-size="8" font-weight="700">ANALOG A0 / A1</text>
        <text x="170" y="134" text-anchor="middle" fill="#86EFAC" font-size="7">IF DRY &lt; 30% → RELAY</text>
        <path d="M 80 42 L 106 42 L 106 94 L 116 94" fill="none" stroke="#F5B82E" stroke-width="1.8"/>
        ${bpNode(16, 26, 64, 30, '5-9 V', 'USB / CELL', '#F5B82E', '#2A2413', '#FDE047')}
        ${bpNode(115, 22, 110, 32, 'SOIL PROBE + LDR', 'MOISTURE & DUSK', '#4ADE80', '#16281E', '#D9F99D', '#4ADE80')}
        <line x1="150" y1="54" x2="154" y2="79" stroke="#4ADE80" stroke-width="1.6"/>
        <line x1="190" y1="54" x2="186" y2="79" stroke="#4ADE80" stroke-width="1.6"/>
        <line x1="116" y1="112" x2="78" y2="112" stroke="#FAF7F0" stroke-width="1.8"/>
        <line x1="224" y1="112" x2="262" y2="112" stroke="#FAF7F0" stroke-width="1.8"/>
        ${bpNode(12, 94, 66, 36, 'WATER PUMP', 'DUSK RELAY', '#4ADE80', '#16281E', '#D9F99D')}
        ${bpNode(262, 94, 66, 36, 'GLOW LAMP', 'ALERT BUZZER', '#F5B82E', '#2A2413', '#FDE047')}
        <rect x="272" y="148" width="44" height="16" rx="4" fill="#22201C" stroke="#7A766D"/>
        <rect x="275" y="151" width="16" height="10" rx="2" fill="#4ADE80"/>
        <text x="294" y="176" text-anchor="middle" fill="#8E8A7F" font-size="7">DRY &lt; 30% → ON</text>
      `)
    },
    {
      id: 'rc-tank',
      badge: '05',
      eyebrow: 'PROJECT 05',
      level: 'PURE FUN',
      title: 'WIRELESS RC CHAIN TANK',
      desc: 'Steer metal crawler tracks remotely via RF PCB or Bluetooth phone pad.',
      steps: ['Wire RF / HC-05 link', 'Pair wireless controller', 'Map tank steer speed'],
      tags: ['Serial packets', 'Wireless RF / BT', 'Track steering'],
      svg: bpStandardProjectSvg({
        leftTitle: 'TRACK L',
        leftSub: 'GEARBOX',
        rightTitle: 'TRACK R',
        rightSub: 'GEARBOX',
        extraSvg: `
          ${bpNode(128, 22, 84, 30, 'RF / HC-05 LINK', '2.4G / SERIAL RX', '#4ADE80', '#16281E', '#D9F99D', '#4ADE80')}
          <path d="M 218 26 Q 228 37 218 48 M 225 22 Q 238 37 225 52" fill="none" stroke="#4ADE80" stroke-width="1.4"/>
          ${bpNode(260, 20, 44, 42, 'REMOTE', 'PCB PAD', '#F5B82E', '#2A2413', '#FDE047')}
          <line x1="146" y1="52" x2="152" y2="79" stroke="#F5B82E" stroke-width="1.5"/>
          <line x1="168" y1="52" x2="168" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="192" y1="52" x2="188" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="170" y1="141" x2="170" y2="154" stroke="#4ADE80" stroke-width="1.5"/>
          <circle cx="170" cy="160" r="6" fill="#F5B82E"/>
          <text x="170" y="176" text-anchor="middle" fill="#A6A195" font-size="7.5">LINKED</text>
          <path d="M 288 144 h 10 v 8 h 8 v 10 h -8 v 8 h -10 v -8 h -8 v -10 h 8 z" fill="none" stroke="#F5B82E" stroke-width="1.4"/>
          <text x="293" y="179" text-anchor="middle" fill="#8E8A7F" font-size="7">D-PAD CTRL</text>
        `
      })
    },
    {
      id: 'soccer-bot',
      badge: '06',
      eyebrow: 'PROJECT 06',
      level: 'CODING + COMPETITION',
      title: 'BLOCK-CODED SOCCER BOT',
      desc: 'Snap a micro-servo gripper onto your bot and write blocks to dribble & shoot.',
      steps: ['Snap P0090 servo head', 'Code trigger blocks', 'Drive, grip & kick'],
      tags: ['MicroBlocks / C++', 'Servo PWM', 'Competition bot'],
      svg: bpStandardProjectSvg({
        brainLabel: 'MICROBLOCKS BRAIN',
        extraSvg: `
          ${bpNode(118, 22, 104, 30, 'MICRO SERVO P0090', 'GRIPPER + KICKER', '#4ADE80', '#16281E', '#D9F99D', '#4ADE80')}
          <line x1="148" y1="52" x2="152" y2="79" stroke="#F5B82E" stroke-width="1.5"/>
          <line x1="172" y1="52" x2="172" y2="79" stroke="#4ADE80" stroke-width="1.5"/>
          <line x1="192" y1="52" x2="188" y2="79" stroke="#FAF7F0" stroke-width="1.5"/>
          <circle cx="142" cy="160" r="8" fill="#16281E" stroke="#4ADE80" stroke-width="1.1"/>
          <text x="142" y="163" text-anchor="middle" fill="#FAF7F0" font-size="7.5" font-weight="700">A</text>
          <circle cx="198" cy="160" r="8" fill="#16281E" stroke="#4ADE80" stroke-width="1.1"/>
          <text x="198" y="163" text-anchor="middle" fill="#FAF7F0" font-size="7.5" font-weight="700">B</text>
          <line x1="142" y1="141" x2="142" y2="152" stroke="#4ADE80" stroke-width="1.4"/>
          <line x1="198" y1="141" x2="198" y2="152" stroke="#4ADE80" stroke-width="1.4"/>
          <text x="170" y="176" text-anchor="middle" fill="#A6A195" font-size="7">ONBOARD BTNS</text>
          <circle cx="282" cy="156" r="8" fill="#F5B82E"/>
          <path d="M 294 156 L 314 150 M 310 147 L 315 150 L 311 154" stroke="#4ADE80" stroke-width="1.6" fill="none"/>
          <rect x="318" y="143" width="6" height="22" fill="none" stroke="#FAF7F0" stroke-width="1.4"/>
          <text x="298" y="176" text-anchor="middle" fill="#8E8A7F" font-size="7">KICK → GOAL</text>
        `
      })
    }
  ];

  function buildCoverCardHTML() {
    const chips = [
      { label: 'Line Follower', target: 2 },
      { label: 'Obstacle Rover', target: 3, accent: true },
      { label: 'Fire Extinguisher', target: 4, accent: true },
      { label: 'Soil Monitor', target: 5 },
      { label: 'RC Chain Tank', target: 6 },
      { label: 'Soccer Servo Bot', target: 7, accent: true },
      { label: 'Night Lamp Auto', target: 5 },
      { label: '+ Start Building', target: 8 }
    ];
    return `
      <div class="gsm-bp-card" data-bp-index="0">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
          <span class="gsm-bp-pill">ROBOT CONTROLLER BRAIN</span>
          <span class="gsm-bp-num">ALL</span>
        </div>
        <div>
          <h3 style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 800; font-size: 27px; line-height: 1.02; letter-spacing: -0.02em; color: #1C1B18;">ONE BOARD.</h3>
          <div style="display: inline-block; margin-top: 4px; background: #1F6B44; color: #F5B82E; border: 2px solid #1C1B18; box-shadow: 3px 3px 0 #1C1B18; padding: 2px 10px; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 800; font-size: 24px; line-height: 1.05;">20+ REAL BUILDS</div>
        </div>
        <div class="gsm-bp-mat" style="margin-top: 2px;">
          <span class="gsm-bp-tape-l"></span>
          <span class="gsm-bp-tape-r"></span>
          <div class="gsm-bp-board" style="padding: 10px;">
            <svg viewBox="0 0 340 164" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <pattern id="gsmCoverGrid" width="16" height="16" patternUnits="userSpaceOnUse">
                  <path d="M 16 0 L 0 0 0 16" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="0.7"/>
                </pattern>
              </defs>
              <rect width="340" height="164" rx="6" fill="#181714"/>
              <rect width="340" height="164" rx="6" fill="url(#gsmCoverGrid)"/>
              <!-- Magnifier Ring -->
              <circle cx="170" cy="80" r="64" fill="rgba(255,255,255,0.03)" stroke="#D4CFC4" stroke-width="4.5"/>
              <circle cx="170" cy="80" r="60" fill="none" stroke="#1C1B18" stroke-width="1.5"/>
              <line x1="215" y1="125" x2="255" y2="162" stroke="#D4CFC4" stroke-width="9" stroke-linecap="round"/>
              <!-- Carrier Board PCB -->
              <rect x="122" y="38" width="96" height="84" rx="7" fill="#1F6B44" stroke="#F5B82E" stroke-width="1.4"/>
              <!-- Screw Terminals -->
              <rect x="115" y="46" width="12" height="18" rx="2" fill="#4ADE80" stroke="#1C1B18"/>
              <rect x="115" y="92" width="12" height="18" rx="2" fill="#4ADE80" stroke="#1C1B18"/>
              <rect x="213" y="92" width="12" height="18" rx="2" fill="#4ADE80" stroke="#1C1B18"/>
              <!-- Arduino Nano Module -->
              <rect x="134" y="45" width="72" height="28" rx="4" fill="#143A26" stroke="#86EFAC" stroke-width="1"/>
              <rect x="158" y="51" width="16" height="16" rx="2" fill="#181714"/>
              <rect x="196" y="53" width="12" height="12" rx="2" fill="#F5B82E"/>
              <text x="170" y="69" text-anchor="middle" fill="#FFFFFF" font-size="6.5" font-weight="800" font-family="monospace">ARDUINO BRAIN</text>
              <!-- Motor Driver Module -->
              <rect x="136" y="82" width="54" height="30" rx="4" fill="#2A2413" stroke="#F5B82E" stroke-width="1"/>
              <rect x="154" y="90" width="18" height="14" rx="2" fill="#181714"/>
              <text x="163" y="109" text-anchor="middle" fill="#FDE047" font-size="6" font-weight="800" font-family="monospace">MOTOR DRIVER</text>
              <!-- Status LED Glow -->
              <circle cx="201" cy="90" r="4" fill="#F5B82E"/>
              <circle cx="201" cy="90" r="9" fill="#F5B82E" opacity="0.25"/>
              <circle cx="144" cy="116" r="4" fill="#D4CFC4"/>
            </svg>
          </div>
        </div>
        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 2px;">
          ${chips.map(c => `<button type="button" class="gsm-bp-chip-link ${c.accent ? 'accent' : ''}" onclick="jumpBlueprintCard(${c.target})">${c.label} &rarr;</button>`).join('')}
        </div>
        <div style="margin-top: auto; padding-top: 4px; font-size: 12px; font-weight: 700; color: #55524A; display: flex; justify-content: space-between; align-items: center;">
          <span>Tap any build chip to jump</span>
          <button type="button" onclick="slideCarousel('blueprint-slider', 1)" style="background: #1C1B18; color: #F5B82E; border: 0; border-radius: 999px; padding: 5px 12px; font: 800 11.5px 'DM Sans', sans-serif; cursor: pointer;">Swipe Next &rarr;</button>
        </div>
      </div>
    `;
  }

  function buildAnatomyCardHTML() {
    const svg = bpSvgWrap(`
      ${bpNode(16, 16, 70, 32, 'BATTERY', '7–12 V PACK', '#7A766D')}
      ${bpNode(96, 16, 62, 32, 'SWITCH', 'ON / OFF', '#7A766D')}
      ${bpNode(168, 16, 68, 32, 'DIODE', 'SAFE POLARITY', '#7A766D')}
      ${bpNode(246, 16, 78, 32, '5 V REG', 'CLEAN OUTPUT', '#F5B82E', '#2A2413', '#FDE047')}
      <line x1="86" y1="32" x2="96" y2="32" stroke="#FAF7F0" stroke-width="1.3"/>
      <line x1="158" y1="32" x2="168" y2="32" stroke="#FAF7F0" stroke-width="1.3"/>
      <line x1="236" y1="32" x2="246" y2="32" stroke="#FAF7F0" stroke-width="1.3"/>
      <path d="M 46 48 L 46 130" stroke="#F5B82E" stroke-width="1.7"/>
      <text x="54" y="92" fill="#F5B82E" font-size="8" font-weight="800">VM</text>
      <path d="M 284 48 L 284 90 L 236 90" fill="none" stroke="#F5B82E" stroke-width="1.7"/>
      <text x="292" y="75" fill="#F5B82E" font-size="8" font-weight="800">5 V</text>
      ${bpNode(104, 72, 132, 36, 'ARDUINO BRAIN', 'ATmega328P · 16 MHz', '#4ADE80', '#16281E', '#FFFFFF', '#FDE047')}
      <path d="M 122 108 L 122 120 L 68 120 L 68 130" fill="none" stroke="#4ADE80" stroke-width="1.5"/>
      <text x="94" y="116" text-anchor="middle" fill="#4ADE80" font-size="7.5" font-weight="700">PWM + DIR</text>
      <line x1="170" y1="108" x2="170" y2="130" stroke="#4ADE80" stroke-width="1.5"/>
      <text x="199" y="122" fill="#4ADE80" font-size="7.5" font-weight="700">SIGNAL BUS</text>
      <path d="M 220 108 L 220 120 L 278 120 L 278 130" fill="none" stroke="#4ADE80" stroke-width="1.5"/>
      ${bpNode(16, 130, 102, 32, 'MOTOR DRIVER', 'L298N / TB6612', '#F5B82E', '#2A2413', '#FDE047')}
      ${bpNode(124, 130, 96, 32, 'A0–A5 · D2–D13', '5V + GND PINS', '#7A766D')}
      ${bpNode(228, 130, 96, 32, 'USB + I/O BUS', 'BLOCKS / C++ / RF', '#7A766D')}
      ${bpNode(16, 169, 48, 25, 'MTR L', '', '#8E8A7F')}
      ${bpNode(70, 169, 48, 25, 'MTR R', '', '#8E8A7F')}
      ${bpNode(124, 169, 96, 25, 'IR · SONAR · FLAME', '', '#4ADE80', '#16281E', '#D9F99D')}
      ${bpNode(228, 169, 96, 25, 'LED · SERVO · PUMP', '', '#8E8A7F')}
    `, false);

    return `
      <div class="gsm-bp-card" data-bp-index="1">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="gsm-bp-pill">THE ANATOMY</span>
            <span style="font-size: 11px; font-weight: 800; color: #55524A; letter-spacing: 0.04em;">CLASS 03 · 5 ROBOT ORGANS</span>
          </div>
          <span class="gsm-bp-num">00</span>
        </div>
        <div>
          <h3 style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 800; font-size: 25px; line-height: 1.05; letter-spacing: -0.02em; color: #1C1B18;">INSIDE <span style="background: #F5B82E; padding: 0 6px;">THE BOARD.</span></h3>
        </div>
        <div class="gsm-bp-mat">
          <span class="gsm-bp-tape-l"></span>
          <span class="gsm-bp-tape-r"></span>
          <div class="gsm-bp-board">${svg}</div>
        </div>
        <div style="display: flex; flex-wrap: wrap; gap: 5px;">
          ${Object.keys(ANATOMY_ORGANS).map((k, idx) => `
            <button type="button" class="gsm-bp-organ-btn ${idx === 0 ? 'active' : ''}" onclick="selectAnatomyOrgan('${k}', this)">${k.charAt(0).toUpperCase() + k.slice(1)}</button>
          `).join('')}
        </div>
        <div id="gsm-anatomy-readout" style="background: #FFFFFF; border: 1.5px solid #1C1B18; border-radius: 12px; padding: 9px 11px; font-size: 12px; line-height: 1.4; color: #3A3832;">
          <strong style="color: #1F6B44;">${ANATOMY_ORGANS.power.label}:</strong> ${ANATOMY_ORGANS.power.text}
        </div>
        <div style="margin-top: auto; font-size: 12.5px; font-weight: 800; color: #1C1B18; text-align: center;">
          Same hardware. Swap parts + code = <span style="background: #F5B82E; padding: 1px 6px; border: 1px solid #1C1B18;">new robot</span>
        </div>
      </div>
    `;
  }

  function buildProjectCardHTML(p, cardIdx) {
    return `
      <div class="gsm-bp-card" data-bp-index="${cardIdx}">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="gsm-bp-pill">${p.eyebrow}</span>
            <span style="font-size: 11px; font-weight: 800; color: #55524A; letter-spacing: 0.04em;">${p.level}</span>
          </div>
          <span class="gsm-bp-num">${p.badge}</span>
        </div>
        <div>
          <h3 style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 800; font-size: 24px; line-height: 1.05; letter-spacing: -0.02em; color: #1C1B18;">${p.title}</h3>
          <p style="margin: 4px 0 0; font-size: 12.5px; color: #4A4740; line-height: 1.4;">${p.desc}</p>
        </div>
        <div class="gsm-bp-mat">
          <span class="gsm-bp-tape-l"></span>
          <span class="gsm-bp-tape-r"></span>
          <div class="gsm-bp-board">${p.svg}</div>
        </div>
        <div class="gsm-bp-steps">
          ${p.steps.map((s, idx) => `
            <div class="gsm-bp-step">
              <span class="gsm-bp-step-dot">${idx + 1}</span>
              <span>${s}</span>
            </div>
          `).join('')}
        </div>
        <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: auto; padding-top: 2px;">
          <span class="gsm-bp-pill" style="font-size: 10px; padding: 2px 7px;">YOU LEARN</span>
          ${p.tags.map(t => `<span class="gsm-bp-tag">${t}</span>`).join('')}
        </div>
      </div>
    `;
  }

  function buildStartBuildingCardHTML(cardIdx) {
    return `
      <div class="gsm-bp-card" data-bp-index="${cardIdx}">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
          <span class="gsm-bp-pill">YOUR TURN</span>
          <span class="gsm-bp-num" style="background: #F5B82E; color: #1C1B18;">GO</span>
        </div>
        <div>
          <h3 style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 800; font-size: 26px; line-height: 1.05; letter-spacing: -0.02em; color: #1C1B18;">START <span style="background: #F5B82E; padding: 0 6px;">BUILDING.</span></h3>
          <p style="margin: 4px 0 0; font-size: 12.5px; color: #4A4740; line-height: 1.4;">Build with mentors at our Delhi NCR lab or start with a take-home robotics kit.</p>
        </div>
        <div class="gsm-bp-mat">
          <span class="gsm-bp-tape-l"></span>
          <span class="gsm-bp-tape-r"></span>
          <div style="position: relative; border-radius: 10px; overflow: hidden; height: 126px; background: #181714; transform: rotate(0.8deg);">
            <img src="images/stem-kit-robot-rover.jpg" alt="Good Soil Makers Robotics Build" loading="lazy" style="width: 100%; height: 100%; object-fit: cover; opacity: 0.9;">
            <span style="position: absolute; top: 8px; left: 8px; background: #F5B82E; color: #1C1B18; border: 1.5px solid #1C1B18; padding: 2px 8px; font-size: 10px; font-weight: 800;">AGES 7–14+ TRACK</span>
            <span style="position: absolute; bottom: 8px; right: 8px; background: #1F6B44; color: #FFFFFF; border: 1.5px solid #1C1B18; padding: 2px 8px; font-size: 10px; font-weight: 800;">HANDS-ON LAB</span>
          </div>
        </div>
        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;">
          <div style="background: #FFFFFF; border: 1.5px solid #1C1B18; box-shadow: 2px 2px 0 #1C1B18; padding: 10px; display: flex; flex-direction: column; gap: 4px;">
            <strong style="font-family: 'Bricolage Grotesque', sans-serif; font-size: 14px;">STUDIO LABS</strong>
            <span style="font-size: 10.5px; font-weight: 800; color: #1F6B44;">MENTOR + TOOLS</span>
            <span style="font-size: 11px; color: #55524A; line-height: 1.35;">All sensors, boards &amp; soldering gear included in weekend classes.</span>
          </div>
          <div style="background: #FFFFFF; border: 1.5px solid #1C1B18; box-shadow: 2px 2px 0 #1C1B18; padding: 10px; display: flex; flex-direction: column; gap: 4px;">
            <strong style="font-family: 'Bricolage Grotesque', sans-serif; font-size: 14px;">MAKER KITS</strong>
            <span style="font-size: 10.5px; font-weight: 800; color: #8A4B2A;">UNBOX + WIRE</span>
            <span style="font-size: 11px; color: #55524A; line-height: 1.35;">Curated Arduino &amp; rover kits your child keeps building with at home.</span>
          </div>
        </div>
        <div style="display: flex; flex-direction: column; gap: 6px; margin-top: auto;">
          <a href="classes.html#book" style="min-height: 40px; width: 100%; border-radius: 999px; background: #1C1B18; color: #F5B82E; text-decoration: none; font: 800 13px 'DM Sans', sans-serif; display: inline-flex; align-items: center; justify-content: center;">Book a Trial Lab Class &rarr;</a>
          <a href="shop.html" style="min-height: 36px; width: 100%; border-radius: 999px; border: 1.5px solid #1C1B18; background: #FFFFFF; color: #1C1B18; text-decoration: none; font: 700 12.5px 'DM Sans', sans-serif; display: inline-flex; align-items: center; justify-content: center;">Browse 380+ STEM Kits &rarr;</a>
        </div>
      </div>
    `;
  }

  window.selectAnatomyOrgan = function (key, btn) {
    const info = ANATOMY_ORGANS[key];
    if (!info) return;
    const box = document.getElementById('gsm-anatomy-readout');
    if (box) {
      box.innerHTML = `<strong style="color: #1F6B44;">${info.label}:</strong> ${info.text}`;
    }
    const btns = btn ? btn.parentElement.querySelectorAll('.gsm-bp-organ-btn') : [];
    btns.forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
  };

  window.jumpBlueprintCard = function (idx) {
    const slider = document.getElementById('blueprint-slider');
    if (!slider) return;
    const card = slider.querySelector(`[data-bp-index="${idx}"]`);
    if (card) {
      const targetLeft = Math.max(0, card.offsetLeft - 8);
      slider.scrollTo({ left: targetLeft, behavior: 'smooth' });
    }
    const studio = document.getElementById('gsm-blueprint-studio');
    if (studio) {
      studio.querySelectorAll('.gsm-bp-jump-pill').forEach((p, i) => {
        p.classList.toggle('active', i === idx);
      });
    }
  };

  window.initMakerBlueprints = function () {
    const mount = document.getElementById('gsm-blueprint-studio');
    if (!mount) return;
    if (mount.dataset.gsmBpInit === '1') return;
    mount.dataset.gsmBpInit = '1';
    mount.classList.add('gsm-bp-section');

    const navLabels = [
      '00 · One Board',
      'Anatomy',
      '01 · Line Follower',
      '02 · Obstacle Bot',
      '03 · Fire Extinguisher',
      '04 · Soil & Night',
      '05 · RC Tank',
      '06 · Soccer Bot',
      'Start Building'
    ];

    const p = (window.location.pathname || '').toLowerCase();
    const ctxHref = p.includes('curriculum') ? 'shop.html' : (p.includes('shop') ? 'classes.html#book' : 'curriculum.html');
    const ctxText = p.includes('curriculum') ? 'Explore Builder Kits &rarr;' : (p.includes('shop') ? 'Book a Studio Trial &rarr;' : 'Full 25-Class Syllabus &rarr;');

    const cardsHtml = [
      buildCoverCardHTML(),
      buildAnatomyCardHTML(),
      ...BLUEPRINT_PROJECTS.map((p, i) => buildProjectCardHTML(p, i + 2)),
      buildStartBuildingCardHTML(BLUEPRINT_PROJECTS.length + 2)
    ].join('');

    mount.innerHTML = `
      <div class="mobile-compact" style="max-width: 1280px; margin: 0 auto; padding: 64px 24px 68px; display: flex; flex-direction: column; gap: 22px;">
        <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 16px;">
          <div style="display: flex; flex-direction: column; gap: 8px; max-width: 720px;">
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span class="gsm-bp-pill">BLUEPRINT SERIES · CURRICULUM &amp; KITS</span>
              <span style="font-size: 12.5px; font-weight: 700; color: #8A4B2A;">Swipe or tap any build schematic</span>
            </div>
            <h2 class="mobile-title" style="margin: 0; font-family: 'Bricolage Grotesque', sans-serif; font-weight: 800; font-size: clamp(28px, 4vw, 46px); letter-spacing: -0.03em; line-height: 1.04; color: #1C1B18;">
              One Arduino Brain. Twenty+ Real Builds.
            </h2>
            <p style="margin: 0; font-size: 15.5px; color: #4A4740; line-height: 1.5;">
              See the exact hardware anatomy and wiring schematics behind our robotics &amp; electronics classes — swap a sensor and upload new logic to build a completely new machine.
            </p>
          </div>
          <a href="${ctxHref}" style="font-weight: 800; font-size: 14px; color: #1F6B44; text-decoration: none; white-space: nowrap;">${ctxText}</a>
        </div>

        <div class="gsm-bp-jump-strip" role="tablist" aria-label="Blueprint slides">
          ${navLabels.map((lbl, idx) => `<button type="button" role="tab" class="gsm-bp-jump-pill ${idx === 0 ? 'active' : ''}" onclick="jumpBlueprintCard(${idx})">${lbl}</button>`).join('')}
        </div>

        <div class="slider-container">
          <button type="button" class="slider-arrow slider-arrow-left" onclick="slideCarousel('blueprint-slider', -1)" aria-label="Previous blueprint" style="top: 50%;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 19l-7-7 7-7"/></svg>
          </button>

          <div id="blueprint-slider" class="slider-track" style="padding: 10px 4px 18px;">
            ${cardsHtml}
          </div>

          <button type="button" class="slider-arrow slider-arrow-right" onclick="slideCarousel('blueprint-slider', 1)" aria-label="Next blueprint" style="top: 50%;">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
          </button>
        </div>
      </div>
    `;

    const slider = document.getElementById('blueprint-slider');
    if (slider) {
      let scrollTimer;
      slider.addEventListener('scroll', () => {
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(() => {
          const first = slider.querySelector('.gsm-bp-card');
          if (!first) return;
          const step = first.getBoundingClientRect().width + 20;
          const activeIdx = Math.min(navLabels.length - 1, Math.max(0, Math.round(slider.scrollLeft / step)));
          mount.querySelectorAll('.gsm-bp-jump-pill').forEach((p, i) => {
            p.classList.toggle('active', i === activeIdx);
          });
        }, 60);
      }, { passive: true });
    }
  };

  window.GoodSoilRouter = {
    navigateTo,
    prefetchPages,
    updateActiveNavState
  };

})();
