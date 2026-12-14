// ==UserScript==
// @name         KDays 上次阅读位置
// @namespace    https://bbs2.kdays.net/
// @version      1.0.0
// @description  记录每个帖子的上次阅读楼层，并提供继续阅读按钮。
// @match        https://bbs2.kdays.net/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==

'use strict';

function parseTopicRoute(pathname) {
  const match = /^\/read\/(\d+)(?:\/(\d+))?\/?$/.exec(pathname);
  if (!match) return null;

  return {
    topicId: match[1],
    page: match[2] ? Number(match[2]) : 1,
  };
}

function getPageForFloor(floor) {
  return Math.max(1, Math.ceil(floor / 10));
}

function normalizeRecord(value) {
  if (!value || typeof value !== 'object') return null;

  const { floor, page } = value;
  if (!Number.isInteger(floor) || floor < 0) return null;
  if (!Number.isInteger(page) || page < 1) return null;
  if (page !== getPageForFloor(floor)) return null;

  return { floor, page };
}

function findFloorAtReadingLine(cards, viewportHeight) {
  const readingLine = viewportHeight * 0.25;
  let selected = null;

  for (const element of cards) {
    const floor = Number(element.dataset.floor);
    if (!Number.isInteger(floor) || floor < 0) continue;
    if (selected === null) selected = floor;
    if (element.getBoundingClientRect().top <= readingLine) selected = floor;
  }

  return selected;
}

function isScrollKey(event) {
  const target = event.target || {};
  const tagName = String(target.tagName || '').toUpperCase();
  if (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName)) {
    return false;
  }

  return new Set([
    'ArrowDown',
    'ArrowUp',
    'End',
    'Home',
    'PageDown',
    'PageUp',
    ' ',
  ]).has(event.key);
}

function buildDestination(topicId, record) {
  return `/read/${topicId}/${record.page}#f${record.floor}`;
}

function createProgressStore(topicId, getValue, setValue) {
  const key = `kd-reading-position:${topicId}`;
  let lastFloor = null;

  return {
    load() {
      try {
        const record = normalizeRecord(getValue(key, null));
        lastFloor = record ? record.floor : null;
        return record;
      } catch {
        return null;
      }
    },
    saveFloor(floor) {
      const record = normalizeRecord({ floor, page: getPageForFloor(floor) });
      if (!record || record.floor === lastFloor) return null;

      try {
        setValue(key, record);
        lastFloor = record.floor;
        return record;
      } catch {
        return null;
      }
    },
  };
}

function createScrollTracker({ windowObject, documentObject, saveFloor }) {
  let armed = false;
  let pendingFrame = null;

  const arm = () => {
    armed = true;
  };
  const onKeyDown = (event) => {
    if (isScrollKey(event)) arm();
  };
  const onPointerDown = (event) => {
    if (event.target === documentObject.documentElement) arm();
  };
  const onScroll = () => {
    if (!armed || pendingFrame !== null) return;

    pendingFrame = windowObject.requestAnimationFrame(() => {
      pendingFrame = null;
      const floor = findFloorAtReadingLine(
        documentObject.querySelectorAll('.post-card[data-floor]'),
        windowObject.innerHeight,
      );
      if (floor !== null) saveFloor(floor);
    });
  };

  windowObject.addEventListener('wheel', arm, { passive: true });
  windowObject.addEventListener('touchstart', arm, { passive: true });
  windowObject.addEventListener('pointerdown', onPointerDown, { passive: true });
  windowObject.addEventListener('keydown', onKeyDown);
  windowObject.addEventListener('scroll', onScroll, { passive: true });

  return {
    destroy() {
      windowObject.removeEventListener('wheel', arm);
      windowObject.removeEventListener('touchstart', arm);
      windowObject.removeEventListener('pointerdown', onPointerDown);
      windowObject.removeEventListener('keydown', onKeyDown);
      windowObject.removeEventListener('scroll', onScroll);
      if (pendingFrame !== null) {
        windowObject.cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
      }
    },
  };
}

const STYLE_ID = 'kd-reading-position-style';
const STYLE_TEXT = `
.kd-reading-position-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  margin-left: auto;
  min-height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: var(--color-primary, #1a73e8);
  color: var(--color-bg-elevated, #fff);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: filter 0.15s ease, transform 0.15s ease;
}
.kd-reading-position-button:hover { filter: brightness(1.08); }
.kd-reading-position-button:active { transform: translateY(1px); }
.kd-reading-position-button:focus-visible {
  outline: 2px solid var(--color-primary, #1a73e8);
  outline-offset: 2px;
}
@media (max-width: 640px) {
  .kd-reading-position-button {
    min-height: 28px;
    padding: 0 8px;
    font-size: 12px;
  }
}
@media (max-width: 360px) {
  .kd-reading-position-button {
    padding: 0 7px;
    font-size: 0;
  }
  .kd-reading-position-button::after {
    content: attr(data-compact-label);
    font-size: 12px;
  }
}
`;

function ensureStyles(documentObject) {
  if (documentObject.getElementById(STYLE_ID)) return;

  const style = documentObject.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE_TEXT;
  (documentObject.head || documentObject.documentElement).appendChild(style);
}

function createContinueButton(
  documentObject,
  meta,
  tools,
  topicId,
  record,
  navigate,
) {
  ensureStyles(documentObject);

  const button = documentObject.createElement('button');
  button.type = 'button';
  button.className = 'kd-reading-position-button';
  button.textContent = `继续阅读 · #${record.floor}`;
  button.title = `跳转到上次阅读的第 ${record.floor} 楼`;
  button.setAttribute('aria-label', `继续阅读，上次读到第 ${record.floor} 楼`);
  button.setAttribute('data-compact-label', `继续 · #${record.floor}`);
  button.addEventListener('click', () => {
    navigate(buildDestination(topicId, record));
  });

  meta.insertBefore(button, tools);
  return button;
}

function createTopicController(route, sessionTarget) {
  const meta = document.querySelector('.topic-meta');
  const tools = document.querySelector('.topic-tools-dropdown');
  const posts = document.querySelectorAll('.post-card[data-floor]');
  if (!meta || !tools || posts.length === 0) return null;

  const store = createProgressStore(route.topicId, GM_getValue, GM_setValue);
  const storedRecord = store.load();
  const savedTarget = sessionTarget === undefined ? storedRecord : sessionTarget;
  const button = savedTarget
    ? createContinueButton(
      document,
      meta,
      tools,
      route.topicId,
      savedTarget,
      (href) => window.location.assign(href),
    )
    : null;
  const tracker = createScrollTracker({
    windowObject: window,
    documentObject: document,
    saveFloor: store.saveFloor,
  });

  return {
    topicId: route.topicId,
    savedTarget,
    isConnected() {
      return Boolean(meta.isConnected && (!button || button.isConnected));
    },
    destroy() {
      tracker.destroy();
      button?.remove();
    },
  };
}

function startUserscript() {
  let activeController = null;
  let activeTopicId = null;
  let sessionTarget;

  const syncRoute = () => {
    const route = parseTopicRoute(window.location.pathname);
    if (!route) {
      activeController?.destroy();
      activeController = null;
      activeTopicId = null;
      sessionTarget = undefined;
      return;
    }

    if (
      activeTopicId === route.topicId &&
      activeController &&
      activeController.isConnected()
    ) {
      return;
    }

    if (activeTopicId !== route.topicId) {
      activeTopicId = route.topicId;
      sessionTarget = undefined;
    }

    activeController?.destroy();
    activeController = createTopicController(route, sessionTarget);
    if (activeController && sessionTarget === undefined) {
      sessionTarget = activeController.savedTarget;
    }
  };

  const observer = new MutationObserver(syncRoute);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  syncRoute();

  return () => {
    observer.disconnect();
    activeController?.destroy();
    activeController = null;
    activeTopicId = null;
    sessionTarget = undefined;
  };
}

const API = {
  buildDestination,
  createContinueButton,
  createProgressStore,
  createScrollTracker,
  createTopicController,
  findFloorAtReadingLine,
  getPageForFloor,
  isScrollKey,
  normalizeRecord,
  parseTopicRoute,
  startUserscript,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = API;
} else {
  startUserscript();
}
