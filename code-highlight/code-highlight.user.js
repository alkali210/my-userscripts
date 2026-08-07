// ==UserScript==
// @name         KDays 代码块语法高亮
// @namespace    https://bbs2.kdays.net/
// @version      1.0.0
// @description  为 KDays 帖子中的 BBCode/Markdown 代码块添加语法高亮
// @author       alkali
// @match        *://bbs2.kdays.net/read/*
// @require      https://cdn.jsdelivr.net/gh/highlightjs/cdn-release@11.11.1/build/highlight.min.js
// @grant        GM_addStyle
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    /*
     * 只在代码块没有语言元数据时，才从这个白名单中自动识别
     * 需要增减语言时可直接修改此数组，使用 Highlight.js 的标准语言名
     */
    const AUTO_DETECT_LANGUAGES = [
        'javascript', 'typescript', 'python', 'java', 'csharp', 'cpp',
        'go', 'rust', 'bash', 'json', 'xml', 'css', 'sql'
    ];

    const CODE_SELECTOR = [
        '.post-content .code-block-wrapper pre',
        '.post-content pre.code-brush',
        '.comment-content .code-block-wrapper pre',
        '.comment-content pre.code-brush'
    ].join(',');

    const LANGUAGE_ALIASES = {
        'c++': 'cpp', 'cplusplus': 'cpp',
        'c#': 'csharp', 'cs': 'csharp',
        'js': 'javascript', 'jsx': 'javascript',
        'ts': 'typescript', 'tsx': 'typescript',
        'py': 'python',
        'golang': 'go',
        'rs': 'rust',
        'sh': 'bash', 'shell': 'bash', 'zsh': 'bash',
        'html': 'xml', 'htm': 'xml', 'svg': 'xml',
        'yml': 'yaml',
        'md': 'markdown'
    };

    const GENERIC_LABELS = new Set(['', 'code', '代码', 'auto', 'automatic']);
    const PLAIN_TEXT_LABELS = new Set(['text', 'txt', 'plain', 'plaintext', 'nohighlight', 'none']);

    GM_addStyle(`
    .code-block-wrapper > pre.code-brush.hljs,
    .post-content > pre.code-brush.hljs,
    .comment-content > pre.code-brush.hljs,
    .code-block-wrapper > pre > code.hljs {
      --kd-code-bg: #f6f8fa;
      --kd-code-fg: #24292f;
      box-sizing: border-box;
      display: block;
      overflow-x: auto;
      padding: 1em;
      color: var(--kd-code-fg);
      background: var(--kd-code-bg);
      tab-size: 4;
    }
    .hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
    .hljs-keyword, .hljs-selector-tag, .hljs-literal, .hljs-type { color: #cf222e; }
    .hljs-title, .hljs-title.class_, .hljs-title.function_ { color: #8250df; }
    .hljs-attr, .hljs-attribute, .hljs-variable, .hljs-template-variable { color: #953800; }
    .hljs-string, .hljs-regexp, .hljs-addition { color: #0a3069; }
    .hljs-number, .hljs-symbol, .hljs-bullet { color: #0550ae; }
    .hljs-built_in, .hljs-meta { color: #116329; }
    .hljs-section, .hljs-name, .hljs-selector-id, .hljs-selector-class { color: #8250df; }
    .hljs-deletion { color: #82071e; background: #ffebe9; }
    .hljs-addition { background: #dafbe1; }
    .hljs-emphasis { font-style: italic; }
    .hljs-strong { font-weight: 700; }

    html[data-theme="dark"] .code-block-wrapper > pre.code-brush.hljs,
    html[data-theme="dark"] .post-content > pre.code-brush.hljs,
    html[data-theme="dark"] .comment-content > pre.code-brush.hljs,
    html[data-theme="dark"] .code-block-wrapper > pre > code.hljs {
      --kd-code-bg: #161b22;
      --kd-code-fg: #c9d1d9;
    }
    html[data-theme="dark"] .hljs-comment,
    html[data-theme="dark"] .hljs-quote { color: #8b949e; }
    html[data-theme="dark"] .hljs-keyword,
    html[data-theme="dark"] .hljs-selector-tag,
    html[data-theme="dark"] .hljs-literal,
    html[data-theme="dark"] .hljs-type { color: #ff7b72; }
    html[data-theme="dark"] .hljs-title,
    html[data-theme="dark"] .hljs-title.class_,
    html[data-theme="dark"] .hljs-title.function_,
    html[data-theme="dark"] .hljs-section,
    html[data-theme="dark"] .hljs-name,
    html[data-theme="dark"] .hljs-selector-id,
    html[data-theme="dark"] .hljs-selector-class { color: #d2a8ff; }
    html[data-theme="dark"] .hljs-attr,
    html[data-theme="dark"] .hljs-attribute,
    html[data-theme="dark"] .hljs-variable,
    html[data-theme="dark"] .hljs-template-variable { color: #ffa657; }
    html[data-theme="dark"] .hljs-string,
    html[data-theme="dark"] .hljs-regexp,
    html[data-theme="dark"] .hljs-addition { color: #a5d6ff; }
    html[data-theme="dark"] .hljs-number,
    html[data-theme="dark"] .hljs-symbol,
    html[data-theme="dark"] .hljs-bullet { color: #79c0ff; }
    html[data-theme="dark"] .hljs-built_in,
    html[data-theme="dark"] .hljs-meta { color: #7ee787; }
  `);

    function cleanLanguageName(value) {
        return String(value || '')
            .trim()
            .toLowerCase()
            .replace(/^language-/, '')
            .replace(/^lang-/, '');
    }

    function normalizeLanguage(value) {
        const name = cleanLanguageName(value);
        return LANGUAGE_ALIASES[name] || name;
    }

    function getLanguageMetadata(pre) {
        const values = [
            pre.dataset.style,
            pre.dataset.language,
            pre.dataset.lang
        ];

        const code = pre.querySelector(':scope > code');
        const classOwners = [pre, code].filter(Boolean);
        for (const owner of classOwners) {
            for (const className of owner.classList) {
                if (/^(?:language|lang)-/i.test(className)) values.push(className);
            }
        }

        const wrapper = pre.closest('.code-block-wrapper');
        const label = wrapper?.querySelector('.code-block-header .code-lang');
        if (label) values.push(label.textContent);

        for (const value of values) {
            const raw = cleanLanguageName(value);
            if (!GENERIC_LABELS.has(raw)) return { language: normalizeLanguage(raw), label };
        }
        return { language: null, label };
    }

    function setAutoDetectedLabel(label, language) {
        if (!label || label.dataset.kdHighlightLabel) return;
        label.dataset.kdHighlightLabel = label.textContent;
        label.textContent = `Code · ${language}`;
        label.title = '由 Highlight.js 自动识别（仅在限定的常用语言中选择）';
    }

    function getHighlighter() {
        // @require 通常把 hljs 暴露为全局变量；不同 userscript 沙箱对 window
        // 的代理方式略有差异，因此同时兼容词法全局和 window 属性。
        if (typeof hljs !== 'undefined') return hljs;
        return window.hljs;
    }

    function isSingleLine(text) {
        // 编辑器有时会在代码块末尾附带换行；末尾换行不应把单行代码变成多行。
        const normalized = String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
        return !normalized.includes('\n');
    }

    function markAsPlaintext(pre, target) {
        target.classList.add('hljs');
        pre.dataset.kdHighlighted = 'plaintext';
    }

    function highlight(pre) {
        const highlighter = getHighlighter();
        if (pre.dataset.kdHighlighted || !highlighter) return;

        // 先标记，防止重复处理
        pre.dataset.kdHighlighted = 'pending';
        const target = pre.matches('code') ? pre : (pre.querySelector(':scope > code') || pre);

        // 单行代码块无论如何都认为是纯文本
        if (isSingleLine(target.textContent)) {
            markAsPlaintext(pre, target);
            return;
        }

        const { language, label } = getLanguageMetadata(pre);

        try {
            if (language) {
                if (PLAIN_TEXT_LABELS.has(language)) {
                    markAsPlaintext(pre, target);
                    return;
                }

                // 有明确标注时不识别
                if (!highlighter.getLanguage(language)) {
                    target.classList.add('hljs');
                    pre.dataset.kdHighlighted = 'unsupported';
                    return;
                }
                target.classList.add(`language-${language}`);
                highlighter.highlightElement(target);
                pre.dataset.kdHighlighted = language;
                return;
            }

            const available = AUTO_DETECT_LANGUAGES.filter((name) => highlighter.getLanguage(name));
            const result = highlighter.highlightAuto(target.textContent, available);

            // highlightAuto 会把“无匹配”表示为没有 language，此时认为是纯文本
            if (!result.language || result.relevance <= 0) {
                markAsPlaintext(pre, target);
                return;
            }

            target.innerHTML = result.value;
            target.classList.add('hljs');
            target.classList.add(`language-${result.language}`);
            pre.dataset.kdHighlighted = result.language;
            setAutoDetectedLabel(label, result.language);
        } catch (error) {
            pre.dataset.kdHighlighted = 'error';
            console.warn('[KDays code highlight] 处理代码块失败：', error);
        }
    }

    function highlightAll(root = document) {
        if (root.nodeType === Node.ELEMENT_NODE && root.matches(CODE_SELECTOR)) highlight(root);
        root.querySelectorAll?.(CODE_SELECTOR).forEach(highlight);
    }

    highlightAll();

    const observer = new MutationObserver((records) => {
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.nodeType === Node.ELEMENT_NODE) highlightAll(node);
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
})();
