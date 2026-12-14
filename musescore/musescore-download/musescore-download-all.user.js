// ==UserScript==
// @name         MuseScore Download All Pages
// @name:zh-CN   MuseScore 下载全部页面
// @namespace    musescore-download-all
// @version      1.1.0
// @description  Add a button to MuseScore score pages that downloads every page as a ZIP of SVG/PNG files or a merged vector PDF.
// @description:zh-CN  在 MuseScore 谱面页面添加按钮，一键把当前谱面的所有页面打包成 ZIP 或合并为矢量 PDF 下载。
// @match        https://musescore.com/*
// @match        https://*.musescore.com/*
// @icon         https://musescore.com/favicon.ico
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      musescore.com
// @connect      s3w.musescore.com
// @connect      cdn.ustatik.com
// @require      https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js
// @require      https://cdn.jsdelivr.net/npm/svg2pdf.js@2.9.0/dist/svg2pdf.umd.min.js
// @run-at       document-idle
// @noframes
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  const WRAP_ID = 'ms-dl-all-wrap';
  const CONTROLS_ID = 'ms-dl-all-controls';
  const SWITCH_ID = 'ms-dl-all-switch';
  const BUTTON_ID = 'ms-dl-all-btn';
  const STATUS_ID = 'ms-dl-all-status';
  const STYLE_ID = 'ms-dl-all-style';
  const FORMAT_STORAGE_KEY = 'ms-dl-all-format';
  const CONCURRENCY = 4;
  const MAX_PAGES = 1000;
  const REQUEST_TIMEOUT = 30000;
  const A4_SHORT_EDGE_PT = 595.28;

  const ZH = /^zh/i.test(navigator.language || '');
  const T = ZH
    ? {
        idle: (fmt) => (fmt === 'pdf' ? '下载 PDF' : '下载 ZIP'),
        tooltip: (fmt) =>
          fmt === 'pdf'
            ? '把当前谱面的所有页面按顺序合并为矢量 PDF 下载'
            : '把当前谱面的所有页面打包成 ZIP 下载',
        formatGroupLabel: '下载格式',
        finding: '正在查找页面…',
        loading: (done, total) => `正在加载页面 ${done}/${total}…`,
        downloading: (done, total) => `下载中 ${done}/${total}…`,
        downloadingUnknown: (done) => `下载中 ${done} 页…`,
        packaging: '正在打包…',
        buildingPdf: (done, total) => `正在生成 PDF ${done}/${total}…`,
        done: (n) => `已下载 ${n} 页`,
        partial: (done, total) => `已下载 ${done}/${total} 页`,
        failed: '下载失败',
        saved: (name) => `已保存：${name}`,
        partialStatus: (done, total) =>
          `只获取到 ${done}/${total} 页，其余页面可能受访问限制或下载失败。`,
        error: (msg) => `下载失败：${msg}`,
        noSource: '未找到谱面图片，请刷新页面后重试。',
        noPages: '没有找到可下载的页面。',
        missingPage: (n) => `第 ${n} 页获取失败。`,
        tooMany: `页面数量超过 ${MAX_PAGES}，已停止。`,
        pdfLibMissing: 'PDF 转换库（jsPDF / svg2pdf.js）未加载，请检查脚本管理器或网络设置。',
        invalidSvg: (n) => `第 ${n} 页 SVG 解析失败。`,
      }
    : {
        idle: (fmt) => (fmt === 'pdf' ? 'Download PDF' : 'Download ZIP'),
        tooltip: (fmt) =>
          fmt === 'pdf'
            ? 'Merge every page of this score into one vector PDF'
            : 'Download every page of this score as one ZIP',
        formatGroupLabel: 'Download format',
        finding: 'Finding pages…',
        loading: (done, total) => `Loading page ${done}/${total}…`,
        downloading: (done, total) => `Downloading ${done}/${total}…`,
        downloadingUnknown: (done) => `Downloading ${done}…`,
        packaging: 'Packaging…',
        buildingPdf: (done, total) => `Building PDF ${done}/${total}…`,
        done: (n) => `Downloaded ${n} page${n === 1 ? '' : 's'}`,
        partial: (done, total) => `Downloaded ${done}/${total} pages`,
        failed: 'Download failed',
        saved: (name) => `Saved: ${name}`,
        partialStatus: (done, total) =>
          `Only ${done} of ${total} pages were accessible; the rest may be restricted or failed to download.`,
        error: (msg) => `Download failed: ${msg}`,
        noSource: 'Score image not found. Please refresh the page and try again.',
        noPages: 'No downloadable pages were found.',
        missingPage: (n) => `Could not fetch page ${n}.`,
        tooMany: `More than ${MAX_PAGES} pages; stopped.`,
        pdfLibMissing:
          'PDF libraries (jsPDF / svg2pdf.js) are not loaded. Please check your userscript manager.',
        invalidSvg: (n) => `Could not parse SVG for page ${n}.`,
      };

  function loadFormat() {
    try {
      if (typeof GM_getValue === 'function') {
        const stored = GM_getValue(FORMAT_STORAGE_KEY, '');
        if (stored === 'pdf' || stored === 'zip') return stored;
      }
    } catch {
      // Ignore storage errors and fall back to localStorage.
    }
    try {
      const stored = localStorage.getItem(FORMAT_STORAGE_KEY);
      if (stored === 'pdf' || stored === 'zip') return stored;
    } catch {
      // Ignore storage errors.
    }
    return 'pdf';
  }

  function saveFormat(format) {
    try {
      if (typeof GM_setValue === 'function') GM_setValue(FORMAT_STORAGE_KEY, format);
    } catch {
      // Ignore storage errors.
    }
    try {
      localStorage.setItem(FORMAT_STORAGE_KEY, format);
    } catch {
      // Ignore storage errors.
    }
  }

  let selectedFormat = loadFormat();

  const ui = {
    wrap: null,
    controls: null,
    formatButtons: {},
    button: null,
    label: null,
    status: null,
    statusTimer: 0,
    idleTimer: 0,
  };

  class HttpError extends Error {
    constructor(status, message) {
      super(message || `HTTP ${status}`);
      this.name = 'HttpError';
      this.status = status;
    }
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------------------------------------------------------------------
  // UI
  // ---------------------------------------------------------------------------

  function isScorePage() {
    if (/\/scores?\/\d+(?:[/?#]|$)/.test(location.pathname)) return true;
    return (
      !!document.querySelector('[id^="jmuse-scroller-component"]') &&
      !!document.querySelector('meta[property="og:image"][content*="/score_0."]')
    );
  }

  function createUI() {
    if (document.getElementById(WRAP_ID)) return;

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        @media (max-width: 640px) {
          #${WRAP_ID} { right: 12px !important; bottom: 12px !important; }
          #${BUTTON_ID} { padding: 9px 14px !important; font-size: 13px !important; }
          #${SWITCH_ID} button { padding: 6px 10px !important; font-size: 12px !important; }
        }
      `;
      document.head.appendChild(style);
    }

    const wrap = document.createElement('div');
    wrap.id = WRAP_ID;
    wrap.style.cssText = [
      'position:fixed',
      'right:24px',
      'bottom:24px',
      'z-index:2147483647',
      'display:flex',
      'flex-direction:column',
      'align-items:flex-end',
      'gap:8px',
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif',
    ].join(';');

    const status = document.createElement('div');
    status.id = STATUS_ID;
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = [
      'display:none',
      'max-width:min(360px,calc(100vw - 48px))',
      'padding:8px 12px',
      'border-radius:8px',
      'background:#fff',
      'border:1px solid #d0d7de',
      'box-shadow:0 4px 16px rgba(0,0,0,.12)',
      'color:#1f2328',
      'font-size:13px',
      'line-height:1.4',
      'word-break:break-word',
    ].join(';');

    const controls = document.createElement('div');
    controls.id = CONTROLS_ID;
    controls.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:8px',
    ].join(';');

    const formatSwitch = document.createElement('div');
    formatSwitch.id = SWITCH_ID;
    formatSwitch.setAttribute('role', 'group');
    formatSwitch.setAttribute('aria-label', T.formatGroupLabel);
    formatSwitch.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:2px',
      'padding:3px',
      'border-radius:999px',
      'background:#fff',
      'border:1px solid #d0d7de',
      'box-shadow:0 6px 20px rgba(0,0,0,.16)',
      'box-sizing:border-box',
    ].join(';');

    const formatButtons = {};
    for (const fmt of ['zip', 'pdf']) {
      const optBtn = document.createElement('button');
      optBtn.type = 'button';
      optBtn.dataset.format = fmt;
      optBtn.textContent = fmt.toUpperCase();
      optBtn.style.cssText = [
        'padding:7px 12px',
        'border:0',
        'border-radius:999px',
        'font-family:inherit',
        'font-size:13px',
        'font-weight:600',
        'line-height:1.2',
        'letter-spacing:0.02em',
        'text-transform:uppercase',
        'box-sizing:border-box',
        'appearance:none',
        '-webkit-appearance:none',
        'cursor:pointer',
        'transition:background .15s,color .15s,opacity .15s',
      ].join(';');
      optBtn.addEventListener('click', () => setFormat(fmt));
      formatSwitch.appendChild(optBtn);
      formatButtons[fmt] = optBtn;
    }

    const button = document.createElement('button');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.title = T.tooltip(selectedFormat);
    button.setAttribute('aria-label', T.idle(selectedFormat));
    button.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:8px',
      'padding:10px 16px',
      'border:0',
      'border-radius:999px',
      'background:#0b63ce',
      'color:#fff',
      'font-family:inherit',
      'font-size:14px',
      'font-weight:600',
      'line-height:1.2',
      'letter-spacing:normal',
      'text-transform:none',
      'box-sizing:border-box',
      'appearance:none',
      '-webkit-appearance:none',
      'cursor:pointer',
      'box-shadow:0 6px 20px rgba(0,0,0,.22)',
      'transition:background .15s,opacity .15s',
    ].join(';');
    button.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ' +
      'style="flex:none"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>' +
      '<span class="ms-dl-label"></span>';

    const label = button.querySelector('.ms-dl-label');
    label.textContent = T.idle(selectedFormat);

    button.addEventListener('mouseenter', () => {
      if (!button.disabled) button.style.background = '#084fa8';
    });
    button.addEventListener('mouseleave', () => {
      if (!button.disabled) button.style.background = '#0b63ce';
    });
    button.addEventListener('click', startDownload);

    controls.append(formatSwitch, button);
    wrap.append(status, controls);
    document.body.appendChild(wrap);

    ui.wrap = wrap;
    ui.controls = controls;
    ui.formatButtons = formatButtons;
    ui.button = button;
    ui.label = label;
    ui.status = status;
    syncFormatUI();
  }

  function syncFormatUI() {
    for (const [fmt, optBtn] of Object.entries(ui.formatButtons)) {
      const active = fmt === selectedFormat;
      optBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      optBtn.style.background = active ? '#0b63ce' : 'transparent';
      optBtn.style.color = active ? '#fff' : '#57606a';
    }
    if (ui.button) {
      ui.button.title = T.tooltip(selectedFormat);
      ui.button.setAttribute('aria-label', T.idle(selectedFormat));
    }
    if (!running) setLabel(T.idle(selectedFormat));
  }

  function setFormat(format) {
    if (running || (format !== 'zip' && format !== 'pdf')) return;
    selectedFormat = format;
    saveFormat(format);
    syncFormatUI();
  }

  function setLabel(text) {
    if (ui.label) ui.label.textContent = text;
  }

  function setBusy(busy) {
    if (ui.button) {
      ui.button.disabled = busy;
      ui.button.style.opacity = busy ? '0.85' : '1';
      ui.button.style.cursor = busy ? 'wait' : 'pointer';
      if (busy) ui.button.style.background = '#0b63ce';
    }
    for (const optBtn of Object.values(ui.formatButtons)) {
      optBtn.disabled = busy;
      optBtn.style.opacity = busy ? '0.6' : '1';
      optBtn.style.cursor = busy ? 'wait' : 'pointer';
    }
  }

  function showStatus(message, kind) {
    if (!ui.status) return;
    clearTimeout(ui.statusTimer);
    ui.status.textContent = message;
    ui.status.style.display = 'block';
    ui.status.style.borderColor =
      kind === 'error' ? '#f1aeb5' : kind === 'warning' ? '#f0cd7a' : '#a6d8b8';
    ui.status.style.color =
      kind === 'error' ? '#b3261e' : kind === 'warning' ? '#815400' : '#0d652d';
    ui.statusTimer = setTimeout(
      () => {
        if (ui.status) ui.status.style.display = 'none';
      },
      kind === 'success' ? 5000 : 9000,
    );
  }

  function progressText(done, total) {
    return total ? T.downloading(done, total) : T.downloadingUnknown(done);
  }

  // ---------------------------------------------------------------------------
  // Score source discovery
  // ---------------------------------------------------------------------------

  /**
   * Parse a MuseScore page image URL into the pieces needed to build every page.
   * Example path: /static/musescore/scoredata/g/<hash>/score_0.svg
   */
  function parseScoreUrl(raw, { allowResized = false } = {}) {
    if (!raw) return null;
    let url;
    try {
      url = new URL(raw, location.href);
    } catch {
      return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    // Signed S3 URLs contain a signature for one exact path; they cannot be
    // reused to construct other pages. The viewer capture handles those.
    if (/[?&]X-Amz-/i.test(url.search)) return null;

    let pathname = url.pathname;
    if (allowResized) {
      // og:image often points at score_0.png@850x1100
      pathname = pathname.replace(/(\.(?:svg|png))@[^/]*$/i, '$1');
    }

    const match = pathname.match(/^(.*\/score_)(\d+)(\.(svg|png))$/i);
    if (!match) return null;

    return {
      origin: url.origin,
      prefixPath: match[1],
      index: Number(match[2]),
      ext: match[3].toLowerCase(),
      query: url.search,
    };
  }

  function findScoreSources() {
    const candidates = [];

    const add = (raw, opts) => {
      const parsed = parseScoreUrl(raw, opts);
      if (!parsed) return;
      candidates.push(parsed);
    };

    // 1. The preload link is the most reliable full-size page 0 URL.
    document.querySelectorAll('link[rel="preload"][as="image"]').forEach((el) => add(el.href));

    // 2. The image currently rendered by the score viewer.
    document.querySelectorAll('[id^="jmuse-scroller-component"] img').forEach((img) =>
      add(img.currentSrc || img.src),
    );

    // 3. Page metadata. If it is a resized PNG thumbnail, try the SVG variant first.
    document
      .querySelectorAll('meta[property="og:image"], meta[name="twitter:image"]')
      .forEach((el) => {
        const parsed = parseScoreUrl(el.getAttribute('content'), { allowResized: true });
        if (!parsed) return;
        if (parsed.ext === '.png') candidates.push({ ...parsed, ext: '.svg' });
        candidates.push(parsed);
      });

    // 4. Resources already fetched by the page.
    try {
      for (const entry of performance.getEntriesByType('resource')) {
        if (/\/score_\d+\.(?:svg|png)(?:\?|$)/i.test(entry.name)) add(entry.name);
      }
    } catch {
      // performance API unavailable; ignore.
    }

    const seen = new Set();
    const result = [];
    for (const source of candidates) {
      const key = `${source.origin}|${source.prefixPath}|${source.ext}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(source);
    }
    return result;
  }

  function getViewer() {
    const scroller = document.querySelector('[id^="jmuse-scroller-component"]');
    if (!scroller) return null;

    const images = [...scroller.querySelectorAll('img')];
    const image = images.find((img) =>
      /\/score_\d+\.(?:svg|png)(?:\?|$)/i.test(img.currentSrc || img.src),
    );
    if (!image || !image.parentElement) return null;

    const className = String(image.parentElement.className || '').trim();
    if (!className) return null;

    const pages = [...scroller.getElementsByClassName(className)];
    if (pages.length === 0) return null;

    return { scroller, pages, className };
  }

  /**
   * The viewer lazily loads one page at a time and may use signed S3 URLs.
   * Scroll each page into view, wait for its <img> URL to be assigned, and
   * collect that exact URL. The original scroll position is restored.
   */
  async function captureViewerPages(viewer, onProgress) {
    const { scroller, pages, className } = viewer;
    const originalLeft = scroller.scrollLeft;
    const originalTop = scroller.scrollTop;
    const horizontal = scroller.scrollWidth > scroller.clientWidth + 1;
    const vertical = !horizontal && scroller.scrollHeight > scroller.clientHeight + 1;
    const urls = new Map();

    try {
      for (let i = 0; i < pages.length; i += 1) {
        let container = pages[i];
        if (!container || !container.isConnected) {
          const fresh = [...scroller.getElementsByClassName(className)];
          container = fresh[i];
        }

        if (container) {
          if (horizontal) {
            scroller.scrollLeft = Math.max(
              0,
              container.offsetLeft - (scroller.clientWidth - container.offsetWidth) / 2,
            );
          } else if (vertical) {
            scroller.scrollTop = Math.max(
              0,
              container.offsetTop - (scroller.clientHeight - container.offsetHeight) / 2,
            );
          } else {
            container.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
          scroller.dispatchEvent(new Event('scroll', { bubbles: true }));

          for (let attempt = 0; attempt < 40; attempt += 1) {
            let found = '';
            for (const image of container.querySelectorAll('img')) {
              const candidate = image.currentSrc || image.src;
              if (candidate && /\/score_\d+\.(?:svg|png)(?:\?|$)/i.test(candidate)) {
                found = candidate;
                break;
              }
            }
            if (found) {
              urls.set(i, found);
              break;
            }
            await sleep(100);
          }
        }

        onProgress(i + 1, pages.length);
      }
    } finally {
      scroller.scrollLeft = originalLeft;
      scroller.scrollTop = originalTop;
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
    }

    return urls;
  }

  function extensionFromUrl(url, fallback) {
    try {
      const match = new URL(url).pathname.match(/\.(svg|png)(?:@[^/]*)?$/i);
      return match ? `.${match[1].toLowerCase()}` : fallback;
    } catch {
      return fallback;
    }
  }

  function detectPageCount() {
    // The viewer renders one container per page. Use the class of page 0's
    // container so this keeps working when CSS class names change.
    const images = [...document.querySelectorAll('[id^="jmuse-scroller-component"] img')];
    const img = images.find((image) =>
      /\/score_\d+\.(?:svg|png)(?:\?|$)/i.test(image.currentSrc || image.src),
    );
    if (img) {
      const scroller = img.closest('[id^="jmuse-scroller-component"]');
      const pageEl = img.parentElement;
      const className = pageEl && pageEl.className && String(pageEl.className).trim();
      if (scroller && className) {
        const count = scroller.getElementsByClassName(className).length;
        if (count > 0) return count;
      }
    }

    // Alt text fallbacks (English and Japanese).
    const alt = img && img.alt;
    if (alt) {
      let match = alt.match(/(\d+)\s+of\s+(\d+)\s+pages?/i);
      if (match) return Number(match[2]);
      match = alt.match(/(\d+)\s*ページ中\s*(\d+)\s*ページ/);
      if (match) return Number(match[1]);
      match = alt.match(/(\d+)\s*페이지\s*중\s*(\d+)\s*페이지/);
      if (match) return Number(match[1]);
    }

    // Score info table fallback, language-tolerant for the common labels.
    const labelRe =
      /(pages?|seiten|páginas?|paginas?|pagine|pagina'?s?|ページ|페이지|σελίδες?|страниц[ы]?|strony|oldalak|sivut?|sidor|sider|pagini|trang|halaman|页数|頁數|页码|頁碼)/i;
    for (const row of document.querySelectorAll('table tr')) {
      const th = row.querySelector('th');
      const td = row.querySelector('td');
      if (!th || !td) continue;
      if (!labelRe.test(th.textContent.trim())) continue;
      const count = parseInt(td.textContent.trim(), 10);
      if (Number.isFinite(count) && count > 0) return count;
    }

    return null;
  }

  function scoreId() {
    const match = location.pathname.match(/\/scores?\/(\d+)/);
    return match ? match[1] : '';
  }

  function scoreTitle() {
    const meta = document.querySelector('meta[property="og:title"]');
    let title = meta && meta.getAttribute('content');
    if (!title) {
      const h1 = document.querySelector('h1');
      title = h1 && h1.textContent;
    }
    if (!title) {
      title = document.title.replace(/\s*[|–-]\s*MuseScore.*$/i, '');
    }
    return String(title || '').trim();
  }

  // ---------------------------------------------------------------------------
  // Fetching
  // ---------------------------------------------------------------------------

  function isMuseScoreHost(origin) {
    try {
      return /(^|\.)musescore\.com$/i.test(new URL(origin).hostname);
    } catch {
      return false;
    }
  }

  function pageUrls(source, index) {
    const path = source.prefixPath + index + source.ext;
    const urls = [];

    // Localized MuseScore domains (ja., de., ...) serve the same static files.
    // Rewriting to the current origin avoids a cross-origin fetch.
    if (isMuseScoreHost(source.origin) && source.origin !== location.origin) {
      const sameOrigin = new URL(path, location.origin);
      sameOrigin.search = source.query;
      urls.push(sameOrigin.href);
    }

    const original = new URL(path, source.origin);
    original.search = source.query;
    if (!urls.includes(original.href)) urls.push(original.href);

    return urls;
  }

  function gmRequest() {
    return typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
  }

  function headerValue(headers, name) {
    if (!headers) return '';
    const prefix = `${name.toLowerCase()}:`;
    for (const line of String(headers).split(/\r?\n/)) {
      if (line.toLowerCase().startsWith(prefix)) return line.slice(prefix.length).trim();
    }
    return '';
  }

  function gmFetchBytes(request, url) {
    return new Promise((resolve, reject) => {
      request({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        timeout: REQUEST_TIMEOUT,
        onload: (response) => {
          if (response.status === 404) {
            resolve({ notFound: true });
            return;
          }
          if (response.status < 200 || response.status >= 300) {
            reject(new HttpError(response.status));
            return;
          }
          const contentType = headerValue(response.responseHeaders, 'content-type');
          if (contentType && !/(image\/|svg|octet-stream)/i.test(contentType)) {
            reject(new Error(`Unexpected content type: ${contentType}`));
            return;
          }

          const data = response.response;
          if (data instanceof ArrayBuffer) {
            resolve({ bytes: new Uint8Array(data) });
          } else if (ArrayBuffer.isView(data)) {
            resolve({ bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
          } else if (data instanceof Blob) {
            data.arrayBuffer().then(
              (buffer) => resolve({ bytes: new Uint8Array(buffer) }),
              reject,
            );
          } else {
            reject(new Error('Unexpected response type'));
          }
        },
        onerror: () => reject(new Error('Network error')),
        ontimeout: () => reject(new Error('Request timed out')),
        onabort: () => reject(new Error('Request aborted')),
      });
    });
  }

  async function fetchBytes(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
      const response = await fetch(url, {
        credentials: 'include',
        signal: controller.signal,
      });

      if (response.status === 404) return { notFound: true };
      if (!response.ok) throw new HttpError(response.status);

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !/(image\/|svg|octet-stream)/.test(contentType)) {
        throw new Error(`Unexpected content type: ${contentType}`);
      }

      const buffer = await response.arrayBuffer();
      if (!buffer.byteLength) throw new Error('Empty response');
      return { bytes: new Uint8Array(buffer) };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      // A CORS failure or an unusual response can still be fetched by the
      // userscript manager, which is not subject to page CORS rules.
      const request = gmRequest();
      if (request) return await gmFetchBytes(request, url);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function isRetryable(error) {
    if (error instanceof HttpError) {
      return error.status >= 500 || error.status === 429;
    }
    return true;
  }

  async function fetchBytesWithRetry(url) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await fetchBytes(url);
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        lastError = error;
        if (!isRetryable(error) || attempt === 2) break;
        await sleep(400 * (attempt + 1));
      }
    }
    throw lastError;
  }

  async function fetchPage(source, index) {
    const urls = pageUrls(source, index);
    let sawNotFound = false;
    let lastError = null;

    for (const url of urls) {
      try {
        const result = await fetchBytesWithRetry(url);
        if (result.notFound) {
          // A 404 from the same-origin mirror (or from the only URL) means the
          // page does not exist. The remaining fallback URL may be cross-origin
          // and fail CORS, so do not turn the end-of-score probe into an error.
          sawNotFound = true;
          continue;
        }
        return result;
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        lastError = error;
      }
    }

    if (sawNotFound) return { notFound: true };
    throw lastError || new Error(`Could not fetch page ${index}`);
  }

  async function mapSettled(items, fn) {
    const results = await Promise.all(
      items.map(async (item) => {
        try {
          return { index: item, ...(await fn(item)) };
        } catch (error) {
          return { index: item, error };
        }
      }),
    );
    return results.sort((a, b) => a.index - b.index);
  }

  // ---------------------------------------------------------------------------
  // Download flow
  // ---------------------------------------------------------------------------

  async function selectSource(sources, expectedCount) {
    let lastError = null;
    let singlePage = null;

    for (const source of sources) {
      try {
        const first = await fetchPage(source, 0);
        if (first.notFound) continue;

        const pages = [{ index: 0, bytes: first.bytes }];
        if (expectedCount === 1) return { source, pages, end: false };

        // Verify the source can serve a second page. This rejects a stale or
        // thumbnail-only URL whose page 0 exists but whose later pages do not.
        const second = await fetchPage(source, 1);
        if (second.notFound) {
          if (!singlePage) singlePage = { source, pages, end: true };
          continue;
        }

        pages.push({ index: 1, bytes: second.bytes });
        return { source, pages, end: false };
      } catch (error) {
        lastError = error;
      }
    }

    if (singlePage) return singlePage;
    if (lastError) throw lastError;
    throw new Error(T.noPages);
  }

  async function downloadPages(source, expectedCount, initialPages, end, onProgress) {
    const pages = new Map(initialPages.map((page) => [page.index, page.bytes]));
    if (end) return [...pages.entries()].sort((a, b) => a[0] - b[0]);

    // initialPages is always page 0..n-1, so this is also the next index.
    let next = pages.size;
    let hint = expectedCount;

    for (;;) {
      let batchSize;
      if (hint) {
        batchSize = next >= hint ? 1 : Math.min(CONCURRENCY, hint - next);
      } else {
        batchSize = CONCURRENCY;
      }

      const batch = Array.from({ length: batchSize }, (_, offset) => next + offset);
      const results = await mapSettled(batch, (index) => fetchPage(source, index));

      for (const result of results) {
        if (result.error) throw result.error;
        if (result.notFound) {
          return [...pages.entries()].sort((a, b) => a[0] - b[0]);
        }
        pages.set(result.index, result.bytes);
        onProgress(pages.size, hint);
      }

      next += batch.length;
      if (hint && next > hint) {
        // The DOM hint was too low; keep probing in normal batches.
        hint = null;
      }
      if (pages.size > MAX_PAGES) throw new Error(T.tooMany);
    }
  }

  async function fetchViewerUrl(url) {
    const result = await fetchBytesWithRetry(url);
    if (result.notFound) return { notFound: true };
    return { bytes: result.bytes, ext: extensionFromUrl(url, '.svg') };
  }

  async function fetchStaticPage(sources, index) {
    if (sources.length === 0) return { notFound: true };

    let sawNotFound = false;
    let lastError = null;
    for (const source of sources) {
      try {
        const result = await fetchPage(source, index);
        if (result.notFound) {
          sawNotFound = true;
          continue;
        }
        return { bytes: result.bytes, ext: source.ext };
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        lastError = error;
      }
    }

    if (sawNotFound) return { notFound: true };
    throw lastError || new Error(T.missingPage(index + 1));
  }

  async function downloadViewerPages(expectedCount, viewerUrls, sources, onProgress) {
    if (expectedCount > MAX_PAGES) throw new Error(T.tooMany);

    const pages = [];
    const missing = [];
    const errors = [];
    let completed = 0;

    for (let start = 0; start < expectedCount; start += CONCURRENCY) {
      const batch = [];
      for (let index = start; index < Math.min(expectedCount, start + CONCURRENCY); index += 1) {
        batch.push(index);
      }

      const results = await Promise.all(
        batch.map(async (index) => {
          let lastError = null;
          const viewerUrl = viewerUrls.get(index);

          if (viewerUrl) {
            try {
              const result = await fetchViewerUrl(viewerUrl);
              if (!result.notFound) {
                return { index, bytes: result.bytes, ext: result.ext };
              }
            } catch (error) {
              lastError = error;
            }
          }

          try {
            const fallback = await fetchStaticPage(sources, index);
            if (!fallback.notFound) {
              return { index, bytes: fallback.bytes, ext: fallback.ext };
            }
          } catch (error) {
            lastError = error;
          }

          return { index, missing: true, error: lastError };
        }),
      );

      results.sort((a, b) => a.index - b.index);
      for (const result of results) {
        if (result.missing) {
          missing.push(result.index);
          if (result.error) {
            errors.push(result.error);
            console.warn('[MuseScore Download All Pages] page failed', result.index + 1, result.error);
          }
        } else {
          pages.push({ index: result.index, bytes: result.bytes, ext: result.ext });
        }
        completed += 1;
        onProgress(completed, expectedCount);
      }
    }

    pages.sort((a, b) => a.index - b.index);
    return { pages, missing, errors };
  }

  // ---------------------------------------------------------------------------
  // ZIP writer (store method, no compression)
  // ---------------------------------------------------------------------------

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let value = i;
      for (let bit = 0; bit < 8; bit += 1) {
        value = value & 1 ? (0xedb88320 ^ (value >>> 1)) >>> 0 : value >>> 1;
      }
      table[i] = value >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) {
      crc = (CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function dosDateTime(date) {
    const year = Math.max(1980, date.getFullYear());
    return {
      time:
        (date.getHours() << 11) |
        (date.getMinutes() << 5) |
        Math.floor(date.getSeconds() / 2),
      date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    };
  }

  function truncateUtf8(text, maxBytes) {
    const encoder = new TextEncoder();
    let bytes = 0;
    let result = '';
    for (const char of text) {
      const size = encoder.encode(char).length;
      if (bytes + size > maxBytes) break;
      bytes += size;
      result += char;
    }
    return result;
  }

  function sanitizeFilename(name) {
    let result = String(name || '')
      .replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/g, '');
    result = truncateUtf8(result, 180).trim().replace(/[. ]+$/g, '');
    return result || 'MuseScore score';
  }

  function buildZip(pages, baseName) {
    const encoder = new TextEncoder();
    const now = dosDateTime(new Date());
    const parts = [];
    const central = [];
    let offset = 0;
    const maxPage = pages.reduce((max, page) => Math.max(max, page.index + 1), 0);
    const digits = Math.max(2, String(maxPage).length);

    for (const page of pages) {
      const bytes = page.bytes;
      const ext = page.ext || '.svg';
      const filename = `${baseName} - page ${String(page.index + 1).padStart(digits, '0')}${ext}`;
      const nameBytes = encoder.encode(filename);
      const checksum = crc32(bytes);

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const local = new DataView(localHeader.buffer);
      local.setUint32(0, 0x04034b50, true); // local file header signature
      local.setUint16(4, 20, true); // version needed
      local.setUint16(6, 0x0800, true); // UTF-8 filename flag
      local.setUint16(8, 0, true); // compression: store
      local.setUint16(10, now.time, true);
      local.setUint16(12, now.date, true);
      local.setUint32(14, checksum, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true); // extra field length
      localHeader.set(nameBytes, 30);

      parts.push(localHeader, bytes);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const centralView = new DataView(centralHeader.buffer);
      centralView.setUint32(0, 0x02014b50, true); // central directory signature
      centralView.setUint16(4, 20, true); // version made by
      centralView.setUint16(6, 20, true); // version needed
      centralView.setUint16(8, 0x0800, true); // UTF-8 filename flag
      centralView.setUint16(10, 0, true); // compression: store
      centralView.setUint16(12, now.time, true);
      centralView.setUint16(14, now.date, true);
      centralView.setUint32(16, checksum, true);
      centralView.setUint32(20, bytes.length, true);
      centralView.setUint32(24, bytes.length, true);
      centralView.setUint16(28, nameBytes.length, true);
      centralView.setUint16(30, 0, true); // extra field length
      centralView.setUint16(32, 0, true); // comment length
      centralView.setUint16(34, 0, true); // disk number
      centralView.setUint16(36, 0, true); // internal attributes
      centralView.setUint32(38, 0, true); // external attributes
      centralView.setUint32(42, offset, true); // local header offset
      centralHeader.set(nameBytes, 46);

      central.push(centralHeader);
      offset += localHeader.length + bytes.length;
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const header of central) {
      parts.push(header);
      centralSize += header.length;
    }

    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true); // end of central directory
    endView.setUint16(4, 0, true); // disk number
    endView.setUint16(6, 0, true); // central directory disk
    endView.setUint16(8, pages.length, true);
    endView.setUint16(10, pages.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, centralOffset, true);
    endView.setUint16(20, 0, true); // comment length
    parts.push(end);

    return new Blob(parts, { type: 'application/zip' });
  }

  // ---------------------------------------------------------------------------
  // Vector PDF writer (jsPDF + svg2pdf.js)
  // ---------------------------------------------------------------------------

  function getPdfLibraries() {
    const scope = typeof globalThis !== 'undefined' ? globalThis : window;
    const jspdfMod = scope.jspdf || window.jspdf;
    const jsPDF = jspdfMod && (jspdfMod.jsPDF || jspdfMod.default || jspdfMod);
    const svg2pdfMod = scope.svg2pdf || window.svg2pdf;
    const svg2pdfFn =
      (svg2pdfMod &&
        (svg2pdfMod.svg2pdf || (typeof svg2pdfMod === 'function' ? svg2pdfMod : null))) ||
      null;

    if (typeof jsPDF !== 'function') {
      throw new Error(T.pdfLibMissing);
    }
    return { jsPDF, svg2pdfFn };
  }

  function parseSvgLength(raw) {
    if (!raw) return null;
    const match = String(raw)
      .trim()
      .match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(pt|in|mm|cm|pc|px)?$/i);
    if (!match) return null;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) return null;
    const unit = (match[2] || '').toLowerCase();
    switch (unit) {
      case 'pt':
        return { pt: value, raw: value, physical: true };
      case 'in':
        return { pt: value * 72, raw: value, physical: true };
      case 'mm':
        return { pt: (value * 72) / 25.4, raw: value, physical: true };
      case 'cm':
        return { pt: (value * 72) / 2.54, raw: value, physical: true };
      case 'pc':
        return { pt: value * 12, raw: value, physical: true };
      default:
        return { pt: (value * 72) / 96, raw: value, physical: false };
    }
  }

  function normalizePageSizePt(widthPt, heightPt, physical) {
    let w = widthPt;
    let h = heightPt;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      return { widthPt: A4_SHORT_EDGE_PT, heightPt: 841.89 };
    }
    if (!physical) {
      const shortEdge = Math.min(w, h);
      // MuseScore SVGs are commonly exported at 360 DPI (e.g. 2976.38x4209.45px).
      // Normalize oversized pixel canvases to standard A4 short edge while preserving exact ratio.
      if (shortEdge > 900 || shortEdge < 200) {
        const scale = A4_SHORT_EDGE_PT / shortEdge;
        w *= scale;
        h *= scale;
      }
    }
    return { widthPt: w, heightPt: h };
  }

  function isPngBytes(bytes) {
    return (
      bytes &&
      bytes.length >= 24 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }

  function parsePngSize(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const widthPx = view.getUint32(16, false);
    const heightPx = view.getUint32(20, false);
    return normalizePageSizePt((widthPx * 72) / 96, (heightPx * 72) / 96, false);
  }

  function parseSvgPage(bytes, pageNumber) {
    const svgText = new TextDecoder('utf-8').decode(bytes);
    const docSvg = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    if (docSvg.querySelector('parsererror')) {
      throw new Error(T.invalidSvg(pageNumber));
    }
    const svgEl = docSvg.documentElement;
    if (!svgEl || svgEl.tagName.toLowerCase() !== 'svg') {
      throw new Error(T.invalidSvg(pageNumber));
    }

    const widthInfo = parseSvgLength(svgEl.getAttribute('width'));
    const heightInfo = parseSvgLength(svgEl.getAttribute('height'));
    let vbW = 0;
    let vbH = 0;
    const viewBoxAttr = svgEl.getAttribute('viewBox');
    if (viewBoxAttr) {
      const parts = viewBoxAttr
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        vbW = parts[2];
        vbH = parts[3];
      }
    }

    if (!vbW || !vbH) {
      const fallbackW = (widthInfo && widthInfo.raw) || 793.7;
      const fallbackH = (heightInfo && heightInfo.raw) || 1122.52;
      svgEl.setAttribute('viewBox', `0 0 ${fallbackW} ${fallbackH}`);
      vbW = fallbackW;
      vbH = fallbackH;
    }

    const physical = Boolean(widthInfo && heightInfo && widthInfo.physical && heightInfo.physical);
    const rawWidthPt = widthInfo ? widthInfo.pt : (vbW * 72) / 96;
    const rawHeightPt = heightInfo ? heightInfo.pt : (vbH * 72) / 96;
    const { widthPt, heightPt } = normalizePageSizePt(rawWidthPt, rawHeightPt, physical);

    // Let svg2pdf.js scale the viewBox cleanly into the target PDF page box.
    svgEl.removeAttribute('width');
    svgEl.removeAttribute('height');

    return { svgEl, widthPt, heightPt };
  }

  async function buildPdf(pages, onProgress) {
    const { jsPDF, svg2pdfFn } = getPdfLibraries();
    let doc = null;

    for (let i = 0; i < pages.length; i += 1) {
      const page = pages[i];
      const pageNumber = page.index + 1;
      const isPng = isPngBytes(page.bytes) || page.ext === '.png';

      let widthPt;
      let heightPt;
      let svgEl = null;

      if (isPng) {
        ({ widthPt, heightPt } = parsePngSize(page.bytes));
      } else {
        ({ svgEl, widthPt, heightPt } = parseSvgPage(page.bytes, pageNumber));
      }

      const orientation = widthPt > heightPt ? 'landscape' : 'portrait';
      if (!doc) {
        doc = new jsPDF({
          orientation,
          unit: 'pt',
          format: [widthPt, heightPt],
          compress: true,
        });
      } else {
        doc.addPage([widthPt, heightPt], orientation);
      }

      if (isPng) {
        doc.addImage(page.bytes, 'PNG', 0, 0, widthPt, heightPt);
      } else if (typeof doc.svg === 'function') {
        await doc.svg(svgEl, { x: 0, y: 0, width: widthPt, height: heightPt });
      } else if (typeof svg2pdfFn === 'function') {
        await svg2pdfFn(svgEl, doc, { x: 0, y: 0, width: widthPt, height: heightPt });
      } else {
        throw new Error(T.pdfLibMissing);
      }

      if (onProgress) onProgress(i + 1, pages.length);
      await sleep(0);
    }

    return doc.output('blob');
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // ---------------------------------------------------------------------------
  // Entry point
  // ---------------------------------------------------------------------------

  let running = false;

  async function startDownload() {
    if (running) return;
    clearTimeout(ui.idleTimer);
    const format = selectedFormat;
    running = true;
    setBusy(true);
    setLabel(T.finding);

    try {
      const viewer = getViewer();
      const expectedCount = viewer ? viewer.pages.length : detectPageCount();
      if (expectedCount && expectedCount > MAX_PAGES) throw new Error(T.tooMany);
      const sources = findScoreSources();
      let pages;
      let partial = false;

      if (viewer) {
        const viewerUrls = await captureViewerPages(viewer, (done, total) =>
          setLabel(T.loading(done, total)),
        );
        setLabel(progressText(0, expectedCount));
        const result = await downloadViewerPages(
          expectedCount,
          viewerUrls,
          sources,
          (done, total) => setLabel(progressText(done, total)),
        );
        pages = result.pages;
        partial = result.missing.length > 0;
        if (pages.length === 0) {
          throw result.errors[0] || new Error(T.noPages);
        }
      } else {
        if (sources.length === 0) throw new Error(T.noSource);
        const selected = await selectSource(sources, expectedCount);
        setLabel(progressText(selected.pages.length, expectedCount));
        const downloaded = await downloadPages(
          selected.source,
          expectedCount,
          selected.pages,
          selected.end,
          (done, total) => setLabel(progressText(done, total)),
        );
        pages = downloaded.map(([index, bytes]) => ({
          index,
          bytes,
          ext: selected.source.ext,
        }));
        partial = !!(expectedCount && pages.length < expectedCount);
      }

      if (pages.length === 0) throw new Error(T.noPages);

      const title = sanitizeFilename(scoreTitle());
      const id = scoreId();
      const baseName = `${title}${id ? ` - ${id}` : ''}`;
      let outName;
      let blob;

      if (format === 'pdf') {
        setLabel(T.buildingPdf(0, pages.length));
        outName = `${baseName}.pdf`;
        blob = await buildPdf(pages, (done, total) => setLabel(T.buildingPdf(done, total)));
      } else {
        setLabel(T.packaging);
        outName = `${baseName}.zip`;
        blob = buildZip(pages, title);
      }

      saveBlob(blob, outName);

      if (partial) {
        setLabel(T.partial(pages.length, expectedCount));
        showStatus(T.partialStatus(pages.length, expectedCount), 'warning');
      } else {
        setLabel(T.done(pages.length));
        showStatus(T.saved(outName), 'success');
      }
    } catch (error) {
      console.error('[MuseScore Download All Pages]', error);
      setLabel(T.failed);
      showStatus(T.error(error && error.message ? error.message : String(error)), 'error');
    } finally {
      running = false;
      setBusy(false);
      clearTimeout(ui.idleTimer);
      ui.idleTimer = setTimeout(() => {
        if (!running) setLabel(T.idle(selectedFormat));
      }, 4000);
    }
  }

  function onUrlChange() {
    if (!isScorePage()) {
      const wrap = document.getElementById(WRAP_ID);
      if (wrap) wrap.remove();
      ui.wrap = null;
      ui.controls = null;
      ui.formatButtons = {};
      ui.button = null;
      ui.label = null;
      ui.status = null;
      return;
    }
    if (!document.getElementById(WRAP_ID)) createUI();
  }

  function hookHistory() {
    for (const method of ['pushState', 'replaceState']) {
      const original = history[method];
      if (typeof original !== 'function') continue;
      history[method] = function (...args) {
        const result = original.apply(this, args);
        setTimeout(onUrlChange, 50);
        return result;
      };
    }
    window.addEventListener('popstate', onUrlChange);
  }

  function boot() {
    if (isScorePage()) createUI();
    hookHistory();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
