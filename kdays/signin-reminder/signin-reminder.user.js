// ==UserScript==
// @name         KDays 签到提示
// @namespace    https://bbs2.kdays.net/
// @version      1.0.1
// @description  在 KDays Next 首页导航栏显示签到状态提示
// @match        https://bbs2.kdays.net/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // 导航入口和自动签到只应在顶层页面执行。
  if (window.top !== window.self) return;

  const SIGNIN_PATH = '/plugin/task/signin';
  const SIGNIN_URL = new URL(SIGNIN_PATH, location.origin).href;
  const BUTTON_ID = 'kdays-signin-shortcut';
  const STYLE_ID = 'kdays-signin-shortcut-style';
  const SIGNED_DATE_KEY = 'kdays-signin-shortcut:signed-date';
  const INTENT_KEY = 'kdays-signin-shortcut:auto-signin';
  const INTENT_TTL = 2 * 60 * 1000;
  const WAIT_TIMEOUT = 20 * 1000;
  const REQUEST_TIMEOUT = 10 * 1000;

  let reconcileTimer;
  let statusCheckRunning = false;
  let autoSigninRunning = false;

  function chinaDate() {
    const parts = new Intl.DateTimeFormat('en', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const value = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return `${value.year}-${value.month}-${value.day}`;
  }

  function isHomePage() {
    return location.pathname === '/';
  }

  function isSigninPage() {
    return location.pathname.replace(/\/+$/, '') === SIGNIN_PATH;
  }

  function isLoggedIn() {
    return Boolean(document.querySelector('.app-header-bar .user-trigger'));
  }

  function readSignedDate() {
    try {
      return localStorage.getItem(SIGNED_DATE_KEY);
    } catch {
      return null;
    }
  }

  function rememberSignedToday() {
    try {
      localStorage.setItem(SIGNED_DATE_KEY, chinaDate());
    } catch {
      // 禁用本地存储时，当前页面仍可正常更新状态。
    }
    setButtonState('signed');
  }

  function hasSignedToday() {
    return readSignedDate() === chinaDate();
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${BUTTON_ID} {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        box-sizing: border-box;
        min-height: 34px;
        margin-left: 2px;
        padding: 6px 12px;
        border: 1px solid var(--color-warning-border, #fcd34d);
        border-radius: 6px;
        color: var(--color-warning-text, #92400e);
        background: var(--color-warning-bg, #fffbeb);
        font: inherit;
        font-size: 15px;
        line-height: 1.4;
        white-space: nowrap;
        cursor: pointer;
        transition: background-color .18s ease, border-color .18s ease, color .18s ease,
          box-shadow .18s ease, transform .18s ease;
      }

      #${BUTTON_ID}:hover:not(:disabled) {
        background: var(--color-warning-bg-hover, #fef3c7);
        box-shadow: 0 1px 3px rgba(146, 64, 14, .12);
        transform: translateY(-1px);
      }

      #${BUTTON_ID}:focus-visible {
        outline: 2px solid var(--color-primary, #1a73e8);
        outline-offset: 2px;
      }

      #${BUTTON_ID}[data-state="checking"] {
        border-color: var(--color-border, #e5e5e5);
        color: var(--color-text-tertiary, #888);
        background: var(--color-bg-secondary, #f8f9fa);
        cursor: wait;
      }

      #${BUTTON_ID}[data-state="signed"] {
        border-color: color-mix(in srgb, var(--color-primary, #1a73e8) 24%, var(--color-border, #e5e5e5));
        color: var(--color-text-tertiary, #888);
        background: var(--color-primary-light, #eef5ff);
        cursor: default;
        opacity: .82;
      }

      #${BUTTON_ID} .kdays-signin-icon {
        width: 1em;
        height: 1em;
        flex: none;
      }

      @media (prefers-reduced-motion: reduce) {
        #${BUTTON_ID} { transition: none; }
      }

      @media (max-width: 768px) {
        #${BUTTON_ID} {
          width: 34px;
          min-width: 34px;
          padding: 6px;
          gap: 0;
        }

        #${BUTTON_ID} span {
          display: none;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function iconFor(state) {
    if (state === 'signed') {
      return '<svg class="kdays-signin-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    }
    if (state === 'checking') {
      return '<svg class="kdays-signin-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" opacity=".28"/><path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    }
    return '<svg class="kdays-signin-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="m8 14 2 2 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function setButtonState(state) {
    const button = document.getElementById(BUTTON_ID);
    if (!button) return;

    const labels = {
      checking: '检查中…',
      ready: '签到',
      signed: '已签到',
    };
    const label = labels[state] || labels.ready;

    button.dataset.state = state;
    button.disabled = state !== 'ready';
    button.setAttribute('aria-label', label);
    button.title = state === 'checking' ? '正在确认今日签到状态' : label;
    button.innerHTML = `${iconFor(state)}<span>${label}</span>`;
  }

  function removeHomeElements() {
    document.getElementById(BUTTON_ID)?.remove();
  }

  function startSigninNavigation() {
    try {
      sessionStorage.setItem(INTENT_KEY, String(Date.now()));
    } catch {
      // sessionStorage 不可用时仍然跳转，但无法自动点击。
    }
    location.assign(SIGNIN_URL);
  }

  function mountHomeButton() {
    if (!isHomePage() || !isLoggedIn()) {
      removeHomeElements();
      return;
    }

    const pluginItem = document.querySelector('.app-header-bar .nav .plugin-nav-item');
    if (!pluginItem) return;

    ensureStyles();
    let button = document.getElementById(BUTTON_ID);
    if (!button) {
      button = document.createElement('button');
      button.id = BUTTON_ID;
      button.type = 'button';
      button.addEventListener('click', startSigninNavigation);
      pluginItem.after(button);
    } else if (button.previousElementSibling !== pluginItem) {
      pluginItem.after(button);
    }

    if (hasSignedToday()) {
      setButtonState('signed');
      return;
    }

    if (!statusCheckRunning && button.dataset.state !== 'ready') {
      setButtonState('checking');
      checkSigninStatus();
    }
  }

  function readCookie(name) {
    const prefix = `${name}=`;
    const raw = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix))
      ?.slice(prefix.length);
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  function getPublicApiKey() {
    const runtimeKey = window.__NUXT__?.config?.public?.apiKey;
    if (typeof runtimeKey === 'string' && runtimeKey) return runtimeKey;

    // Tampermonkey 的隔离环境可能看不到页面全局变量，改从公开内联配置读取。
    for (const script of document.scripts) {
      const source = script.textContent || '';
      const serializedKey =
        source.match(/apiKey\s*:\s*"([^"]+)"/)?.[1] ||
        source.match(/apiKey\s*:\s*'([^']+)'/)?.[1];
      if (serializedKey) return serializedKey;
    }
    return null;
  }

  async function fetchSigninStatus() {
    const apiKey = getPublicApiKey();
    const token = readCookie('kkr-token');
    if (!apiKey) throw new Error('无法读取页面公开的 API Key');
    if (!token) throw new Error('无法读取登录令牌');

    const [year, month] = chinaDate().split('-').map(Number);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
      const response = await fetch('/api/plugin/call?do=signInHistory', {
        method: 'POST',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': apiKey,
          'X-SIGN-TIME': String(Math.floor(Date.now() / 1000)),
          'X-TOKEN': token,
        },
        body: JSON.stringify({ year, month, p_name: 'task' }),
      });
      if (!response.ok) throw new Error(`签到状态请求失败：HTTP ${response.status}`);

      const payload = await response.json();
      if (payload?.code !== 0) {
        throw new Error(payload?.msg || `签到状态请求失败：code ${payload?.code}`);
      }
      return Boolean(payload.data?.last_sign);
    } finally {
      clearTimeout(timeout);
    }
  }

  async function checkSigninStatus() {
    statusCheckRunning = true;
    try {
      const signed = await fetchSigninStatus();
      if (!isHomePage() || !isLoggedIn()) return;
      if (signed) {
        rememberSignedToday();
      } else {
        setButtonState('ready');
      }
    } catch (error) {
      console.warn('[KDays 签到快捷入口] 无法读取签到状态：', error);
      if (isHomePage() && isLoggedIn()) {
        // 接口暂时不可用时仍保留入口，签到页会再次确认状态。
        setButtonState('ready');
      }
    } finally {
      statusCheckRunning = false;
    }
  }

  function pageSaysSigned(doc) {
    return Array.from(doc.querySelectorAll('main *')).some((element) => {
      const text = element.textContent?.trim();
      return text === '今天已签到' || text === '今日已签到';
    });
  }

  function findSigninButton(doc) {
    return Array.from(doc.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '立即签到',
    );
  }

  function usesTencentCaptcha() {
    return Boolean(
      window.TencentCaptcha ||
      document.querySelector('script[src^="https://ssl.captcha.qq.com/TCaptcha.js"]'),
    );
  }

  function readSigninIntent() {
    try {
      const createdAt = Number(sessionStorage.getItem(INTENT_KEY));
      if (!Number.isFinite(createdAt) || Date.now() - createdAt > INTENT_TTL) {
        sessionStorage.removeItem(INTENT_KEY);
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  function clearSigninIntent() {
    try {
      sessionStorage.removeItem(INTENT_KEY);
    } catch {
      // 无需处理。
    }
  }

  async function waitFor(condition, timeout = WAIT_TIMEOUT) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
      const result = condition();
      if (result) return result;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return null;
  }

  async function autoSigninIfRequested() {
    if (autoSigninRunning || !isSigninPage() || !readSigninIntent()) return;
    autoSigninRunning = true;

    try {
      const result = await waitFor(() => {
        if (pageSaysSigned(document)) return { signed: true };
        const button = findSigninButton(document);
        return button && !button.disabled ? { button } : null;
      });

      if (!result) return;
      clearSigninIntent();

      if (result.signed) {
        rememberSignedToday();
        return;
      }

      // 腾讯验证码需要真实用户激活；跳转后停留在签到页，不做任何操作。
      if (usesTencentCaptcha()) return;

      result.button.click();
      const confirmed = await waitFor(() => pageSaysSigned(document), WAIT_TIMEOUT);
      if (confirmed) rememberSignedToday();
    } finally {
      autoSigninRunning = false;
    }
  }

  function reconcile() {
    clearTimeout(reconcileTimer);
    reconcileTimer = window.setTimeout(() => {
      if (isHomePage()) {
        mountHomeButton();
      } else {
        removeHomeElements();
      }
      autoSigninIfRequested();
    }, 60);
  }

  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      window.dispatchEvent(new Event('kdays-userscript:navigation'));
      return result;
    };
  }

  window.addEventListener('popstate', reconcile);
  window.addEventListener('kdays-userscript:navigation', reconcile);
  new MutationObserver(reconcile).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  reconcile();
})();
