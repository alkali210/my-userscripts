// ==UserScript==
// @name         CSDN 清爽阅读
// @namespace    https://blog.csdn.net/
// @version      1.0.0
// @description  精简博客文章和作者主页，展开已加载的正文，恢复复制并阻止自动跳转登录。
// @match        *://*.csdn.net/*
// @exclude      *://passport.csdn.net/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // 只放行用户主动打开的登录页，包括点击后由站点脚本发起的跳转。
  let loginUntil = 0;
  window.addEventListener('click', event => {
    if (!event.isTrusted) return;
    const button = event.target.closest?.('a, button, [role="button"], [class*="login"], [id*="login"]');
    if (button && (button.hostname === 'passport.csdn.net' ||
        /登录|注册/.test(button.innerText + button.title))) {
      loginUntil = performance.now() + 1500;
    }
  }, true);
  window.navigation?.addEventListener('navigate', event => {
    if (!event.cancelable || event.userInitiated || performance.now() < loginUntil) return;
    if (new URL(event.destination.url).hostname === 'passport.csdn.net') {
      event.preventDefault();
    }
  });

  if (!/(^|\.)blog\.csdn\.net$/.test(location.hostname)) return;

  const content = '#article_content, #content_views';
  const article = /\/article\/details\//.test(location.pathname);
  const profile = /^\/[^/]+(?:\/article\/list(?:\/\d+)?)?\/?$/.test(location.pathname) ||
    location.hostname.endsWith('.blog.csdn.net');
  if (!article && !profile) return;
  if (article) {
    // 保留浏览器默认的选择和复制行为，阻止站点改写剪贴板。
    for (const type of ['copy', 'selectstart', 'contextmenu', 'keydown']) {
      window.addEventListener(type, event => {
        if (type === 'keydown' && !((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c')) return;
        const anchor = window.getSelection()?.anchorNode;
        const start = anchor?.nodeType === Node.TEXT_NODE ? anchor.parentElement : anchor;
        if (event.target.closest?.(content) || (type !== 'selectstart' && start?.closest?.(content))) {
          event.stopImmediatePropagation();
        }
      }, true);
    }
  }

  const style = document.createElement('style');
  style.textContent = `
    .passport-login-container, .passport-login-tip-container, .passport-login-mark,
    .csdn-side-toolbar, .csdn-side-toolbar-new, .toolbar-advert, .login-mark,
    .recommend-right, .blog_container_aside .ad-box,
    [data-cq-popup], .hide-article-box, .hide-article-pos, .read_more_mask,
    #dmp_ad_58, .hljs-button, .login-box .login-tip {
      display: none !important;
    }
    html, body { overflow-y: auto !important; }
    html { min-width: 0 !important; }
    body.cq-path { background: #fff !important; }
    .cq-path > :not(.cq-path, .cq-keep, script, style, link) { display: none !important; }
    html body .cq-path, html body :is(#article_content, #content_views) {
      display: block !important;
      position: static !important;
      float: none !important;
      width: auto !important;
      min-width: 0 !important;
      max-width: none !important;
      height: auto !important;
      max-height: none !important;
      overflow: visible !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      box-shadow: none !important;
      filter: none !important;
      mask-image: none !important;
      pointer-events: auto !important;
    }
    html body.cq-path {
      box-sizing: border-box !important;
      width: 100% !important;
      min-width: 0 !important;
      max-width: 940px !important;
      margin: 0 auto !important;
      padding: 32px clamp(16px, 4vw, 40px) !important;
      height: auto !important;
      position: static !important;
    }
    #article_content::after, #content_views::after { display: none !important; }
    body :is(#article_content, #content_views, #content_views *, #article_content *),
    body #content_views pre, body #content_views pre code, body #content_views pre code * {
      -webkit-user-select: text !important;
      user-select: text !important;
    }
    #content_views pre { overflow-x: auto !important; }
    #content_views img { max-width: 100% !important; }
  `;

  // 只精简正文外层。正文中的图表、代码、链接及自定义排版保持原样。
  function simplifyArticle() {
    const text = document.querySelector('#content_views') || document.querySelector('#article_content');
    if (!text || !document.body.contains(text)) return;
    const title = document.querySelector('#articleContentId, .article-title-box h1');
    const author = document.querySelector('#uid, .article-info-box .follow-nickName');
    for (const node of [text, title, author]) {
      if (!node || (node !== text && text.contains(node))) continue;
      node.classList.add('cq-keep');
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        parent.classList.add('cq-path');
        if (parent === document.body) break;
      }
    }
  }

  const candidates = 'div, aside, iframe, section, footer, dialog, [role="dialog"]';
  function checkPopup(element) {
    if (!element.matches(candidates) || element.matches('[data-cq-popup], .cq-path, .cq-keep, #csdn-toolbar')) return;
    // 正文外的同级元素已由 CSS 隐藏，无需再检查布局。
    if (article && !element.closest(content)) return;
    const position = getComputedStyle(element).position;
    const unlock = position === 'absolute' && element.textContent.includes('免费解锁完整内容');
    if (position !== 'fixed' && !unlock) return;
    if (element.querySelector('nav, #csdn-toolbar, #article_content, #content_views')) return;
    element.setAttribute('data-cq-popup', '');
  }

  function start() {
    document.head.append(style);
    if (article) simplifyArticle();
    document.body.querySelectorAll(candidates).forEach(checkPopup);
    new MutationObserver(records => {
      if (article && !document.querySelector('.cq-keep:is(#content_views, #article_content)')) simplifyArticle();
      for (const record of records) {
        if (record.type === 'attributes') checkPopup(record.target);
        for (const node of record.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue;
          checkPopup(node);
          node.querySelectorAll(candidates).forEach(checkPopup);
        }
      }
    }).observe(document.body, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'],
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
