// ==UserScript==
// @name         Block App Deep Links (Shopee & TikTok Shop)
// @namespace    https://long.helper
// @version      1.2.0
// @description  Chặn intent/custom-scheme mở app Shopee & TikTok Shop, tự chuyển về bản web nếu có fallback_url
// @author       you
// @match        *://*/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  // === CẤU HÌNH NHANH (có thể sửa nếu muốn) ===
  // Nếu true: thay vì chặn hẳn, sẽ cố chuyển về URL web fallback (nếu có)
  const PREFER_WEB_FALLBACK = true;

  // Các scheme/app cần chặn
  const BLOCKED_SCHEMES = [
    /^intent:/i,
    /^shopee:/i,
    /^tiktok:/i,
    /^tiktokshop:/i,
    /^snssdk/i,          // TikTok/ByteDance family
    /^bytedance/i,
  ];

  // Một số domain rút gọn/đi link sâu thường gặp; nếu trả về intent:// sẽ bị chặn
  // (script vẫn hoạt động nếu không liệt kê hết — đây chỉ để bạn tham khảo)
  const KNOWN_DEEPLINK_MIDDLEMEN = [
    'onelink.me',        // AppsFlyer
    'app.adjust.com',
    'bit.ly',
    'go.isclix.com',
    't.co',
  ];

  // === CORE: nhận vào URL bất kỳ, trả về:
  // - string URL mới (để chuyển hướng an toàn trong web)
  // - false  -> chặn hoàn toàn (không điều hướng)
  // - null   -> giữ nguyên, không đụng tới
  function rewrite(url) {
    if (!url || typeof url !== 'string') return null;

    const trimmed = url.trim();

    // 1) Chặn các scheme bị cấm (app)
    for (const re of BLOCKED_SCHEMES) {
      if (re.test(trimmed)) {
        // Nếu là intent:// thì cố lấy browser_fallback_url
        if (/^intent:/i.test(trimmed) && PREFER_WEB_FALLBACK) {
          const fb = extractIntentFallback(trimmed);
          if (fb) {
            return fb;
          }
        }
        // Nếu là shopee://, tiktok://… thử bóc URL gốc nếu có query url=
        const decoded = extractUrlParam(trimmed, ['url', 'u', 'target', 'redirect', 'fallback']);
        if (decoded && isHttpUrl(decoded)) {
          return decoded;
        }
        return false; // chặn hẳn
      }
    }

    // 2) Nếu là http(s) nhưng có khả năng tự đẩy sang intent:// (qua fragment #Intent;…)
    //    hoặc dạng …?link=intent%3A%2F%2F…
    try {
      const u = new URL(trimmed, location.href);

      // Bóc các param có thể chứa deep link
      for (const p of ['url', 'u', 'target', 'redirect', 'fallback', 'browser_fallback_url', 'link']) {
        const val = u.searchParams.get(p);
        if (val && /^intent:/i.test(decodeURIComponent(val))) {
          const fb = extractIntentFallback(decodeURIComponent(val));
          if (fb) return fb;
          if (!PREFER_WEB_FALLBACK) return false;
        }
      }

      // Nếu là middleman (rút gọn/bộ đếm) và có param chứa link web -> đưa về web
      if (KNOWN_DEEPLINK_MIDDLEMEN.includes(u.hostname)) {
        const candidate =
          extractUrlParam(trimmed, ['url', 'u', 'target', 'redirect', 'fallback', 'browser_fallback_url', 'link']);
        if (candidate && isHttpUrl(candidate)) return candidate;
      }

      // Một số site nhúng fragment kiểu #Intent;scheme=...;S.browser_fallback_url=...
      if (u.hash && /#Intent;/.test(u.hash)) {
        const fb = extractIntentFallback('intent://' + u.host + u.pathname + u.search + u.hash);
        if (fb) return fb;
      }
    } catch (_) {
      // ignore parse errors
    }

    return null; // không thay đổi
  }

  function isHttpUrl(s) {
    try {
      const u = new URL(s);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  // Parse intent URI theo spec Android (#Intent;...;S.browser_fallback_url=...;end)
  function extractIntentFallback(intentUri) {
    // Mẫu: intent://host/path#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Fexample.com%2F...;end
    const hash = intentUri.split('#Intent;')[1];
    if (!hash) return null;

    // Tách các phần ;K=V;
    const parts = hash.split(';');
    let fallback = null;
    let scheme = null;

    for (const part of parts) {
      if (part.startsWith('S.browser_fallback_url=')) {
        const v = part.replace('S.browser_fallback_url=', '');
        try {
          fallback = decodeURIComponent(v);
        } catch {
          fallback = v;
        }
      } else if (part.startsWith('scheme=')) {
        scheme = part.replace('scheme=', '');
      }
    }

    // Nếu có fallback hợp lệ => dùng fallback
    if (fallback && isHttpUrl(fallback)) return fallback;

    // Nếu không có fallback nhưng có scheme=http(s), ta có thể tái tạo URL web
    try {
      const beforeHash = intentUri.split('#Intent;')[0]; // intent://host/path?query...
      if (scheme && /^https?$/i.test(scheme)) {
        return beforeHash.replace(/^intent:\/\//i, scheme + '://');
      }
    } catch (_) {}

    return null;
  }

  // Tìm giá trị URL trong chuỗi qua danh sách tên param thường gặp
  function extractUrlParam(s, keys) {
    try {
      // Nếu là chuỗi query thuần
      if (/^[^?]*\?/.test(s) || /^https?:/i.test(s)) {
        const u = new URL(s, location.href);
        for (const k of keys) {
          const val = u.searchParams.get(k);
          if (val) return decodeURIComponent(val);
        }
      }
      // Thử tìm trong toàn chuỗi: k=…
      for (const k of keys) {
        const re = new RegExp(`[?&#]${k}=([^&#]+)`, 'i');
        const m = s.match(re);
        if (m && m[1]) return decodeURIComponent(m[1]);
      }
    } catch (_) {}
    return null;
  }

  // ===== Interceptors =====

  // 1) Chặn click trên <a>
  addEventListener('click', function (e) {
    const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;

    const href = a.getAttribute('href') || '';
    const rep = rewrite(href);

    if (rep === false) {
      e.preventDefault();
      e.stopPropagation();
      console.debug('[Block App Deep Links] Blocked app link:', href);
      return;
    }
    if (typeof rep === 'string' && rep) {
      e.preventDefault();
      e.stopPropagation();
      console.debug('[Block App Deep Links] Rewrote to web:', rep);
      safeNavigate(rep, a.target);
    }
  }, true); // use capture để chặn sớm

  // 2) Chặn window.open
  const _open = window.open;
  window.open = function (url, target, features) {
    const rep = rewrite(String(url || ''));
    if (rep === false) {
      console.debug('[Block App Deep Links] Blocked window.open to app link:', url);
      return null;
    }
    return _open.call(window, rep || url, target, features);
  };

  // 3) Quan sát DOM để sửa các href mới thêm (SPA/quảng cáo)
  const mo = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes' && m.target && m.target.nodeName === 'A' && m.attributeName === 'href') {
        rewriteAnchor(m.target);
      } else {
        (m.addedNodes || []).forEach((node) => {
          if (node.nodeType !== 1) return;
          if (node.nodeName === 'A') rewriteAnchor(node);
          node.querySelectorAll && node.querySelectorAll('a[href]').forEach(rewriteAnchor);
        });
      }
    }
  });

  function rewriteAnchor(a) {
    try {
      const href = a.getAttribute('href') || '';
      const rep = rewrite(href);
      if (rep === false) {
        // Vô hiệu hóa link
        a.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); }, true);
        a.setAttribute('data-blocked-deeplink', '1');
        a.setAttribute('role', 'button');
        a.style.cursor = 'not-allowed';
      } else if (typeof rep === 'string' && rep) {
        a.setAttribute('href', rep);
        a.removeAttribute('target'); // giữ trong tab, hạn chế popup
        a.setAttribute('rel', 'noopener');
        a.setAttribute('data-rewritten-deeplink', '1');
      }
    } catch (_) {}
  }

  // Bắt đầu quan sát càng sớm càng tốt
  mo.observe(document.documentElement || document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['href'],
  });

  // 4) Dọn các <meta http-equiv="refresh"> trỏ tới app/intent
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('meta[http-equiv="refresh" i]').forEach((meta) => {
      const content = meta.getAttribute('content') || '';
      const m = content.match(/url=([^;]+)/i);
      if (m && m[1]) {
        const rep = rewrite(m[1].trim());
        if (rep === false) {
          meta.setAttribute('content', '0'); // vô hiệu hóa
        } else if (typeof rep === 'string' && rep) {
          meta.setAttribute('content', `0;url=${rep}`);
        }
      }
    });
  });

  // Điều hướng an toàn
  function safeNavigate(url, target) {
    try {
      if (!target || target === '_self') {
        location.href = url;
      } else {
        _open.call(window, url, target);
      }
    } catch {
      location.assign(url);
    }
  }

})();
