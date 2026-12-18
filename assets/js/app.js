/* HYAPL Profile Studio application logic. */
(function () {
  "use strict";

  var DATA = window.APPLE_PAYLOAD_DATA;
  var BASE_LIB = (DATA && DATA.library) || [];
  var LIB = BASE_LIB.slice();
  var INDEX = Profile.libraryIndex(LIB);
  var TEMPLATES = window.PROFILE_TEMPLATES || [];
  var DRAFT_STORAGE_KEY = "hyapl-profile-studio:draft:v1";
  var THEME_STORAGE_KEY = "hyapl-profile-studio:theme:v1";
  var MAX_DRAFT_BYTES = 4.2 * 1024 * 1024;

  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };

  var state = {
    profile: null,
    selectedUid: null,
    docs: { open: false, uid: null, path: null },
    showValidation: false,
    lastIssues: [],
    lastSummary: null,
    filters: {},
    showAll: {},
    filledOnly: {},
    theme: "light",
    signature: null,
    saveTimer: null,
    lastSaved: null,
    pendingConfirm: null,
    lastFocus: null,
    library: { query: "", category: "全部", platform: "all", feature: "all", limit: 60 },
    sign: null,
    previewXml: "",
    dragUid: null,
    customRaw: "{}",
    share: { certPem: "", certChain: "", includeKey: false, privateKeyPem: "" },
    sharedCertSeed: null,
  };

  /* ----------------------------------------------------------------------- */
  /* Utilities                                                               */
  /* ----------------------------------------------------------------------- */

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/\n/g, "&#10;");
  }

  function clone(value) {
    return Profile.clone(value);
  }

  function pathKey(path) {
    var out = "";
    (path || []).forEach(function (segment, index) {
      if (typeof segment === "number") {
        out += "[" + segment + "]";
      } else {
        out += (index ? "." : "") + segment;
      }
    });
    return out;
  }

  function pathAttr(path) {
    return escapeAttr(encodeURIComponent(JSON.stringify(path || [])));
  }

  function decodePath(value) {
    try {
      var parsed = JSON.parse(decodeURIComponent(value || "[]"));
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function getByPath(root, path) {
    var current = root;
    for (var i = 0; i < path.length; i++) {
      if (current === null || current === undefined) return undefined;
      current = current[path[i]];
    }
    return current;
  }

  function setByPath(root, path, value) {
    if (!path.length) return;
    var current = root;
    for (var i = 0; i < path.length - 1; i++) {
      var segment = path[i];
      var next = path[i + 1];
      if (current[segment] === null || typeof current[segment] !== "object") {
        current[segment] = typeof next === "number" ? [] : {};
      }
      current = current[segment];
    }
    var last = path[path.length - 1];
    if (value === undefined || value === "") {
      if (Array.isArray(current) && typeof last === "number") current.splice(last, 1);
      else delete current[last];
    } else {
      current[last] = value;
    }
  }


  function hasOwn(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function debounce(fn, delay) {
    var timer = null;
    return function () {
      var args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(null, args); }, delay);
    };
  }

  function formatBytes(bytes) {
    if (!isFinite(bytes) || bytes <= 0) return "0 B";
    var units = ["B", "KB", "MB", "GB"];
    var i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + " " + units[i];
  }

  function base64Size(base64) {
    var clean = String(base64 || "").replace(/\s+/g, "");
    if (!clean) return 0;
    var padding = (clean.match(/=+$/) || [""])[0].length;
    return Math.max(0, Math.floor(clean.length * 3 / 4) - padding);
  }

  function formatTime(date) {
    var d = date ? new Date(date) : new Date();
    if (!isFinite(d.getTime())) return "";
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function localizeData(value, fallback) {
    if (!value) return fallback || value || "";
    if (!window.I18N || window.I18N.language === "zh") return value;
    var translated = window.I18N.t(value);
    if (translated !== value) return translated;
    return /[\u4e00-\u9fff]/.test(value) ? (fallback || value) : value;
  }

  function schemaName(schema) {
    if (!schema) return "";
    return localizeData(schema.name, schema.officialName || schema.payloadType || "");
  }

  function schemaTagline(schema) {
    if (!schema) return "";
    return localizeData(schema.tagline, schema.summary || "");
  }

  function humanLabel(field) {
    return localizeData(field.label || field.key, field.key);
  }

  function fieldTypeLabel(field) {
    if (!field) return "未知";
    if (field.type === "boolean") return "布尔值";
    if (field.type === "integer") return "整数";
    if (field.type === "number") return "数字";
    if (field.type === "string") return "字符串";
    if (field.type === "data") return "二进制数据（Base64）";
    if (field.type === "date") return "日期";
    if (field.type === "object") return "字典" + (field.fields ? " · " + field.fields.length + " 项" : "");
    if (field.type === "array") {
      if (field.items && field.items.type === "object" && field.items.fields) {
        return "对象数组 · " + field.items.fields.length + " 项/条";
      }
      if (field.items && field.items.type === "array") return "二维数组";
      return "数组" + (field.items && field.items.type ? " · " + field.items.type : "");
    }
    return "任意值";
  }

  function formatDefault(field) {
    if (!hasOwn(field, "default")) return "未设置";
    var value = field.default;
    if (typeof value === "boolean") return value ? "true" : "false";
    if (Array.isArray(value)) return JSON.stringify(value);
    if (value && typeof value === "object") return JSON.stringify(value);
    if (value === "") return "空字符串";
    return String(value);
  }


  function inlineDoc(text) {
    return escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");
  }

  function formatDoc(text) {
    var value = String(text || "").trim();
    if (!value) return '<p class="muted">Apple 官方文档未提供更多说明。</p>';
    return value.split(/\n{2,}/).map(function (block) {
      var lines = block.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
      if (!lines.length) return "";
      if (lines.every(function (line) { return /^[•\-]\s+/.test(line); })) {
        return "<ul>" + lines.map(function (line) {
          return "<li>" + inlineDoc(line.replace(/^[•\-]\s+/, "")) + "</li>";
        }).join("") + "</ul>";
      }
      if (lines.every(function (line) { return /^\d+[.)]\s+/.test(line); })) {
        return "<ol>" + lines.map(function (line) {
          return "<li>" + inlineDoc(line.replace(/^\d+[.)]\s+/, "")) + "</li>";
        }).join("") + "</ol>";
      }
      return "<p>" + lines.map(inlineDoc).join("<br>") + "</p>";
    }).join("");
  }

  function payloadByUid(uid) {
    return (state.profile.payloads || []).find(function (p) { return p.uid === uid; });
  }

  function schemaFor(payload) {
    return payload ? Profile.schemaFor(payload, INDEX) : null;
  }

  function primaryFieldKeys(schema) {
    if (!schema) return [];
    var keys = schema.primary || [];
    var existing = keys.filter(function (key) {
      return (schema.fields || []).some(function (f) { return f.key === key; });
    });
    if (existing.length) return existing;
    return (schema.fields || []).slice(0, 8).map(function (f) { return f.key; });
  }

  function ensureSelection() {
    if (!state.profile.payloads.length) {
      state.selectedUid = null;
      return;
    }
    if (!payloadByUid(state.selectedUid)) state.selectedUid = state.profile.payloads[0].uid;
  }

  function payloadIssues(uid, issues) {
    return (issues || state.lastIssues || []).filter(function (issue) { return issue.payloadUid === uid; });
  }

  function issueKey(path) {
    var value = String(path || "");
    if (value.indexOf("values.") === 0) value = value.slice(7);
    if (value.indexOf("meta.") === 0) return null;
    return value;
  }

  function findIssue(issues, uid, path) {
    var key = pathKey(path);
    return (issues || []).find(function (issue) {
      return issue.payloadUid === uid && issueKey(issue.path) === key;
    });
  }

  function fieldMatches(field, query) {
    if (!query) return true;
    var q = query.toLowerCase();
    if ((field.key || "").toLowerCase().indexOf(q) !== -1) return true;
    if ((field.label || "").toLowerCase().indexOf(q) !== -1) return true;
    if ((field.doc || "").toLowerCase().indexOf(q) !== -1) return true;
    if (field.fields && field.fields.some(function (child) { return fieldMatches(child, query); })) return true;
    if (field.items && field.items.fields && field.items.fields.some(function (child) { return fieldMatches(child, query); })) return true;
    return false;
  }

  function isMultiline(field) {
    return /description|message|text|footnote|comment|notes|loginwindowtext/i.test(field.key) ||
      (field.doc || "").length > 900;
  }

  function isSensitive(field) {
    return field.sensitive === true || /password|passphrase|secret|challenge|sharedsecret|removalpassword|apikey|api_key|token/i.test(field.key);
  }

  function isWide(field) {
    return field.type === "data" || field.type === "object" || field.type === "array" ||
      field.type === "raw" || isMultiline(field);
  }

  function platformChips(platforms) {
    if (!platforms || !platforms.length) return '<span class="pill">平台未知</span>';
    var unique = [];
    platforms.forEach(function (p) {
      var name = p === "Mac Catalyst" ? "macOS" : p;
      if (unique.indexOf(name) === -1) unique.push(name);
    });
    return '<div class="platform-badges">' + unique.slice(0, 5).map(function (p) {
      return '<span class="platform-badge">' + escapeHtml(p) + "</span>";
    }).join("") + "</div>";
  }

  function schemaConstraints(schema) {
    if (!schema) return [];
    var a = schema.availability || {};
    var out = [];
    if (a["Requires supervision"] && a["Requires supervision"] !== "N/A") out.push("需监督");
    if (a["Requires user-approved MDM"] && a["Requires user-approved MDM"] !== "N/A") out.push("需用户批准");
    if (schema.supervised) out.push("需监督");
    if (schema.userApproved) out.push("需用户批准");
    if (schema.unique) out.push("单实例");
    if (schema.partial) out.push("需人工验证");
    return out.filter(function (label, index) { return out.indexOf(label) === index; });
  }


  function payloadTypeLabel(payload, schema) {
    if (schema && schema.kind === "preference") {
      return "com.apple.ManagedClient.preferences · " + (payload.domain || schema.domain);
    }
    return payload.type || (schema ? schema.payloadType : "");
  }

  function filenameBase() {
    var identifier = String(state.profile.meta.identifier || "").trim();
    var safe = identifier
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "")
      .slice(0, 180);
    return safe || "profile";
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function downloadBytes(bytes, filename) {
    downloadBlob(new Blob([bytes], { type: "application/octet-stream" }), filename);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        resolve();
      } catch (e) {
        reject(e);
      } finally {
        area.remove();
      }
    });
  }

  function toast(message, type) {
    type = type || "info";
    var root = $("#toast-root");
    var el = document.createElement("div");
    el.className = "toast " + type;
    var iconName = type === "success" ? "circleCheck" : type === "error" ? "circleAlert" : type === "warning" ? "alert" : "circleInfo";
    el.innerHTML = icon(iconName) + "<span>" + escapeHtml(message) + "</span>";
    root.appendChild(el);
    while (root.children.length > 4) root.removeChild(root.firstElementChild);
    setTimeout(function () {
      el.classList.add("leaving");
      setTimeout(function () { el.remove(); }, 220);
    }, type === "error" ? 6200 : 4200);
  }

  function setSaveStatus(kind, text) {
    var el = $("#save-status");
    if (!el) return;
    el.className = "save-status" + (kind === "saving" ? " saving" : kind === "error" ? " error" : "");
    el.innerHTML = '<span class="save-dot"></span><span>' + escapeHtml(text) + "</span>";
  }

  function updateMetaNameDom() {
    var name = state.profile.meta.name || window.PROFILE_DEFAULT_NAME || "未命名配置描述文件";
    var top = $("#topbar-name");
    if (top) top.textContent = name;
    var side = $("#meta-summary");
    if (side) side.textContent = name;
  }

  function markChanged() {
    if (state.signature) {
      state.signature = null;
      var sigPill = $('[data-badge="signature"]');
      if (sigPill) {
        sigPill.className = "topbar-fact";
        sigPill.textContent = "未签名";
      }
      toast("内容已修改，原签名已失效", "warning");
    }
    setSaveStatus("saving", "正在保存…");
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveDraft, 550);
  }

  function saveDraft() {
    if (!state.profile) return;
    try {
      var payload = JSON.stringify({
        v: 1,
        profile: state.profile,
        selectedUid: state.selectedUid,
        savedAt: new Date().toISOString(),
      });
      if (payload.length > MAX_DRAFT_BYTES) {
        setSaveStatus("error", "草稿过大，未自动保存");
        return;
      }
      localStorage.setItem(DRAFT_STORAGE_KEY, payload);
      state.lastSaved = new Date();
      setSaveStatus("saved", "已保存 " + formatTime(state.lastSaved));
      renderTopbar();
      var dot = $("#meta-dot");
      if (dot) {
        var summary = state.lastSummary || Profile.summary(state.profile, INDEX);
        dot.className = "side-dot" + (summary.errors ? " error" : summary.warnings ? " warn" : state.profile.payloads.length ? " ok" : "");
      }
    } catch (e) {
      setSaveStatus("error", "浏览器存储不可用");
    }
  }

  function loadDraft() {
    try {
      var raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.v !== 1 || !parsed.profile || !Array.isArray(parsed.profile.payloads)) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function normalizeProfile(profile) {
    var base = Profile.newProfile();
    profile.meta = Object.assign(base.meta, profile.meta || {});
    profile.meta.extra = profile.meta.extra || {};
    if (!profile.meta.uuid) profile.meta.uuid = Profile.uuid();
    profile.payloads = (profile.payloads || []).map(function (payload) {
      payload.uid = payload.uid || Profile.uuid();
      payload.uuid = payload.uuid || Profile.uuid();
      payload.values = payload.values || {};
      payload.extra = payload.extra || {};
      payload.type = payload.type || "";
      payload.name = payload.name || (schemaFor(payload) || {}).name || localizeData("未命名载荷", "Untitled payload");
      payload.custom = !!payload.custom;
      if (payload.enabled === undefined) payload.enabled = true;
      return payload;
    });
    return profile;
  }

  /* ----------------------------------------------------------------------- */
  /* Theme                                                                   */
  /* ----------------------------------------------------------------------- */

  function systemTheme() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", state.theme === "dark" ? "#0b0b0d" : "#f5f5f7");
    var iconSlot = $('[data-action="toggle-theme"] [data-icon]');
    if (iconSlot) {
      iconSlot.setAttribute("data-icon", state.theme === "dark" ? "moon" : "sun");
      iconSlot.innerHTML = icon(state.theme === "dark" ? "moon" : "sun");
    }
    var btn = $('[data-action="toggle-theme"]');
    if (btn) {
      var themeLabel = state.theme === "dark" ? "切换到浅色模式" : "切换到深色模式";
      btn.setAttribute("aria-label", window.I18N ? window.I18N.t(themeLabel) : themeLabel);
    }
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(THEME_STORAGE_KEY); } catch (e) { /* ignore */ }
    applyTheme(saved === "dark" || saved === "light" ? saved : systemTheme());
  }

  function toggleTheme() {
    var next = state.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch (e) { /* ignore */ }
  }

  /* ----------------------------------------------------------------------- */
  /* Modals                                                                  */
  /* ----------------------------------------------------------------------- */

  function openModal(options) {
    closeModal(true);
    state.lastFocus = document.activeElement;
    var root = $("#modal-root");
    var size = options.size ? " " + options.size : "";
    var bodyClass = options.flush ? "modal-body flush" : "modal-body";
    root.innerHTML =
      '<div class="modal-backdrop" data-modal-backdrop>' +
        '<div class="modal' + size + '" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
          '<div class="modal-head">' +
            '<div class="modal-head-copy">' +
              (options.kicker ? '<div class="modal-kicker">' + icon(options.kickerIcon || "sparkles") + escapeHtml(options.kicker) + "</div>" : "") +
              '<h2 class="modal-title" id="modal-title">' + escapeHtml(options.title || "") + "</h2>" +
              (options.subtitle ? '<p class="modal-subtitle">' + escapeHtml(options.subtitle) + "</p>" : "") +
            "</div>" +
            '<button type="button" class="modal-close" data-action="close-modal" aria-label="关闭">' + icon("close") + "</button>" +
          "</div>" +
          '<div class="' + bodyClass + '" id="modal-body">' + (options.body || "") + "</div>" +
          (options.footer ? '<div class="modal-foot" id="modal-foot">' + options.footer + "</div>" : "") +
        "</div>" +
      "</div>";
    document.body.classList.add("modal-open");
    setTimeout(function () {
      var focusTarget = root.querySelector("[data-autofocus]") || root.querySelector("input, textarea, select, button");
      if (focusTarget) focusTarget.focus();
    }, 40);
  }

  function closeModal(silent) {
    var root = $("#modal-root");
    if (root) root.innerHTML = "";
    document.body.classList.remove("modal-open");
    if (state.pendingConfirm) {
      var resolve = state.pendingConfirm;
      state.pendingConfirm = null;
      resolve(false);
    }
    if (!silent && state.sign) {
      state.sign.creds = null;
      state.sign.password = "";
      state.sign.keyPassword = "";
    }
    if (!silent && state.lastFocus && state.lastFocus.focus) {
      try { state.lastFocus.focus(); } catch (e) { /* ignore */ }
    }
  }

  function confirmDialog(options) {
    return new Promise(function (resolve) {
      openModal({
        size: "small",
        kicker: options.kicker || "确认",
        kickerIcon: options.icon || "alert",
        title: options.title || "确认操作",
        subtitle: options.subtitle,
        body: '<div class="sign-note">' + escapeHtml(options.message || "") + "</div>",
        footer:
          '<button type="button" class="btn ghost" data-action="confirm-no">' + escapeHtml(options.cancelLabel || "取消") + "</button>" +
          '<button type="button" class="btn ' + (options.danger ? "danger" : "primary") + '" data-action="confirm-yes">' + escapeHtml(options.confirmLabel || "确认") + "</button>",
      });
      state.pendingConfirm = resolve;
    });
  }

  /* ----------------------------------------------------------------------- */
  /* Rendering — top bar & sidebar                                           */
  /* ----------------------------------------------------------------------- */

  function renderTopbar() {
    var p = state.profile;
    var name = p.meta.name || window.PROFILE_DEFAULT_NAME || "未命名配置描述文件";
    var top = $("#topbar-name");
    if (top) top.textContent = name;

    var summary = Profile.summary(p, INDEX);
    state.lastSummary = summary;
    var facts = [];
    var disabledCount = p.payloads.filter(function (payload) { return payload.enabled === false; }).length;
    facts.push({ text: p.payloads.length + " 个载荷" + (disabledCount ? " / " + disabledCount + " 个已停用" : "") });
    var platforms = (summary.platforms || []).filter(function (x) { return x !== "Mac Catalyst"; });
    var platformFact = platforms.length ? (platforms.length > 3 ? platforms.length + " 个平台" : platforms.join(" / ")) : "未选择平台";
    if (platforms.length) facts.push({ text: platforms.slice(0, 3).join(" / ") });
    facts.push({ text: state.signature ? "已签名" : "未签名", badge: "signature", className: state.signature ? "is-ok" : "" });
    if (summary.errors) facts.push({ text: summary.errors + " 个错误", className: "is-error" });
    else if (summary.warnings) facts.push({ text: summary.warnings + " 个警告", className: "is-warn" });
    var badgeBox = $("#topbar-badges");
    if (badgeBox) {
      badgeBox.innerHTML = facts.map(function (fact, index) {
        return (index ? '<span class="topbar-sep">·</span>' : "") +
          '<span class="topbar-fact ' + (fact.className || "") + '"' + (fact.badge ? ' data-badge="' + fact.badge + '"' : "") + ">" +
          escapeHtml(fact.text) + "</span>";
      }).join("");
    }

    var count = $("#payload-count");
    if (count) count.textContent = String(p.payloads.length);
    var libCount = $("#library-count");
    if (libCount) libCount.textContent = LIB.length + " 种载荷";
  }

  function renderSidebar() {
    var p = state.profile;
    var summary = state.lastSummary || Profile.summary(p, INDEX);
    var dot = $("#meta-dot");
    if (dot) {
      dot.className = "side-dot" + (summary.errors ? " error" : summary.warnings ? " warn" : p.payloads.length ? " ok" : "");
    }
    var metaSummary = $("#meta-summary");
    if (metaSummary) metaSummary.textContent = p.meta.name || window.PROFILE_DEFAULT_NAME || "未命名配置描述文件";

    var list = $("#payload-list");
    if (!list) return;
    if (!p.payloads.length) {
      list.innerHTML = "";
      return;
    }
    list.innerHTML = p.payloads.map(function (payload, i) {
      var schema = schemaFor(payload);
      var active = payload.uid === state.selectedUid;
      return '<button type="button" class="payload-nav-item' + (active ? " active" : "") + (payload.enabled === false ? " is-disabled" : "") + '" data-action="select-payload" data-uid="' + escapeAttr(payload.uid) + '">' +
        icon(schema ? schema.icon : "file") +
        '<span class="payload-nav-text">' + escapeHtml(localizeData(payload.name || "未命名载荷", schemaName(schema) || "Payload")) + "</span>" +
        '<span class="payload-nav-index">' + String(i + 1).padStart(2, "0") + "</span>" +
      "</button>";
    }).join("");
  }

  /* ----------------------------------------------------------------------- */
  /* Rendering — main                                                        */
  /* ----------------------------------------------------------------------- */

  function renderMain(options) {
    options = options || {};
    ensureSelection();
    var scroll = $("#main-scroll");
    var previousScroll = scroll ? scroll.scrollTop : 0;
    var issues = Profile.validate(state.profile, INDEX);
    state.lastIssues = issues;
    state.lastSummary = Profile.summary(state.profile, INDEX);

    var html = renderHero();
    if (!state.profile.payloads.length) {
      html += renderEmptyState();
    } else {
      html +=
        '<div class="section-head">' +
          '<div class="section-title">载荷 <small>' + state.profile.payloads.length + " 个</small></div>" +
          '<div class="section-actions">' +
            '<button type="button" class="btn ghost" data-action="open-library">' + icon("plus") + "添加载荷</button>" +
          "</div>" +
        "</div>" +
        '<div class="payload-stack">' +
          state.profile.payloads.map(function (payload, i) { return renderPayloadCard(payload, i, issues); }).join("") +
          renderAddAnotherCard() +
        "</div>";
    }
    var main = $("#main-content");
    if (main) main.innerHTML = html;

    if (options.scrollToUid) {
      var card = $('[data-payload-card="' + CSS.escape(options.scrollToUid) + '"]');
      if (card) {
        requestAnimationFrame(function () { card.scrollIntoView({ block: "start", behavior: "smooth" }); });
      }
    } else if (scroll && options.preserveScroll !== false) {
      requestAnimationFrame(function () { scroll.scrollTop = previousScroll; });
    }
    renderTopbar();
    renderSidebar();
    if (state.docs.open) renderDocs();
  }

  function renderHero() {
    var p = state.profile;
    var meta = p.meta;
    var summary = state.lastSummary || Profile.summary(p, INDEX);
    var platforms = (summary.platforms || []).filter(function (x) { return x !== "Mac Catalyst"; });
    var platformFact = platforms.length ? (platforms.length > 3 ? platforms.length + " 个平台" : platforms.join(" / ")) : "未选择平台";
    var expiry = meta.expirationDate ? String(meta.expirationDate).slice(0, 10) : "";
    return '<section class="profile-hero" id="meta-card" aria-labelledby="profile-title">' +
      '<div class="hero-head">' +
        '<div class="hero-kicker">基础信息</div>' +
        '<div class="hero-title-row">' +
          '<input class="hero-title-input" id="profile-title" type="text" data-meta="name" data-i18n-value value="' + escapeAttr(meta.name) + '" placeholder="描述文件名称" aria-label="描述文件名称">' +
        "</div>" +
        (p.payloads.length ? '<div class="hero-meta-row">' +
          '<span class="hero-fact">' + p.payloads.length + " 个载荷</span>" +
          '<span class="hero-sep">/</span>' +
          '<span class="hero-fact">' + escapeHtml(platformFact) + "</span>" +
        "</div>" : "") +
      "</div>" +
      '<div class="hero-form">' +
        '<div class="field">' +
          '<div class="field-label-row"><label class="field-label" for="meta-identifier">标识符</label><span class="field-required">必填</span></div>' +
          '<div class="field-control"><input id="meta-identifier" type="text" data-meta="identifier" value="' + escapeAttr(meta.identifier) + '" spellcheck="false" autocomplete="off" placeholder="com.example.profile"></div>' +
          '<div class="field-hint">反向域名格式，需唯一。</div>' +
        "</div>" +
        '<div class="field">' +
          '<div class="field-label-row"><label class="field-label" for="meta-organization">组织</label></div>' +
          '<div class="field-control"><input id="meta-organization" type="text" data-meta="organization" value="' + escapeAttr(meta.organization) + '" placeholder="组织名称"></div>' +
        "</div>" +
        '<div class="field full">' +
          '<div class="field-label-row"><label class="field-label" for="meta-description">描述</label></div>' +
          '<div class="field-control"><textarea id="meta-description" data-meta="description" rows="2" placeholder="用途、适用设备或联系信息。">' + escapeHtml(meta.description) + "</textarea></div>" +
        "</div>" +
      "</div>" +
      '<div class="hero-options">' +
        '<div class="field hero-option-wide">' +
          '<div class="field-label-row"><span class="field-label">禁止移除</span></div>' +
          '<label class="switch-row">' +
            '<span class="switch-copy">开启后需填写移除密码</span>' +
            '<span class="switch"><input type="checkbox" data-meta="removalDisallowed" aria-label="禁止移除" ' + (meta.removalDisallowed ? "checked" : "") + '><span class="switch-track"></span></span>' +
          "</label>" +
        "</div>" +
        '<div class="field hero-expiry">' +
          '<div class="field-label-row"><label class="field-label" for="meta-expiration">过期日期</label></div>' +
          '<div class="field-control"><input id="meta-expiration" type="date" data-meta="expirationDate" value="' + escapeAttr(expiry) + '"></div>' +
        "</div>" +
        (p.payloads.length ? '<div class="hero-actions">' +
          '<button type="button" class="link-btn" data-action="new-profile">新建空白</button>' +
          '<button type="button" class="link-btn" data-action="open-templates">模板</button>' +
        "</div>" : "") +
      "</div>" +
    "</section>";
  }

  function renderEmptyState() {
    var quick = TEMPLATES.slice(0, 3);
    return '<div class="empty-hero">' +
      '<div class="empty-head">' +
        '<div class="empty-icon">' + icon("doc") + "</div>" +
        "<div><h2>还没有载荷</h2><p>添加一个载荷，或从模板开始。</p></div>" +
      "</div>" +
      '<div class="empty-actions">' +
        '<button type="button" class="btn primary" data-action="open-library">' + icon("plus") + "添加载荷</button>" +
        '<button type="button" class="btn secondary" data-action="open-templates">' + icon("layers") + "套用模板</button>" +
        '<button type="button" class="btn ghost" data-action="open-import">' + icon("upload") + "导入文件</button>" +
      "</div>" +
      '<div class="quick-templates">' +
        quick.map(function (template) {
          return '<button type="button" class="quick-template" data-action="apply-template" data-template="' + escapeAttr(template.id) + '">' +
            '<span class="qt-icon">' + icon(template.icon) + "</span>" +
            '<span class="qt-copy"><strong>' + escapeHtml(localizeData(template.name, template.id)) + "</strong><span>" + escapeHtml(localizeData(template.description, template.id)) + "</span></span>" +
            icon("chevronRight") +
          "</button>";
        }).join("") +
      "</div>" +
    "</div>";
  }

  function renderAddAnotherCard() {
    return '<button type="button" class="add-payload-card" data-action="open-library">' +
      '<span class="add-payload-plus">' + icon("plus") + "</span>" +
      '<span><strong>添加载荷</strong><small>Wi-Fi、证书、限制、VPN、Web Clip 等 ' + LIB.length + " 种</small></span>" +
      icon("chevronRight") +
    "</button>";
  }

  function renderPayloadCard(payload, index, issues) {
    var schema = schemaFor(payload);
    var selected = payload.uid === state.selectedUid;
    var pIssues = payloadIssues(payload.uid, issues);
    var errors = pIssues.filter(function (i) { return i.level === "error"; }).length;
    var warnings = pIssues.filter(function (i) { return i.level === "warning"; }).length;
    var type = payloadTypeLabel(payload, schema);
    var summary = payload.description || (schema ? schemaTagline(schema) : localizeData("自定义载荷", "Custom payload"));
    var platform = schema ? platformChips(schema.platforms.slice(0, 2)) : "";
    return '<article class="payload-card' + (selected ? " active" : "") + (payload.enabled === false ? " is-disabled" : "") + '" data-payload-card="' + escapeAttr(payload.uid) + '">' +
      '<div class="payload-head" data-action="toggle-payload" data-uid="' + escapeAttr(payload.uid) + '">' +
        '<span class="drag-handle" draggable="true" data-drag-handle data-uid="' + escapeAttr(payload.uid) + '" title="拖动排序">' + icon("drag") + "</span>" +
        '<span class="payload-icon">' + icon(schema ? schema.icon : "file") + "</span>" +
        '<div class="payload-title">' +
          '<div class="payload-name-row">' +
            '<span class="payload-name">' + escapeHtml(localizeData(payload.name || "未命名载荷", schemaName(schema) || "Payload")) + "</span>" +
            (payload.enabled === false ? '<span class="pill">已停用</span>' : "") +
            (state.showValidation && errors ? '<span class="pill red">' + errors + " 错误</span>" : "") +
            (state.showValidation && !errors && warnings ? '<span class="pill orange">' + warnings + " 警告</span>" : "") +
          "</div>" +
          '<div class="payload-type">' + escapeHtml(type || "未设置 PayloadType") + "</div>" +
          '<div class="payload-summary">' + escapeHtml(summary) + "</div>" +
        "</div>" +
        '<div class="payload-head-actions">' +
          (schema ? platform : "") +
          (schema ? schemaConstraints(schema).map(function (label) {
            return '<span class="pill orange">' + escapeHtml(label) + "</span>";
          }).join("") : "") +
          '<button type="button" class="icon-btn payload-enable-btn" data-action="toggle-payload-enabled" data-uid="' + escapeAttr(payload.uid) + '" title="' + (payload.enabled === false ? "启用载荷" : "停用载荷") + '" aria-label="' + (payload.enabled === false ? "启用载荷" : "停用载荷") + '">' + icon(payload.enabled === false ? "eyeOff" : "eye") + "</button>" +
          '<button type="button" class="icon-btn payload-doc-btn" data-action="open-payload-docs" data-uid="' + escapeAttr(payload.uid) + '" title="查看官方文档" aria-label="查看官方文档">' + icon("doc") + "</button>" +
          '<button type="button" class="icon-btn payload-duplicate-btn" data-action="duplicate-payload" data-uid="' + escapeAttr(payload.uid) + '" title="复制载荷" aria-label="复制载荷">' + icon("copy") + "</button>" +
          '<button type="button" class="icon-btn payload-delete-btn" data-action="delete-payload" data-uid="' + escapeAttr(payload.uid) + '" title="删除载荷" aria-label="删除载荷">' + icon("trash") + "</button>" +
          '<span class="payload-chevron">' + icon("chevronDown") + "</span>" +
        "</div>" +
      "</div>" +
      (selected ? renderPayloadBody(payload, schema, pIssues) : "") +
    "</article>";
  }

  function fieldHasValue(field, values) {
    if (!values || !Object.prototype.hasOwnProperty.call(values, field.key)) return false;
    var value = values[field.key];
    if (value === undefined || value === null || value === "") return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    return true;
  }

  function renderPayloadBody(payload, schema, issues) {
    var filter = state.filters[payload.uid] || "";
    var showAll = !!state.showAll[payload.uid];
    var fields = schema ? schema.fields : [];
    var errors = issues.filter(function (i) { return i.level === "error"; }).length;
    var warning = issues.filter(function (i) { return i.level === "warning"; }).length;
    var html = '<div class="payload-body">' +
      '<div class="payload-body-top">' +
        '<div class="payload-body-note">' + icon("info") + '<span>' + (schema && schema.kind === "preference"
          ? "应用偏好域 <strong>" + escapeHtml(payload.domain || schema.domain) + "</strong> · 通过 ManagedClient.preferences 导出"
          : (schema ? fields.length + " 个字段" : "字段文档")) + "</span></div>" +
        '<div class="payload-tools">' +
          '<label class="search-field">' + icon("search") + '<input type="search" data-field-filter="' + escapeAttr(payload.uid) + '" value="' + escapeAttr(filter) + '" placeholder="筛选字段" aria-label="筛选字段"></label>' +
          '<button type="button" class="tool-btn' + (state.filledOnly[payload.uid] ? " active" : "") + '" data-action="toggle-filled-only" data-uid="' + escapeAttr(payload.uid) + '">' + icon("check") + "只看已填写</button>" +
          (schema && schema.presets && schema.presets.length ?
            '<select class="tool-select" data-preset-select data-uid="' + escapeAttr(payload.uid) + '" aria-label="套用预设"><option value="">套用预设…</option>' +
              schema.presets.map(function (preset) {
                return '<option value="' + escapeAttr(preset.id) + '">' + escapeHtml(localizeData(preset.name, schemaName(schema))) + "</option>";
              }).join("") + "</select>" : "") +
          '<button type="button" class="tool-btn' + (showAll ? " active" : "") + '" data-action="toggle-all-fields" data-uid="' + escapeAttr(payload.uid) + '">' +
            icon("filterList") + (showAll ? "收起" : "全部") +
          "</button>" +
          '<button type="button" class="tool-btn" data-action="open-payload-docs" data-uid="' + escapeAttr(payload.uid) + '">' + icon("doc") + "文档</button>" +
        "</div>" +
      "</div>";

    if (payload.enabled === false) {
      html += '<div class="payload-error-callout warning">' + icon("eyeOff") + '<span>此载荷已停用，不会写入导出的描述文件。' +
        '<button type="button" class="link-btn" data-action="toggle-payload-enabled" data-uid="' + escapeAttr(payload.uid) + '">重新启用</button></span></div>';
    }

    if (state.showValidation && (errors || warning)) {
      html += '<div class="payload-error-callout ' + (errors ? "error" : "warning") + '">' +
        icon(errors ? "circleAlert" : "alert") +
        "<span>" + (errors ? errors + " 个错误" : "") + (errors && warning ? " · " : "") + (warning ? warning + " 个警告" : "") + "。" +
        '<button type="button" class="link-btn" data-action="open-preview">查看检查结果</button></span>' +
      "</div>";
    }

    if (schema && schema.partial) {
      html += '<div class="payload-error-callout warning">' + icon("alert") + "<span>包含需人工核对的字段。</span></div>";
    }

    if (!schema) {
      html += renderCustomPayload(payload);
    } else {
      var primary = primaryFieldKeys(schema);
      var primarySet = {};
      primary.forEach(function (key) { primarySet[key] = true; });
      var primaryFields = primary.map(function (key) {
        return schema.fields.find(function (field) { return field.key === key; });
      }).filter(Boolean);
      var otherFields = schema.fields.filter(function (field) { return !primarySet[field.key]; });
      if (state.filledOnly[payload.uid]) {
        var filledFields = schema.fields.filter(function (field) {
          return !Profile.fieldExcluded(field, payload.values) && fieldHasValue(field, payload.values);
        });
        var missingRequired = schema.fields.filter(function (field) {
          return !Profile.fieldExcluded(field, payload.values) && Profile.fieldRequired(field, payload.values) && !fieldHasValue(field, payload.values);
        }).length;
        html += '<div class="form-section"><div class="form-section-head"><div class="form-section-title">已填写字段</div><div class="field-default">' + filledFields.length + " 项</div></div>" +
          (missingRequired ? '<div class="payload-error-callout warning">' + icon("alert") + "<span>还有 " + missingRequired + " 个必填项未填写。</span></div>" : "") +
          (filledFields.length
            ? '<div class="form-grid">' + renderFields(filledFields, { uid: payload.uid, path: [], issues: issues }) + "</div>"
            : '<div class="field-filter-empty">还没有填写字段。</div>') +
        "</div>";
      } else if (filter) {
        var matched = schema.fields.filter(function (field) { return fieldMatches(field, filter); });
        html += '<div class="form-section"><div class="form-section-head"><div class="form-section-title">搜索结果 · ' + matched.length + " 项</div></div>" +
          (matched.length ? '<div class="form-grid">' + renderFields(matched, { uid: payload.uid, path: [], query: filter, issues: issues }) + "</div>" :
            '<div class="field-filter-empty">没有匹配“' + escapeHtml(filter) + "”的配置项。</div>") +
        "</div>";
      } else {
        html += '<div class="form-section"><div class="form-section-head"><div class="form-section-title">常用设置</div><div class="field-default">' + primaryFields.length + " 项</div></div>" +
          '<div class="form-grid">' + renderFields(primaryFields, { uid: payload.uid, path: [], issues: issues }) + "</div>" +
        "</div>";
        if (showAll && otherFields.length) {
          if (payload.schemaId === "restrictions") {
            var grouped = {};
            var order = [];
            otherFields.forEach(function (field) {
              var group = field.group || "其他设置";
              if (!grouped[group]) { grouped[group] = []; order.push(group); }
              grouped[group].push(field);
            });
            order.forEach(function (group) {
              html += '<div class="form-section"><div class="form-section-head"><div class="form-section-title">' + escapeHtml(group) + '</div><div class="field-default">' + grouped[group].length + " 项</div></div>" +
                '<div class="form-grid">' + renderFields(grouped[group], { uid: payload.uid, path: [], issues: issues }) + "</div>" +
              "</div>";
            });
          } else {
            html += '<div class="form-section"><div class="form-section-head"><div class="form-section-title">更多配置项</div><div class="field-default">' + otherFields.length + " 项</div></div>" +
              '<div class="form-grid">' + renderFields(otherFields, { uid: payload.uid, path: [], issues: issues }) + "</div>" +
            "</div>";
          }
        } else if (otherFields.length) {
          html += '<button type="button" class="show-all-btn" data-action="toggle-all-fields" data-uid="' + escapeAttr(payload.uid) + '">' +
            icon("chevronDown") + "显示全部 " + otherFields.length + " 项" + "</button>";
        }
      }
      html += renderAdvancedMeta(payload, schema);
    }
    html += "</div>";
    return html;
  }

  function renderCustomPayload(payload) {
    var rawText = typeof payload.rawText === "string" ? payload.rawText : JSON.stringify(payload.raw || {}, null, 2);
    return '<div class="form-section"><div class="form-section-head"><div class="form-section-title">自定义载荷</div></div>' +
      '<div class="payload-error-callout warning">' + icon("alert") + "<span>自定义载荷不做字段校验。</span></div>" +
      '<div class="form-grid">' +
        '<div class="field">' +
          '<div class="field-label-row"><span class="field-label">载荷显示名称</span></div>' +
          '<div class="field-control"><input type="text" data-payload-meta="name" data-i18n-value data-uid="' + escapeAttr(payload.uid) + '" value="' + escapeAttr(payload.name) + '"></div>' +
        "</div>" +
        '<div class="field">' +
          '<div class="field-label-row"><span class="field-label">PayloadType</span><span class="field-required">必填</span></div>' +
          '<div class="field-control"><input type="text" data-payload-meta="type" data-uid="' + escapeAttr(payload.uid) + '" value="' + escapeAttr(payload.type) + '" spellcheck="false" placeholder="com.example.custom"></div>' +
        "</div>" +
        '<div class="field span-2">' +
          '<div class="field-label-row"><span class="field-label">载荷内容（JSON）</span><span class="field-default">字典</span></div>' +
          '<div class="field-control"><textarea class="code-editor" data-custom-raw data-uid="' + escapeAttr(payload.uid) + '" spellcheck="false" placeholder="{&#10;  &quot;Key&quot;: &quot;Value&quot;&#10;}">' + escapeHtml(rawText) + "</textarea></div>" +
          '<div class="field-hint">编辑载荷专属内容，公共键自动生成。</div>' +
        "</div>" +
      "</div>" +
    "</div>" + renderAdvancedMeta(payload, null);
  }

  function renderAdvancedMeta(payload, schema) {
    var identifier = Profile.payloadIdentifier(state.profile, payload);
    return '<details class="advanced-details">' +
      '<summary>' + icon("chevronRight") + "元数据与排序</summary>" +
      '<div class="payload-meta-grid">' +
        '<div class="field">' +
          '<div class="field-label-row"><span class="field-label">载荷显示名称</span></div>' +
          '<div class="field-control"><input type="text" data-payload-meta="name" data-i18n-value data-uid="' + escapeAttr(payload.uid) + '" value="' + escapeAttr(payload.name) + '"></div>' +
        "</div>" +
        '<div class="field">' +
          '<div class="field-label-row"><span class="field-label">组织（可选）</span></div>' +
          '<div class="field-control"><input type="text" data-payload-meta="organization" data-uid="' + escapeAttr(payload.uid) + '" value="' + escapeAttr(payload.organization || "") + '" placeholder="继承描述文件组织"></div>' +
        "</div>" +
        '<div class="field span-2">' +
          '<div class="field-label-row"><span class="field-label">载荷描述</span></div>' +
          '<div class="field-control"><textarea rows="2" data-payload-meta="description" data-i18n-value data-uid="' + escapeAttr(payload.uid) + '" placeholder="显示在系统详情页的说明">' + escapeHtml(payload.description || "") + "</textarea></div>" +
        "</div>" +
        '<div class="field span-2">' +
          '<div class="field-label-row"><span class="field-label">PayloadIdentifier</span><span class="field-default">自动生成，可编辑</span></div>' +
          '<div class="field-control"><input type="text" data-payload-meta="identifier" data-uid="' + escapeAttr(payload.uid) + '" value="' + escapeAttr(identifier) + '" spellcheck="false"></div>' +
        "</div>" +
        '<div class="field span-2">' +
          '<div class="field-label-row"><span class="field-label">PayloadUUID</span><span class="field-default">用于证书引用</span></div>' +
          '<div class="uuid-row">' +
            '<input type="text" value="' + escapeAttr(payload.uuid) + '" readonly class="uuid-input" aria-label="载荷 UUID">' +
            '<button type="button" class="tool-btn" data-action="copy-text" data-copy="' + escapeAttr(payload.uuid) + '">' + icon("copy") + "复制</button>" +
            '<button type="button" class="tool-btn" data-action="regen-uuid" data-uid="' + escapeAttr(payload.uid) + '">' + icon("refresh") + "重新生成</button>" +
          "</div>" +
          '<div class="field-hint">其他载荷通过此 UUID 引用证书；重新生成会更新本文件中的引用。</div>' +
        "</div>" +
      "</div>" +
      '<div class="advanced-actions">' +
        '<button type="button" class="tool-btn" data-action="move-payload-up" data-uid="' + escapeAttr(payload.uid) + '">' + icon("arrowUp") + "上移</button>" +
        '<button type="button" class="tool-btn" data-action="move-payload-down" data-uid="' + escapeAttr(payload.uid) + '">' + icon("arrowDown") + "下移</button>" +
        '<button type="button" class="tool-btn" data-action="copy-payload-json" data-uid="' + escapeAttr(payload.uid) + '">' + icon("copy") + "复制载荷 JSON</button>" +
        '<button type="button" class="tool-btn" data-action="clear-payload-values" data-uid="' + escapeAttr(payload.uid) + '">' + icon("trash") + "清空字段</button>" +
        '<span class="advanced-spacer"></span>' +
        '<span class="field-hint">' + (schema ? escapeHtml(schema.payloadType) : localizeData("自定义载荷", "Custom payload")) + "</span>" +
      "</div>" +
    "</details>";
  }

  /* ----------------------------------------------------------------------- */
  /* Rendering — fields                                                      */
  /* ----------------------------------------------------------------------- */

  var FIELD_HINTS = {
    SSID_STR: "无线网络名称，区分大小写。",
    EncryptionType: "网络加密方式；非 None 时需要密码、EAP 配置或证书。",
    Password: "Wi-Fi 密码。也可以改用 EAP 或身份证书。",
    AutoJoin: "设备是否自动加入这个网络。",
    HIDDEN_NETWORK: "网络不广播 SSID 时开启。",
    ProxyType: "Wi-Fi 代理类型；选择 Manual 时还需填写代理服务器。",
    CaptiveBypass: "跳过强制门户检测，适合已知的访客网络。",
    EAPClientConfiguration: "企业 802.1X 网络配置，通常与证书或用户名密码配合。",
    Label: "显示在主屏幕或程序坞上的名称。",
    URL: "Web Clip 打开的网址。",
    FullScreen: "以无浏览器界面的全屏 Web App 打开。",
    IsRemovable: "允许用户自行删除 Web Clip。",
    EmailAccountType: "IMAP 或 POP 邮件协议。",
    EmailAddress: "完整邮箱地址；留空时设备会提示用户输入。",
    IncomingMailServerHostName: "收件服务器主机名。",
    IncomingMailServerPortNumber: "收件服务器端口，留空使用协议默认值。",
    IncomingMailServerAuthentication: "收件服务器认证方式。",
    IncomingMailServerUsername: "收件账户用户名。",
    IncomingPassword: "收件账户密码。",
    IncomingMailServerUseSSL: "使用 SSL/TLS 连接收件服务器。",
    OutgoingMailServerHostName: "发件服务器主机名。",
    OutgoingMailServerPortNumber: "发件服务器端口，留空使用协议默认值。",
    OutgoingMailServerAuthentication: "发件服务器认证方式。",
    OutgoingMailServerUsername: "发件账户用户名。",
    OutgoingPassword: "发件账户密码。",
    OutgoingPasswordSameAsIncomingPassword: "发件密码与收件密码相同。",
    forcePIN: "强制设备设置密码。",
    allowSimple: "允许 1234 一类的简单密码。",
    minLength: "密码最短长度。",
    minComplexChars: "密码中至少包含的特殊字符数量。",
    requireAlphanumeric: "密码必须同时包含字母和数字。",
    maxInactivity: "空闲多少分钟后锁定设备。",
    maxPINAgeInDays: "密码多少天后过期。",
    maxFailedAttempts: "连续失败多少次后清除设备。",
    pinHistory: "禁止重复使用的最近密码数量。",
    allowAppInstallation: "允许用户安装 App。",
    allowAppRemoval: "允许用户删除 App。",
    allowCamera: "允许使用相机。",
    allowSafari: "允许使用 Safari。",
    allowAirDrop: "允许使用 AirDrop。",
    allowScreenShot: "允许截屏。",
    forceEncryptedBackup: "要求 iTunes/Finder 备份必须加密。",
    DNSSettings: "加密 DNS 解析器配置，可填写 DoH 或 DoT 参数。",
    ProxyServer: "代理服务器主机名或 IP 地址。",
    ProxyServerPort: "代理服务器端口。",
    UserDefinedName: "显示在系统 VPN 设置中的连接名称。",
    VPNType: "选择 IKEv2、IPSec、VPN 插件等类型。",
    IKEv2: "IKEv2 远程访问参数，包括服务器地址、身份与认证方式。",
    IdentityCertificateUUID: "引用本描述文件中的证书载荷 UUID。",
    ServerURL: "MDM 服务器基础 URL，必须以 https:// 开头。",
    Topic: "APNs Topic，通常由 MDM 服务商提供。",
    PayloadContent: "证书或载荷的二进制内容。上传证书文件后会自动编码为 Base64。",
    RemovalPassword: "移除描述文件时需要输入的口令。",
    URLStringProbe: "按需连接时探测的 URL。",
    RemoteAddress: "VPN 服务器地址或主机名。",
    RemoteIdentifier: "服务端 IKE 标识。",
    LocalIdentifier: "客户端 IKE 标识。",
    AuthenticationMethod: "VPN 认证方式：证书、共享密钥或用户名密码。",
    FilterType: "Web 内容过滤类型：内置过滤或第三方插件。",
    AutoFilterEnabled: "启用 Apple 自动成人内容过滤。",
    PermittedURLs: "允许访问的网址列表。",
    BlacklistedURLs: "禁止访问的网址列表。"
  };

  function fieldHint(field) {
    return FIELD_HINTS[field.key] || "";
  }

  function renderFields(fields, ctx) {
    var payload = payloadByUid(ctx.uid);
    var baseValues = ctx.values || (payload ? payload.values : {});
    return (fields || []).map(function (field) {
      if (ctx.query && !fieldMatches(field, ctx.query)) return "";
      if (Profile.fieldExcluded(field, baseValues)) return "";
      return renderField(field, ctx);
    }).join("");
  }

  function renderField(field, ctx) {
    var uid = ctx.uid;
    var path = (ctx.path || []).concat([field.key]);
    var payload = payloadByUid(uid);
    var baseValues = ctx.values || payload.values;
    var value = getByPath(payload.values, path);
    var issue = findIssue(ctx.issues, uid, path);
    var showError = state.showValidation && issue && issue.level === "error";
    var wide = isWide(field);
    var label = humanLabel(field);
    var labelKey = field.key;
    var docButton = '<button type="button" class="field-doc-btn" data-action="field-docs" data-uid="' + escapeAttr(uid) + '" data-path="' + pathAttr(path) + '" title="查看官方字段说明" aria-label="查看 ' + escapeAttr(labelKey) + ' 的官方字段说明">' + icon("info") + "</button>";
    var isRequired = Profile.fieldRequired(field, baseValues);
    var required = isRequired ? '<span class="field-required">必填</span>' : "";
    var defaultChip = hasOwn(field, "default") ? '<span class="field-default">默认 ' + escapeHtml(formatDefault(field)) + "</span>" : "";
    var shellClass = "field" + (wide ? " span-2" : "") + (showError ? " is-invalid" : "");
    var hint = "";
    if (showError) {
      hint = '<div class="field-error">' + escapeHtml(issue.message) + "</div>";
    } else if (!isWide(field) && fieldHint(field)) {
      hint = '<div class="field-hint">' + escapeHtml(fieldHint(field)) + "</div>";
    }

    if (field.type === "object" && field.fields && field.fields.length) {
      var fieldQuery = ctx.query && !fieldMatches(field, ctx.query) ? ctx.query : "";
      if (ctx.query && fieldMatches(field, ctx.query) && !field.fields.some(function (child) { return fieldMatches(child, ctx.query); })) fieldQuery = "";
      var children = field.fields.filter(function (child) { return !fieldQuery || fieldMatches(child, fieldQuery); });
      var open = isRequired || ctx.openNested || (ctx.query && children.length && children.length !== field.fields.length) || (ctx.path || []).length === 0;
      var nestedCount = (value && typeof value === "object" && !Array.isArray(value)) ? Object.keys(value).length : 0;
      return '<div class="' + shellClass + '" data-field-shell="' + pathAttr(path) + '">' +
        '<div class="field-label-row"><span class="field-label">' + escapeHtml(label) + "</span>" +
          (label !== labelKey ? '<span class="field-key">' + escapeHtml(labelKey) + "</span>" : "") +
          required + docButton + defaultChip +
        "</div>" +
        '<details class="nested-block" ' + (open ? "open" : "") + ">" +
          "<summary>" + icon("chevronRight") + '<span class="nested-title">' + escapeHtml(label) + "</span>" +
            '<span class="nested-count">' + (nestedCount || "未设置") + " / " + field.fields.length + " 项</span>" +
          "</summary>" +
          '<div class="nested-body"><div class="form-grid">' +
            renderFields(children, { uid: uid, path: path, query: fieldQuery, issues: ctx.issues, openNested: ctx.openNested, values: value }) +
          "</div></div>" +
        "</details>" +
        hint +
      "</div>";
    }

    if (field.type === "array" && field.items && field.items.type === "object" && field.items.fields) {
      var arr = Array.isArray(value) ? value : [];
      var itemsHtml = arr.map(function (item, index) {
        return renderArrayItem(field, item, index, {
          uid: uid,
          path: path,
          issues: ctx.issues,
          values: item,
        });
      }).join("");
      return '<div class="' + shellClass + '" data-field-shell="' + pathAttr(path) + '">' +
        '<div class="field-label-row"><span class="field-label">' + escapeHtml(label) + "</span>" +
          (label !== labelKey ? '<span class="field-key">' + escapeHtml(labelKey) + "</span>" : "") +
          required + docButton + defaultChip +
        "</div>" +
        '<div class="array-editor">' +
          (itemsHtml ? '<div class="array-list">' + itemsHtml + "</div>" : '<div class="array-empty">还没有项目。' + (field.required ? "此项为必填。" : "") + "</div>") +
          '<button type="button" class="array-add-btn" data-action="array-add" data-uid="' + escapeAttr(uid) + '" data-path="' + pathAttr(path) + '">' + icon("plus") + "添加项目</button>" +
        "</div>" +
        hint +
      "</div>";
    }

    var control = renderControl(field, value, path, uid, ctx);
    return '<div class="' + shellClass + '" data-field-shell="' + pathAttr(path) + '">' +
      '<div class="field-label-row"><span class="field-label">' + escapeHtml(label) + "</span>" +
        (label !== labelKey ? '<span class="field-key">' + escapeHtml(labelKey) + "</span>" : "") +
        required + docButton + defaultChip +
      "</div>" +
      control +
      hint +
    "</div>";
  }

  function renderArrayItem(field, item, index, ctx) {
    var title = "项目 " + (index + 1);
    if (item && field.items && field.items.fields) {
      var idField = field.items.fields.find(function (f) { return f.key === "BundleIdentifier" || f.key === "Identifier" || f.key === "IPAddress" || f.key === "DeviceID"; });
      if (idField && item[idField.key]) title += " · " + String(item[idField.key]).slice(0, 36);
    }
    return '<div class="array-item">' +
      '<div class="array-item-head"><span class="array-item-title">' + escapeHtml(title) + "</span>" +
        '<span class="array-item-actions">' +
          '<button type="button" class="icon-btn" data-action="array-up" data-uid="' + escapeAttr(ctx.uid) + '" data-path="' + pathAttr(ctx.path) + '" data-index="' + index + '" title="上移" aria-label="上移">' + icon("arrowUp") + "</button>" +
          '<button type="button" class="icon-btn" data-action="array-down" data-uid="' + escapeAttr(ctx.uid) + '" data-path="' + pathAttr(ctx.path) + '" data-index="' + index + '" title="下移" aria-label="下移">' + icon("arrowDown") + "</button>" +
          '<button type="button" class="icon-btn" data-action="array-remove" data-uid="' + escapeAttr(ctx.uid) + '" data-path="' + pathAttr(ctx.path) + '" data-index="' + index + '" title="删除" aria-label="删除">' + icon("trash") + "</button>" +
        "</span>" +
      "</div>" +
      '<div class="array-item-body"><div class="form-grid">' +
        renderFields(field.items.fields, { uid: ctx.uid, path: ctx.path.concat([index]), issues: ctx.issues, query: ctx.query, values: item }) +
      "</div></div>" +
    "</div>";
  }

  function renderControl(field, value, path, uid, ctx) {
    var attrs = ' data-field-path="' + pathAttr(path) + '" data-uid="' + escapeAttr(uid) + '" aria-label="' + escapeAttr(humanLabel(field)) + '" data-field-type="';
    if (field.type === "boolean") {
      var checked = value === undefined ? field.default === true : value === true;
      return '<div class="switch-row"><span class="switch-copy">' + (checked ? "已启用" : "未启用") + "</span>" +
        '<label class="switch"><input type="checkbox"' + attrs + 'boolean" ' + (checked ? "checked" : "") + '><span class="switch-track"></span></label></div>';
    }
    if (field.type === "integer" || field.type === "number") {
      var numValue = value === undefined || value === null ? "" : value;
      return '<div class="field-control"><input type="number"' + attrs + 'number" value="' + escapeAttr(numValue) + '"' +
        (field.type === "integer" ? ' step="1"' : ' step="any"') +
        (field.min !== undefined ? ' min="' + escapeAttr(field.min) + '"' : "") +
        (field.max !== undefined ? ' max="' + escapeAttr(field.max) + '"' : "") +
        ' placeholder="' + (hasOwn(field, "default") ? escapeAttr(formatDefault(field)) : "输入数字") + '"></div>';
    }
    if (field.type === "date") {
      var dateValue = value ? String(value).slice(0, 10) : "";
      return '<div class="field-control"><input type="date"' + attrs + 'date" value="' + escapeAttr(dateValue) + '"></div>';
    }
    if (field.type === "data") return renderDataControl(field, value, path, uid);
    if (field.type === "raw") return renderRawControl(field, value, path, uid, field.rawType === "dictionary" ? "object" : "any");
    if (field.type === "object") return renderRawControl(field, value, path, uid, "object");
    if (field.type === "array") {
      if (field.items && (field.items.type === "object" || field.items.type === "array" || field.items.type === "raw")) {
        return renderRawControl(field, value, path, uid, "array");
      }
      return renderArrayLines(field, value, path, uid);
    }
    if (field.allowed && field.allowed.length && field.type === "string") {
      return renderSelect(field, value, path, uid);
    }
    if (field.type === "string") {
      var multiline = isMultiline(field);
      var sensitive = isSensitive(field);
      var inputType = sensitive ? "password" : "text";
      var common = attrs + (multiline ? "text" : "text") + '" value="' + escapeAttr(value === undefined ? "" : value) + '"' +
        ' spellcheck="false" autocomplete="off" placeholder="' +
        escapeAttr(hasOwn(field, "default") ? "默认：" + formatDefault(field) : (field.type === "string" ? "输入值" : "")) + '"';
      if (multiline) {
        return '<div class="field-control"><textarea' + attrs + 'text" rows="3" spellcheck="false" placeholder="' +
          escapeAttr(hasOwn(field, "default") ? "默认：" + formatDefault(field) : "输入内容") + '">' + escapeHtml(value === undefined ? "" : value) + "</textarea></div>";
      }
      if (sensitive) {
        return '<div class="field-control has-toggle"><input type="password"' + common + '>' +
          '<button type="button" class="password-toggle" data-action="toggle-password" aria-label="显示密码">' + icon("eye") + "</button></div>";
      }
      return '<div class="field-control"><input type="text"' + common + "></div>";
    }
    return '<div class="field-control"><input type="text"' + attrs + 'text" value="' + escapeAttr(value === undefined ? "" : String(value)) + '"></div>';
  }

  function renderSelect(field, value, path, uid) {
    var current = value === undefined || value === null ? "" : String(value);
    var options = field.allowed.map(function (v, index) {
      var optionLabel = field.allowedTitles && field.allowedTitles[index] ? field.allowedTitles[index] : String(v);
      return '<option value="' + escapeAttr(v) + '"' + (String(v) === current ? " selected" : "") + ">" + escapeHtml(optionLabel) + "</option>";
    }).join("");
    if (current && !field.allowed.some(function (v) { return String(v) === current; })) {
      options = '<option value="' + escapeAttr(current) + '" selected>' + escapeHtml(current) + "（自定义）</option>" + options;
    }
    var placeholder = hasOwn(field, "default") ? "未设置（默认：" + formatDefault(field) + "）" : "未设置";
    return '<div class="field-control"><select data-field-path="' + pathAttr(path) + '" data-uid="' + escapeAttr(uid) + '" aria-label="' + escapeAttr(humanLabel(field)) + '" data-field-type="select">' +
      '<option value="">' + escapeHtml(placeholder) + "</option>" + options + "</select></div>";
  }

  function renderArrayLines(field, value, path, uid) {
    var text = "";
    if (Array.isArray(value)) text = value.join("\n");
    else if (typeof value === "string") text = value;
    var itemType = field.items && field.items.type ? field.items.type : "string";
    var placeholder = itemType === "string" ? "每行一个值\n例如：\ncom.example.app\ncom.example.other" : "每行一个数字";
    return '<div class="field-control"><textarea data-field-path="' + pathAttr(path) + '" data-uid="' + escapeAttr(uid) + '" aria-label="' + escapeAttr(humanLabel(field)) + '" data-field-type="array-lines" data-item-type="' + escapeAttr(itemType) + '" rows="3" spellcheck="false" placeholder="' + escapeAttr(placeholder) + '">' + escapeHtml(text) + "</textarea></div>" +
      '<div class="field-hint">每行一个值。</div>';
  }

  function renderRawControl(field, value, path, uid, expect) {
    var text = "";
    if (typeof value === "string") text = value;
    else if (value !== undefined) text = JSON.stringify(value, null, 2);
    return '<div class="field-control"><textarea class="code-editor" data-field-path="' + pathAttr(path) + '" data-uid="' + escapeAttr(uid) + '" aria-label="' + escapeAttr(humanLabel(field)) + '" data-field-type="raw-json" data-expect="' + escapeAttr(expect) + '" spellcheck="false" placeholder="{ }">' + escapeHtml(text) + "</textarea></div>" +
      '<div class="field-hint">JSON 格式。Apple 的字典/数组结构可直接粘贴，保存时会按类型写入 plist。</div>';
  }

  function renderDataControl(field, value, path, uid) {
    var base64 = typeof value === "string" ? value : "";
    var size = base64Size(base64);
    var payload = payloadByUid(uid);
    var isCertificate = payload && /com\.apple\.security\.(root|pkcs1|pkcs12)/.test(payload.type) && field.key === "PayloadContent";
    var status = base64
      ? '<span class="ok">已加载 ' + formatBytes(size) + " · " + base64.length + " 字符 Base64</span>"
      : '<span>尚未选择文件</span>';
    return '<div class="data-editor">' +
      '<div class="data-drop">' +
        '<label class="data-file-btn">' + icon("upload") + "选择文件" +
          '<input type="file" hidden data-data-file data-uid="' + escapeAttr(uid) + '" data-path="' + pathAttr(path) + '" aria-label="选择 ' + escapeAttr(humanLabel(field)) + ' 文件" data-convert-pem="' + (isCertificate ? "true" : "false") + '" accept=".cer,.der,.crt,.pem,.p12,.pfx,.png,.ttf,.otf,.woff,.woff2,application/octet-stream">' +
        "</label>" +
        '<span class="data-file-meta" data-data-status>' + status + "</span>" +
      "</div>" +
      '<details class="data-base64"><summary>查看 / 粘贴 Base64</summary>' +
        '<textarea data-field-path="' + pathAttr(path) + '" data-uid="' + escapeAttr(uid) + '" data-field-type="data" spellcheck="false" placeholder="Base64 编码的数据">' + escapeHtml(base64) + "</textarea>" +
      "</details>" +
      (isCertificate ? '<div class="field-hint">支持 DER / PEM 证书；上传 PEM 时会自动转换为 DER。' : "") +
    "</div>";
  }

  /* ----------------------------------------------------------------------- */
  /* Rendering — docs                                                        */
  /* ----------------------------------------------------------------------- */

  function renderDocs() {
    var drawer = $("#docs-drawer");
    var content = $("#docs-content");
    if (!drawer || !content) return;
    if (!state.docs.open) {
      drawer.setAttribute("aria-hidden", "true");
      document.body.classList.remove("docs-open");
      return;
    }
    var payload = payloadByUid(state.docs.uid);
    if (!payload) {
      state.docs.open = false;
      drawer.setAttribute("aria-hidden", "true");
      document.body.classList.remove("docs-open");
      return;
    }
    var schema = schemaFor(payload);
    var field = null;
    if (state.docs.path) {
      field = findFieldByPath(schema ? schema.fields : [], state.docs.path);
    }
    var html;
    if (field) html = renderFieldDocs(payload, schema, field, state.docs.path);
    else html = renderPayloadDocs(payload, schema);
    content.innerHTML = html;
    drawer.setAttribute("aria-hidden", "false");
    document.body.classList.add("docs-open");
  }

  function conditionText(groups) {
    if (!groups || !groups.length) return "";
    return groups.map(function (group) {
      return (group.targets || []).map(function (target) {
        return target.target + " " + target.op + (target.values ? " " + JSON.stringify(target.values) : "");
      }).join(" 且 ");
    }).join(" 或 ");
  }

  function renderFieldDocs(payload, schema, field, path) {
    var docs = [];
    docs.push({ label: "类型", value: fieldTypeLabel(field) });
    if (field.required || Profile.fieldRequired(field, payload.values || {})) docs.push({ label: "必填", value: "是" });
    if (hasOwn(field, "default")) docs.push({ label: "默认值", value: formatDefault(field) });
    if (field.allowed) docs.push({ label: "允许值", value: field.allowed.join(", ") });
    if (field.min !== undefined) docs.push({ label: "最小值", value: String(field.min) });
    if (field.max !== undefined) docs.push({ label: "最大值", value: String(field.max) });
    if (field.introduced) docs.push({ label: "引入版本", value: field.introduced });
    if (field.conditions && field.conditions.length) docs.push({ label: "条件必填", value: conditionText(field.conditions) });
    if (field.excludeConditions && field.excludeConditions.length) docs.push({ label: "显示条件", value: conditionText(field.excludeConditions) });
    if (field.requiresProcessor) docs.push({ label: "处理提示", value: "需手动验证导出值" });
    if (field.sensitive) docs.push({ label: "敏感字段", value: "建议加密描述文件或使用 MDM 下发" });
    if (field.supervised) docs.push({ label: "需要监督", value: "仅监督设备可用" });
    if (field.userApproved) docs.push({ label: "需要用户批准", value: "需要用户批准的 MDM / DEP 注册" });
    var source = field.refDoc || (schema && schema.source) || "";
    return '<div class="docs-head">' +
      '<div class="docs-head-copy"><div class="docs-kicker">' + icon("doc") + "字段说明</div>" +
        '<div class="docs-title">' + escapeHtml(humanLabel(field)) + "</div>" +
        '<div class="docs-key">' + escapeHtml(field.key) + "</div>" +
      "</div>" +
      '<button type="button" class="icon-btn" data-action="copy-text" data-copy="' + escapeAttr(field.key) + '" title="复制字段名" aria-label="复制字段名">' + icon("copy") + "</button>" +
      '<button type="button" class="icon-btn" data-action="close-docs" aria-label="关闭文档">' + icon("close") + "</button>" +
    "</div>" +
    '<div class="docs-scroll">' +
      '<div class="docs-section">' +
        '<div class="docs-meta-list">' + docs.map(function (row) {
          return '<div class="docs-meta-row"><span class="docs-meta-label">' + escapeHtml(row.label) + '</span><span class="docs-meta-value">' + escapeHtml(row.value) + "</span></div>";
        }).join("") + "</div>" +
      "</div>" +
      '<div class="docs-section"><h3>功能说明</h3><div class="docs-text">' + formatDoc(field.doc) + "</div></div>" +
      (field.refDoc ? '<div class="docs-section"><h3>嵌套字典文档</h3><a class="docs-link" href="' + escapeAttr(field.refDoc) + '" target="_blank" rel="noopener">' + icon("link") + "在 Apple Developer 查看 " + escapeHtml(field.key) + "</a></div>" : "") +
      '<div class="docs-section"><h3>所属载荷</h3><button type="button" class="docs-link" data-action="docs-payload">' + icon("layers") + escapeHtml(localizeData(payload.name, schemaName(schema))) + "</button></div>" +
      (source ? '<div class="docs-section"><h3>来源</h3><a class="docs-link" href="' + escapeAttr(source) + '" target="_blank" rel="noopener">' + icon("link") + escapeHtml(sourceText(schema)) + " · " + escapeHtml(field.key) + "</a></div>" : "") +
      '<div class="docs-footer">' + icon("info") + escapeHtml(sourceText(schema)) + " · 具体行为以当前系统版本和设备策略为准。</div>" +
    "</div>";
  }

  function sourceText(schema) {
    if (!schema) return "Apple";
    if (schema.kind === "preference") return "应用偏好";
    return "Apple 官方";
  }

  function renderSourceLinks(schema) {
    var links = (schema && schema.sources && schema.sources.length) ? schema.sources : (schema && schema.source ? [schema.source] : []);
    if (!links.length) return "";
    return links.slice(0, 2).map(function (url, index) {
      var label = "Apple Developer · 官方文档";
      return '<a class="docs-link" href="' + escapeAttr(url) + '" target="_blank" rel="noopener">' + icon("link") + label + "</a>";
    }).join('<div style="height:6px"></div>');
  }

  function renderPayloadDocs(payload, schema) {
    var isPref = !!schema && schema.kind === "preference";
    var availability = schema ? schema.availability || {} : {};
    var rows = Object.keys(availability).filter(function (key) {
      return !/^$/.test(key) && availability[key];
    });
    return '<div class="docs-head">' +
      '<div class="docs-head-copy"><div class="docs-kicker">' + icon("layers") + (isPref ? "应用偏好" : "载荷说明") + "</div>" +
        '<div class="docs-title">' + escapeHtml(localizeData(payload.name || (schema ? schema.name : "自定义载荷"), schema ? schemaName(schema) : "Custom payload")) + "</div>" +
        '<div class="docs-key">' + escapeHtml(payload.type || "未设置 PayloadType") + "</div>" +
      "</div>" +
      '<button type="button" class="icon-btn" data-action="close-docs" aria-label="关闭文档">' + icon("close") + "</button>" +
    "</div>" +
    '<div class="docs-scroll">' +
      (schema && schema.partial ? '<div class="docs-section"><div class="docs-callout warn">此 schema 含需要人工核对的字段；部分值可能需要手动验证。</div></div>' : "") +
      (isPref ? '<div class="docs-section"><div class="docs-callout">应用偏好域：<code>' + escapeHtml(payload.domain || schema.domain) + '</code><br>导出为 <code>com.apple.ManagedClient.preferences</code> 的 Forced → mcx_preference_settings 结构。</div></div>' : "") +
      (schema ? '<div class="docs-section"><h3>' + (isPref ? "说明" : "官方摘要") + '</h3><div class="docs-text">' + formatDoc(schema.summary) + "</div></div>" : '<div class="docs-section"><div class="docs-callout warn">这是自定义载荷，没有官方字段 schema。请直接在 JSON 编辑器中维护结构。</div></div>') +
      (schema && schema.discussion ? '<div class="docs-section"><h3>Apple 说明</h3><div class="docs-text">' + formatDoc(schema.discussion) + "</div></div>" : "") +
      (schema ? '<div class="docs-section"><h3>可用平台</h3><div class="platform-badges">' + platformBadges(schema.platforms) + "</div></div>" : "") +
      (rows.length ? '<div class="docs-section"><h3>配置可用性</h3><table class="docs-availability"><tbody>' + rows.map(function (row) {
        return "<tr><td>" + escapeHtml(row) + "</td><td>" + escapeHtml(availability[row]) + "</td></tr>";
      }).join("") + "</tbody></table></div>" : "") +
      (schema ? '<div class="docs-section"><h3>字段数量</h3><div class="docs-text">' + (schema.fields || []).length + " 个顶层配置项" + (schema.presets && schema.presets.length ? " · " + schema.presets.length + " 个内置预设" : "") + "</div></div>" : "") +
      (schema ? '<div class="docs-section"><h3>来源</h3>' + renderSourceLinks(schema) + "</div>" : "") +
      '<div class="docs-footer">' + icon("info") + (schema && schema.kind === "preference"
        ? "应用偏好通过 com.apple.ManagedClient.preferences 导出；请先在测试 Mac 上验证。"
        : "字段来自 " + escapeHtml(sourceText(schema)) + "；具体行为以当前系统版本和设备策略为准。") + "</div>" +
    "</div>";
  }

  function platformBadges(platforms) {
    var unique = [];
    (platforms || []).forEach(function (p) {
      var name = p === "Mac Catalyst" ? "macOS" : p;
      if (unique.indexOf(name) === -1) unique.push(name);
    });
    return unique.length ? unique.map(function (p) { return '<span class="platform-badge">' + escapeHtml(p) + "</span>"; }).join("") : '<span class="muted">未知</span>';
  }

  function findFieldByPath(fields, path) {
    if (!path || !path.length) return null;
    var list = fields || [];
    var currentList = list;
    var field = null;
    for (var i = 0; i < path.length; i++) {
      var segment = path[i];
      if (typeof segment === "number") {
        if (!field || !field.items) return null;
        currentList = field.items.fields || [];
        field = null;
        continue;
      }
      field = (currentList || []).find(function (f) { return f.key === segment; });
      if (!field) return null;
      currentList = field.fields || [];
    }
    return field;
  }

  /* ----------------------------------------------------------------------- */
  /* Library, templates, preview, sign modals                                */
  /* ----------------------------------------------------------------------- */

  function categories() {
    var seen = ["全部"];
    LIB.forEach(function (schema) {
      if (seen.indexOf(schema.category) === -1) seen.push(schema.category);
    });
    return seen;
  }

  function schemaPlatformSet(schema) {
    var set = {};
    (schema.platforms || []).forEach(function (p) {
      var name = p === "Mac Catalyst" ? "macOS" : p;
      if (name) set[name] = true;
    });
    return set;
  }

  function schemaHasConditions(schema) {
    var found = false;
    function walk(fields) {
      return (fields || []).some(function (field) {
        if (field.conditions && field.conditions.length) return true;
        if (field.excludeConditions && field.excludeConditions.length) return true;
        if (field.fields && walk(field.fields)) return true;
        if (field.items && field.items.fields && walk(field.items.fields)) return true;
        return false;
      });
    }
    return walk(schema.fields || []);
  }

  function schemaFeatureMatch(schema, feature) {
    if (!feature || feature === "all") return true;
    if (feature === "presets") return (schema.presets || []).length > 0;
    if (feature === "conditions") return schemaHasConditions(schema);
    if (feature === "supervised") {
      var a = schema.availability || {};
      return schema.supervised === true || (a["Requires supervision"] && a["Requires supervision"] !== "N/A");
    }
    if (feature === "approved") {
      var b = schema.availability || {};
      return schema.userApproved === true || (b["Requires user-approved MDM"] && b["Requires user-approved MDM"] !== "N/A");
    }
    if (feature === "partial") return schema.partial === true;
    if (feature === "unique") return schema.unique === true;
    return true;
  }

  function filteredLibrary() {
    var q = state.library.query.trim().toLowerCase();
    var platform = state.library.platform;
    return LIB.filter(function (schema) {
      if (state.library.category !== "全部" && schema.category !== state.library.category) return false;
      if (platform !== "all" && !schemaPlatformSet(schema)[platform]) return false;
      if (!schemaFeatureMatch(schema, state.library.feature)) return false;
      if (!q) return true;
      var hay = [schema.name, schema.officialName, schema.payloadType, schema.tagline, schema.category, schema.domain || ""]
        .concat((schema.presets || []).map(function (p) { return p.name + " " + p.description; })).join(" ").toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }

  var LIBRARY_FILTERS = {
    platform: [
      { value: "all", label: "全部" },
      { value: "iOS", label: "iOS" },
      { value: "iPadOS", label: "iPadOS" },
      { value: "macOS", label: "macOS" },
      { value: "tvOS", label: "tvOS" },
      { value: "visionOS", label: "visionOS" },
      { value: "watchOS", label: "watchOS" },
    ],
    feature: [
      { value: "all", label: "全部" },
      { value: "presets", label: "有预设" },
      { value: "conditions", label: "含条件" },
      { value: "supervised", label: "需监督" },
      { value: "approved", label: "需用户批准" },
      { value: "partial", label: "需人工验证" },
      { value: "unique", label: "单实例" },
    ],
  };

  function renderFilterSelect(group, items) {
    return '<label class="filter-select"><span>' + escapeHtml(group === "platform" ? "平台" : "特性") + '</span>' +
      '<select data-library-filter="' + group + '">' +
        items.map(function (item) {
          return '<option value="' + escapeAttr(item.value) + '"' + (state.library[group] === item.value ? " selected" : "") + '>' + escapeHtml(item.label) + "</option>";
        }).join("") +
      "</select></label>";
  }

  function renderLibraryFilterPanel() {
    return '<div class="library-filters" id="library-filters">' +
      '<div class="filter-head"><span class="filter-head-title">筛选</span><span class="filter-result" id="library-result-count"></span>' +
        '<button type="button" class="filter-clear" id="library-filter-clear" data-action="library-clear-filters">清除筛选</button></div>' +
      '<div class="filter-selects">' +
        renderFilterSelect("platform", LIBRARY_FILTERS.platform) +
        renderFilterSelect("feature", LIBRARY_FILTERS.feature) +
      "</div>" +
    "</div>";
  }

  function syncLibraryFilters() {
    $$("[data-library-filter]").forEach(function (select) {
      select.value = state.library[select.getAttribute("data-library-filter")] || "all";
    });
    var clear = $("#library-filter-clear");
    if (clear) {
      var active = state.library.platform !== "all" || state.library.feature !== "all" ||
        state.library.category !== "全部" || !!state.library.query;
      clear.style.visibility = active ? "visible" : "hidden";
    }
  }

  function updateLibraryFilterSummary() {
    var result = $("#library-result-count");
    if (result) result.textContent = filteredLibrary().length + " 个结果";
    syncLibraryFilters();
  }

  function updateLibraryFilter(group, value) {
    state.library[group] = value;
    state.library.limit = 60;
    updateLibraryFilterSummary();
    renderLibraryGrid();
  }

  function clearLibraryFilters() {
    state.library.query = "";
    state.library.category = "全部";
    state.library.platform = "all";
    state.library.feature = "all";
    state.library.limit = 60;
    var search = $("[data-library-search]");
    if (search) search.value = "";
    updateLibraryFilterSummary();
    renderLibraryGrid();
  }

  function openLibrary() {
    state.library.query = "";
    state.library.category = "全部";
    state.library.platform = "all";
    state.library.feature = "all";
    state.library.limit = 60;
    openModal({
      size: "large",
      flush: true,
      title: "载荷库",
      subtitle: LIB.length + " 个载荷，可按分类、平台和特性筛选。",
      body: '<div class="library-toolbar">' +
        '<div class="library-search">' + icon("search") + '<input type="search" data-library-search placeholder="搜索 Wi-Fi、证书、VPN、限制、Web Clip…" autocomplete="off" data-autofocus></div>' +
        '<div class="category-row">' + categories().map(function (category) {
          return '<button type="button" class="category-chip' + (category === state.library.category ? " active" : "") + '" data-action="library-category" data-category="' + escapeAttr(category) + '">' + escapeHtml(category) + "</button>";
        }).join("") + "</div>" +
        renderLibraryFilterPanel() +
      "</div>" +
      '<div class="library-grid" id="library-grid"></div>',
      footer: '<div class="foot-left">' + icon("code") + "自定义载荷</div>" +
        '<button type="button" class="btn ghost" data-action="open-custom">' + icon("terminal") + "添加自定义载荷</button>" +
        '<button type="button" class="btn secondary" data-action="close-modal">关闭</button>',
    });
    renderLibraryGrid();
    updateLibraryFilterSummary();
  }

  function renderLibraryGrid() {
    var grid = $("#library-grid");
    if (!grid) return;
    var list = filteredLibrary();
    var count = $("#library-result-count");
    if (count) count.textContent = list.length + " 个结果";
    if (!list.length) {
      grid.innerHTML = '<div class="library-empty">没有找到匹配的载荷。试试其他关键词，或添加自定义载荷。</div>';
      return;
    }
    var shown = list.slice(0, state.library.limit || 60);
    grid.innerHTML = shown.map(function (schema) {
      return '<div class="library-card">' +
        '<div class="library-card-top"><span class="library-icon">' + icon(schema.icon) + "</span>" +
          '<div class="library-card-title"><strong>' + escapeHtml(schemaName(schema)) + "</strong><span>" + escapeHtml(schema.kind === "preference" ? "ManagedClient.preferences · " + schema.domain : schema.payloadType) + "</span></div>" +
        "</div>" +
        '<div class="library-desc">' + escapeHtml(schemaTagline(schema)) + "</div>" +
        (schemaConstraints(schema).length
          ? '<div class="library-card-meta">' + schemaConstraints(schema).map(function (label) {
              return '<span class="meta-warn">' + escapeHtml(label) + "</span>";
            }).join("") + "</div>"
          : "") +
        '<div class="library-presets">' +
          (schema.presets || []).slice(0, 3).map(function (preset) {
            return '<button type="button" class="preset-btn" data-action="add-preset" data-schema="' + escapeAttr(schema.id) + '" data-preset="' + escapeAttr(preset.id) + '" title="' + escapeAttr(preset.description) + '">' +
              icon("plusCircle") + "<span>" + escapeHtml(preset.name) + "</span>" + icon("chevronRight") +
            "</button>";
          }).join("") +
          '<button type="button" class="library-add-btn" data-action="add-schema" data-schema="' + escapeAttr(schema.id) + '">空白载荷</button>' +
        "</div>" +
      "</div>";
    }).join("") +
      (list.length > shown.length
        ? '<button type="button" class="library-more-btn" data-action="library-more">显示更多 · 还有 ' + (list.length - shown.length) + " 个载荷</button>"
        : "");
  }

  function updateLibraryCategory(category) {
    state.library.category = category;
    state.library.limit = 60;
    $$(".category-chip").forEach(function (chip) {
      chip.classList.toggle("active", chip.getAttribute("data-category") === category);
    });
    updateLibraryFilterSummary();
    renderLibraryGrid();
  }

  function openTemplates() {
    openModal({
      size: "medium",
      title: "模板",
      subtitle: "套用后会替换当前内容。",
      body: '<div class="template-grid">' + TEMPLATES.map(function (template) {
        return '<button type="button" class="template-card" data-action="apply-template" data-template="' + escapeAttr(template.id) + '">' +
          '<div class="template-top"><span class="template-icon">' + icon(template.icon) + '</span><span class="template-name">' + escapeHtml(localizeData(template.name, template.id)) + "</span></div>" +
          '<div class="template-desc">' + escapeHtml(template.description) + "</div>" +
          '<div class="template-meta"><span class="pill blue">' + template.payloads.length + " 个载荷</span>" +
            (template.platforms || []).map(function (p) { return '<span class="platform-badge">' + escapeHtml(p) + "</span>"; }).join("") +
          "</div>" +
        "</button>";
      }).join("") + "</div>",
      footer: '<div class="foot-left">' + icon("info") + "仅含配置骨架，不含凭据。</div>" +
        '<button type="button" class="btn secondary" data-action="close-modal">关闭</button>',
    });
  }

  function profileFromTemplate(template) {
    var profile = Profile.newProfile();
    profile.meta.name = template.meta.name;
    profile.meta.identifier = template.meta.identifier;
    profile.meta.organization = template.meta.organization || "";
    profile.meta.description = template.meta.description || "";
    profile.payloads = template.payloads.map(function (spec) {
      var schema = INDEX.byId[spec.schemaId];
      if (!schema) return null;
      var preset = spec.presetId ? (schema.presets || []).find(function (p) { return p.id === spec.presetId; }) : null;
      var payload = Profile.newPayload(schema, preset || null);
      if (spec.values) payload.values = Object.assign({}, payload.values, clone(spec.values));
      if (spec.name) payload.name = spec.name;
      return payload;
    }).filter(Boolean);
    return profile;
  }

  function applyTemplate(templateId) {
    var template = TEMPLATES.find(function (t) { return t.id === templateId; });
    if (!template) return;
    var apply = function () {
      var profile = profileFromTemplate(template);
      state.profile = profile;
      state.selectedUid = profile.payloads.length ? profile.payloads[0].uid : null;
      state.docs.open = false;
      state.showValidation = false;
      state.signature = null;
      closeModal(true);
      renderMain();
      saveDraft();
      toast("已套用模板：" + localizeData(template.name, template.id), "success");
    };
    if (state.profile.payloads.length) {
      confirmDialog({
        title: "替换当前描述文件？",
        message: "套用「" + localizeData(template.name, template.id) + "」会替换当前内容。",
        confirmLabel: "套用模板",
        danger: true,
      }).then(function (ok) { if (ok) apply(); });
    } else {
      apply();
    }
  }

  function decodeConfig(value) {
    var raw = String(value || "").trim();
    if (!raw) throw new Error("配置为空");
    var b64 = raw.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    var binary = atob(b64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function base64UrlEncode(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = "";
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function currentSigningCertificate() {
    var signState = state.sign;
    if (signState && signState.mode !== "default" && signState.certificatePem) {
      return { pem: signState.certificatePem, chain: signState.certificateChain || "" };
    }
    if (signState && signState.mode !== "default" && signState.creds && signState.creds.certificates) {
      var pems = Signer.certificatesToPem(signState.creds.certificates);
      if (pems.length) return { pem: pems[0], chain: pems.slice(1).join("\n") };
    }
    if (state.sharedCertSeed && state.sharedCertSeed.certPem) {
      return { pem: state.sharedCertSeed.certPem, chain: state.sharedCertSeed.chainPem || "" };
    }
    return { pem: "", chain: "" };
  }

  function currentSigningPrivateKey() {
    var signState = state.sign;
    if (signState && signState.mode !== "default" && signState.privateKeyPem) return signState.privateKeyPem;
    return "";
  }

  function buildShareUrl(download, sign, certificate) {
    var config = { profile: state.profile };
    if (download) config.download = true;
    if (sign) {
      config.sign = true;
      config.certificate = certificate === "custom" ? "custom" : "default";
      if (certificate === "custom" && state.share) {
        var pem = String(state.share.certPem || "").trim();
        var chain = String(state.share.certChain || "").trim();
        if (pem) {
          config.certificatePem = pem;
          if (chain) config.certificateChain = chain;
          if (state.share.includeKey) {
            var key = String(state.share.privateKeyPem || "").trim();
            if (key) config.privateKeyPem = key;
          }
        }
      }
    }
    var encoded = base64UrlEncode(JSON.stringify(config));
    var base = location.protocol === "file:" ? location.pathname : location.origin + location.pathname;
    return base + "?config=" + encoded;
  }

  function updateShareUrl() {
    var shareSign = $("[data-share-sign]");
    var shareCert = $("[data-share-certificate]");
    var shareDownload = $("[data-share-download]");
    var signing = !!(shareSign && shareSign.checked);
    var url = buildShareUrl(!!(shareDownload && shareDownload.checked), signing, shareCert ? shareCert.value : "default");
    var field = $("#share-url");
    if (field) field.value = url;
    var length = $("#share-url-length");
    if (length) length.textContent = url.length + " 字符" + (url.length > 1800 ? "，部分聊天工具可能截断" : "");
  }

  function refreshShareModal() {
    var body = $("#share-body");
    if (!body) return;
    var download = $("[data-share-download]");
    var sign = $("[data-share-sign]");
    var cert = $("[data-share-certificate]");
    body.innerHTML = shareBody(!!(download && download.checked), !!(sign && sign.checked), cert ? cert.value : "default");
  }

  function shareCertificateFields() {
    var pem = state.share ? state.share.certPem || "" : "";
    var chain = state.share ? state.share.certChain || "" : "";
    var key = state.share ? state.share.privateKeyPem || "" : "";
    var includeKey = !!(state.share && state.share.includeKey);
    return '<div class="field share-certificate"><label class="field-label" for="share-cert-pem">自定义证书（PEM）</label>' +
      '<textarea id="share-cert-pem" class="sign-textarea" data-share-cert-pem rows="4" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----">' + escapeHtml(pem) + "</textarea>" +
      '<div class="field-hint">证书和证书链会写入链接。</div></div>' +
      '<div class="field share-certificate"><label class="field-label" for="share-cert-chain">证书链（可选）</label>' +
      '<textarea id="share-cert-chain" class="sign-textarea" data-share-cert-chain rows="3" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----">' + escapeHtml(chain) + "</textarea></div>" +
      '<label class="switch-row share-option"><span class="switch-copy">携带私钥</span>' +
        '<span class="switch"><input type="checkbox" data-share-key ' + (includeKey ? "checked" : "") + '><span class="switch-track"></span></span>' +
      "</label>" +
      (includeKey
        ? '<div class="field share-certificate"><label class="field-label" for="share-private-key">私钥 PEM</label>' +
          '<textarea id="share-private-key" class="sign-textarea" data-share-private-key rows="4" spellcheck="false" autocomplete="off" placeholder="-----BEGIN PRIVATE KEY-----">' + escapeHtml(key) + "</textarea>" +
          '<div class="field-hint">仅支持未加密的私钥 PEM。</div>' +
          '<div class="docs-callout warn" style="margin-top:8px">私钥将写入链接，任何获得链接的人都可以签名。只通过受控渠道分享。</div>' +
          '<div class="field-hint" data-share-key-cert-note' + (String(pem).trim() ? " hidden" : "") + '>需要先填写自定义证书，私钥才会写入链接。</div>' +
          '<div class="field-hint" data-share-key-note' + (String(key).trim() || !String(pem).trim() ? " hidden" : "") + '>未填写私钥时，链接只携带证书和证书链。</div>' +
          "</div>"
        : "");
  }

  function shareBody(download, sign, certificate) {
    var url = buildShareUrl(download, sign, certificate);
    var sensitive = Profile.sensitiveFields(state.profile, INDEX).length;
    var custom = sign && certificate === "custom";
    var hasCertificate = custom && state.share && String(state.share.certPem || "").trim();
    return '<div class="field"><label class="field-label" for="share-url">分享链接</label>' +
        '<textarea id="share-url" class="share-url" readonly rows="4" spellcheck="false">' + escapeHtml(url) + "</textarea>" +
        '<div class="field-hint" id="share-url-length">' + url.length + " 字符" + (url.length > 1800 ? "，部分聊天工具可能截断" : "") + "</div>" +
      "</div>" +
      '<label class="switch-row share-option"><span class="switch-copy">载入后签名</span>' +
        '<span class="switch"><input type="checkbox" data-share-sign ' + (sign ? "checked" : "") + '><span class="switch-track"></span></span>' +
      "</label>" +
      '<div class="field share-certificate"><label class="field-label" for="share-certificate">签名证书</label>' +
        '<select id="share-certificate" data-share-certificate' + (sign ? "" : " disabled") + '>' +
          '<option value="default"' + (certificate !== "custom" ? " selected" : "") + '>默认证书</option>' +
          '<option value="custom"' + (certificate === "custom" ? " selected" : "") + '>自定义证书</option>' +
        "</select></div>" +
      (custom ? shareCertificateFields() : "") +
      '<label class="switch-row share-option"><span class="switch-copy">载入后自动下载</span>' +
        '<span class="switch"><input type="checkbox" data-share-download ' + (download ? "checked" : "") + '><span class="switch-track"></span></span>' +
      "</label>" +
      '<div class="docs-callout warn">' + (sensitive ? "链接包含当前配置和敏感字段，不要公开分享。" : "链接包含当前配置，不要公开分享。") +
        (custom ? '<span data-share-cert-note' + (hasCertificate ? " hidden" : "") + '><br>未填写证书时，打开链接后仍需手动选择证书。</span>' : "") + "</div>";
  }


  function openShare() {
    var seed = currentSigningCertificate();
    var key = currentSigningPrivateKey();
    var existing = state.share || { certPem: "", certChain: "", privateKeyPem: "" };
    var seeded = !!seed.pem;
    state.share = {
      certPem: seed.pem || existing.certPem || "",
      certChain: seed.chain || existing.certChain || "",
      includeKey: false,
      privateKeyPem: seeded ? (key || "") : (existing.privateKeyPem || "")
    };
    openModal({
      size: "medium",
      title: "分享配置",
      subtitle: "生成带参数的链接，打开后载入当前配置。",
      body: '<div id="share-body">' + shareBody(false, false, "default") + "</div>",
      footer: '<div class="foot-left">' + icon("link") + "链接仅在打开时应用一次" + "</div>" +
        '<button type="button" class="btn ghost" data-action="close-modal">关闭</button>' +
        '<button type="button" class="btn primary" data-action="copy-share-url">' + icon("copy") + "复制链接</button>",
    });
  }

  function autoSignDefault() {
    var issues = Profile.validate(state.profile, INDEX);
    if (issues.some(function (item) { return item.level === "error"; })) {
      state.showValidation = true;
      renderMain();
      openPreview();
      toast("链接配置存在错误，无法签名", "warning");
      return;
    }
    var xml;
    try {
      xml = Profile.toXML(state.profile, INDEX);
    } catch (error) {
      toast("生成描述文件失败：" + error.message, "error");
      return;
    }
    var credentials;
    try {
      credentials = defaultSigningCredential();
    } catch (error) {
      toast("默认签名身份不可用：" + error.message, "error");
      return;
    }
    Signer.signAsync(xml, credentials).then(function (bytes) {
      downloadBytes(bytes, filenameBase() + "-signed.mobileconfig");
      state.signature = { info: credentials.info, signedAt: new Date() };
      renderTopbar();
      toast("签名完成", "success");
    }).catch(function (error) {
      toast("签名失败：" + (error.message || String(error)), "error");
    });
  }

  function applyUrlConfig() {
    var encoded = new URLSearchParams(location.search).get("config");
    if (!encoded) return false;
    try {
      var config = decodeConfig(encoded);
      if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error("配置必须是 JSON 对象");
      if (!config.profile || typeof config.profile !== "object" || Array.isArray(config.profile)) throw new Error("缺少 profile");
      if (config.download !== undefined && typeof config.download !== "boolean") throw new Error("download 必须是布尔值");
      if (config.sign !== undefined && typeof config.sign !== "boolean") throw new Error("sign 必须是布尔值");
      if (config.sign === true && config.certificate !== "default" && config.certificate !== "custom") throw new Error("certificate 必须是 default 或 custom");
      if (config.certificatePem !== undefined && typeof config.certificatePem !== "string") throw new Error("certificatePem 必须是字符串");
      if (config.certificateChain !== undefined && typeof config.certificateChain !== "string") throw new Error("certificateChain 必须是字符串");
      if (config.privateKeyPem !== undefined && typeof config.privateKeyPem !== "string") throw new Error("privateKeyPem 必须是字符串");
      var certificateSeed = null;
      if (config.certificate === "custom" && config.certificatePem) {
        try {
          Signer.parseCertificates(config.certificatePem, config.certificateChain || "");
        } catch (e) {
          throw new Error("链接中的证书无效");
        }
        if (config.privateKeyPem) {
          try {
            Signer.loadPem(config.certificatePem, config.privateKeyPem, "", config.certificateChain || "");
          } catch (e) {
            throw new Error("链接中的私钥无效");
          }
        }
        certificateSeed = {
          certPem: config.certificatePem,
          chainPem: config.certificateChain || "",
          keyPem: config.privateKeyPem || ""
        };
      } else if (config.certificate === "custom" && config.privateKeyPem) {
        throw new Error("链接中的证书无效");
      }
      state.profile = normalizeProfile(clone(config.profile));
      state.selectedUid = state.profile.payloads.length ? state.profile.payloads[0].uid : null;
      state.showValidation = false;
      state.signature = null;
      state.docs.open = false;
      state.sharedCertSeed = certificateSeed;
      try { history.replaceState(null, "", location.pathname + location.hash); } catch (e) {}
      renderMain();
      renderSidebar();
      saveDraft();
      var sensitive = Profile.sensitiveFields(state.profile, INDEX);
      toast(sensitive.length ? "已从链接载入配置（含敏感字段）" : "已从链接载入配置", sensitive.length ? "warning" : "success");
      if (config.sign === true) {
        if (config.certificate === "custom") {
          var customMode = certificateSeed ? "paste" : "p12";
          setTimeout(function () { openSign(customMode, certificateSeed); }, 500);
        } else setTimeout(autoSignDefault, 500);
      } else if (config.download === true) {
        setTimeout(function () { downloadXML(); }, 500);
      }
      return true;
    } catch (error) {
      toast("链接配置无效：" + (error.message || String(error)), "error");
      return false;
    }
  }

  function openPreview() {
    state.showValidation = true;
    renderMain();
    var xml;
    try {
      xml = Profile.toXML(state.profile, INDEX);
    } catch (e) {
      toast("生成描述文件失败：" + e.message, "error");
      return;
    }
    state.previewXml = xml;
    var issues = Profile.validate(state.profile, INDEX);
    var errors = issues.filter(function (i) { return i.level === "error"; }).length;
    var warnings = issues.filter(function (i) { return i.level === "warning"; }).length;
    var filename = filenameBase() + ".mobileconfig";
    var sensitive = Profile.sensitiveFields(state.profile, INDEX);
    var sensitiveHtml = sensitive.length
      ? '<div class="docs-callout warn" style="margin:8px 10px 0">' + "包含 " + sensitive.length + " 个敏感字段（" +
        escapeHtml(sensitive.slice(0, 3).map(function (item) { return item.label; }).join("、")) +
        (sensitive.length > 3 ? " 等" : "") + "）。签名不加密字段值。</div>"
      : "";
    var issueHtml;
    if (!issues.length) {
      issueHtml = '<div class="issues-ok">' + icon("circleCheck") + "未发现问题<br><span class=\"muted\">可以下载或签名。</span></div>";
    } else {
      issueHtml = issues.map(function (issue) {
        var clickable = issue.payloadUid && issue.path;
        var tag = clickable ? "button" : "div";
        return "<" + tag + ' class="issue ' + issue.level + '"' +
          (clickable ? ' data-action="jump-issue" data-uid="' + escapeAttr(issue.payloadUid) + '" data-path="' + escapeAttr(issue.path) + '"' : "") + ">" +
          icon(issue.level === "error" ? "circleAlert" : issue.level === "warning" ? "alert" : "info") +
          '<span class="issue-body"><span class="issue-msg">' + escapeHtml(issue.message) + "</span>" +
            (issue.path ? '<span class="issue-path">' + escapeHtml(issue.path) + "</span>" : "") +
          "</span>" +
        "</" + tag + ">";
      }).join("");
    }
    var checks = [];
    checks.push('<span class="' + (errors ? "red" : "green") + '">' + (errors ? errors + " 个错误" : "无错误") + "</span>");
    if (warnings) checks.push('<span class="orange">' + warnings + " 个警告</span>");
    openModal({
      size: "xlarge",
      title: "检查与导出",
      subtitle: "最终写入 .mobileconfig 的 XML plist。",
      flush: true,
      body: '<div class="preview-toolbar">' +
          '<span class="filename">' + escapeHtml(filename) + " · " + formatBytes(new Blob([xml]).size) + "</span>" +
          '<button type="button" class="tool-btn" data-action="copy-xml">' + icon("copy") + "复制 XML</button>" +
          '<button type="button" class="tool-btn" data-action="refresh-preview">' + icon("refresh") + "重新检查</button>" +
        "</div>" +
        '<div class="preview-layout">' +
          '<div class="preview-code-pane"><pre class="code-pane"><code>' + escapeHtml(xml) + "</code></pre></div>" +
          '<div class="validation-pane"><div class="validation-head"><strong>检查结果</strong><span class="pill ' + (errors ? "red" : warnings ? "orange" : "green") + '">' + checks.join(" · ") + '</span></div>' + sensitiveHtml + '<div class="issue-list">' + issueHtml + "</div></div>" +
        "</div>",
      footer: '<div class="foot-left">' + icon("info") + (errors ? "修复错误后才能下载。" : "未签名描述文件可直接安装。") + "</div>" +
        '<button type="button" class="btn ghost" data-action="close-modal">关闭</button>' +
        '<button type="button" class="btn secondary" data-action="open-sign-from-preview">' + icon("signature") + "去签名</button>" +
        '<button type="button" class="btn primary" data-action="download-unsigned-now" ' + (errors ? "disabled" : "") + ">" + icon("download") + "下载 .mobileconfig</button>",
    });
  }

  function downloadXML() {
    var issues = Profile.validate(state.profile, INDEX);
    if (issues.some(function (i) { return i.level === "error"; })) {
      openPreview();
      toast("请先修复检查中的错误", "warning");
      return;
    }
    var xml;
    try { xml = Profile.toXML(state.profile, INDEX); } catch (e) {
      toast("生成失败：" + e.message, "error");
      return;
    }
    downloadBlob(new Blob([xml], { type: "application/x-apple-aspen-config" }), filenameBase() + ".mobileconfig");
    var sensitive = Profile.sensitiveFields(state.profile, INDEX);
    toast("已导出 " + filenameBase() + ".mobileconfig" + (sensitive.length ? " · 包含敏感字段" : ""), sensitive.length ? "warning" : "success");
  }

  /* ----------------------------------------------------------------------- */
  /* Signing                                                                 */
  /* ----------------------------------------------------------------------- */

  function defaultSigningCredential() {
    var source = window.PROFILE_DEFAULT_SIGNING;
    if (!source || !source.cert || !source.key) throw new Error("默认签名身份未配置");
    return Signer.loadPem(source.cert, source.key, "", source.chain || "");
  }

  function openSign(preferredMode, certificateSeed) {
    var issues = Profile.validate(state.profile, INDEX);
    if (!state.profile.payloads.length) {
      toast("请先添加至少一个载荷", "warning");
      return;
    }
    if (issues.some(function (i) { return i.level === "error"; })) {
      state.showValidation = true;
      renderMain();
      openPreview();
      toast("签名前需要先修复检查错误", "warning");
      return;
    }
    var seed = certificateSeed || state.sharedCertSeed || null;
    state.sign = {
      mode: preferredMode || (seed ? "paste" : window.PROFILE_DEFAULT_SIGNING ? "default" : "p12"),
      p12Buffer: null,
      p12Name: "",
      pemCert: seed && seed.certPem ? seed.certPem : "",
      pemCertName: seed && seed.certPem ? "分享证书" : "",
      pemKey: seed && seed.keyPem ? seed.keyPem : "",
      pemKeyName: seed && seed.keyPem ? "分享私钥" : "",
      pemChain: seed && seed.chainPem ? seed.chainPem : "",
      pemChainName: seed && seed.chainPem ? "分享证书链" : "",
      certificatePem: seed && seed.certPem ? seed.certPem : "",
      certificateChain: seed && seed.chainPem ? seed.chainPem : "",
      privateKeyPem: "",
      password: "",
      keyPassword: "",
      creds: null,
      error: "",
      busy: false,
      result: null,
      sharedCertificate: !!(seed && seed.certPem),
      sharedKey: !!(seed && seed.keyPem),
    };
    if (state.sign.mode === "default") {
      try {
        state.sign.creds = defaultSigningCredential();
      } catch (error) {
        state.sign.error = error.message || String(error);
      }
    }
    openModal({
      size: "large",
      title: "签名并导出",
      subtitle: "使用默认或本地证书生成 CMS 签名。",
      body: '<div id="sign-body"></div>',
      footer: '<div id="sign-footer"></div>',
    });
    refreshSignModal();
    if (state.sign && state.sign.pemCert && state.sign.pemKey) setTimeout(loadSignCredential, 0);
  }

  function refreshSignModal() {
    var body = $("#sign-body");
    var footer = $("#modal-foot");
    if (!body || !footer || !state.sign) return;
    body.innerHTML = renderSignBody();
    footer.innerHTML = renderSignFooter();
  }

  function renderSignBody() {
    var s = state.sign;
    if (s.result) {
      return '<div class="sign-result">' +
        '<div class="sign-result-icon">' + icon("shieldCheck") + "</div>" +
        "<h3>签名成功</h3>" +
        "<p>已生成签名文件。安装设备需信任签名身份；替换时需使用同一身份。</p>" +
        '<div class="cert-card" style="width:100%;max-width:480px;text-align:left">' +
          '<div class="cert-card-head">' + icon("certificate") + "签名身份</div>" +
          certInfoRows(s.result.info) +
        "</div>" +
        '<div class="field-hint">文件大小：' + formatBytes(s.result.bytes.length) + " · 签名时间：" + escapeHtml(s.result.signedAt) + "</div>" +
      "</div>";
    }
    var mode = s.mode;
    var left = '<div class="sign-panel">' +
      '<div class="sign-tabs">' +
        '<button type="button" class="sign-tab' + (mode === "default" ? " active" : "") + '" data-action="sign-mode" data-mode="default">默认签名</button>' +
        '<button type="button" class="sign-tab' + (mode === "p12" ? " active" : "") + '" data-action="sign-mode" data-mode="p12">PKCS#12</button>' +
        '<button type="button" class="sign-tab' + (mode === "pem" ? " active" : "") + '" data-action="sign-mode" data-mode="pem">上传 PEM</button>' +
        '<button type="button" class="sign-tab' + (mode === "paste" ? " active" : "") + '" data-action="sign-mode" data-mode="paste">粘贴证书</button>' +
      "</div>";
    if (mode === "default") {
      left += '<div class="sign-note"><strong>默认签名身份</strong><br>内置证书。设备不会自动信任，生产请使用自己的证书。</div>';
    } else if (mode === "p12") {
      left += '<label class="drop-zone" data-sign-drop="p12">' + icon("upload") +
        "<strong>" + (s.p12Name ? "已选择：" + escapeHtml(s.p12Name) : "选择 PKCS#12 文件") + "</strong>" +
        "<span>包含签名证书、私钥与可选证书链 · .p12 / .pfx</span>" +
        '<input type="file" hidden data-sign-file="p12" accept=".p12,.pfx,application/x-pkcs12">' +
      "</label>" +
      '<div class="sign-field"><label for="sign-p12-password">PKCS#12 密码</label><input id="sign-p12-password" type="password" data-sign-password="p12" value="' + escapeAttr(s.password) + '" autocomplete="off" placeholder="没有密码可留空"></div>';
    } else if (mode === "pem") {
      left += '<label class="drop-zone" data-sign-drop="pem-cert">' + icon("certificate") +
        "<strong>" + (s.pemCertName ? "证书：" + escapeHtml(s.pemCertName) : "选择证书 PEM") + "</strong>" +
        "<span>可包含多张证书（叶证书 + 中间 CA）</span>" +
        '<input type="file" hidden data-sign-file="pem-cert" accept=".pem,.crt,.cer,.txt">' +
      "</label>" +
      '<label class="drop-zone" style="margin-top:9px" data-sign-drop="pem-key">' + icon("key") +
        "<strong>" + (s.pemKeyName ? "私钥：" + escapeHtml(s.pemKeyName) : "选择私钥 PEM") + "</strong>" +
        "<span>RSA 私钥，支持未加密或加密的 PKCS#8 / PKCS#1</span>" +
        '<input type="file" hidden data-sign-file="pem-key" accept=".pem,.key,.txt">' +
      "</label>" +
      '<label class="drop-zone" style="margin-top:9px" data-sign-drop="pem-chain">' + icon("layers") +
        "<strong>" + (s.pemChainName ? "证书链：" + escapeHtml(s.pemChainName) : "选择证书链（可选）") + "</strong>" +
        "<span>中间 CA / 根 CA 的 PEM</span>" +
        '<input type="file" hidden data-sign-file="pem-chain" accept=".pem,.crt,.cer,.txt">' +
      "</label>" +
      '<div class="sign-field"><label for="sign-key-password">私钥密码（如加密）</label><input id="sign-key-password" type="password" data-sign-password="pem" value="' + escapeAttr(s.keyPassword) + '" autocomplete="off" placeholder="未加密可留空"></div>';
    } else {
      if (s.sharedKey) {
        left += '<div class="sign-note"><strong>已载入分享证书和私钥，请确认后签名。</strong></div>';
      } else if (s.sharedCertificate && s.pemCert) {
        left += '<div class="sign-note"><strong>已载入分享证书，请提供私钥。</strong></div>';
      }
      left += '<div class="sign-field"><label for="sign-paste-cert">证书 PEM</label><textarea id="sign-paste-cert" class="sign-textarea" data-sign-paste="cert" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----">' + escapeHtml(s.pemCert) + "</textarea></div>" +
        '<div class="sign-field"><label for="sign-paste-key">私钥 PEM</label><textarea id="sign-paste-key" class="sign-textarea" data-sign-paste="key" spellcheck="false" autocomplete="off" placeholder="-----BEGIN PRIVATE KEY-----">' + escapeHtml(s.pemKey) + "</textarea></div>" +
        '<div class="sign-field"><label for="sign-paste-chain">证书链（可选）</label><textarea id="sign-paste-chain" class="sign-textarea" data-sign-paste="chain" spellcheck="false" placeholder="中间 CA / 根 CA 的 PEM">' + escapeHtml(s.pemChain) + "</textarea></div>" +
        '<div class="sign-field"><label for="sign-paste-password">私钥密码（如加密）</label><input id="sign-paste-password" type="password" data-sign-password="pem" value="' + escapeAttr(s.keyPassword) + '" autocomplete="off" placeholder="未加密可留空"></div>';
    }
    left += '</div>';

    var right = '<div class="sign-panel">';
    if (s.creds) {
      right += '<div class="cert-card">' +
        '<div class="cert-card-head">' + icon("shieldCheck") + "签名身份</div>" +
        '<div class="cert-list">' + certInfoRows(s.creds.info) + "</div>" +
        (s.creds.info.expired ? '<div class="sign-note warn" style="margin-top:10px">证书已过期，Apple 设备可能拒绝安装。</div>' : "") +
        (s.creds.info.notYetValid ? '<div class="sign-note warn" style="margin-top:10px">证书尚未生效。</div>' : "") +
      "</div>";
    } else {
      right += '<div class="sign-note"><strong>签名说明</strong><br>SHA-256 CMS 签名。签名不改变证书信任；替换时需使用同一签名身份（MDM 除外）。</div>';
    }
    if (s.error) {
      right += '<div class="sign-note warn" style="margin-top:10px">' + escapeHtml(s.error) + "</div>";
    }
    var sensitiveCount = Profile.sensitiveFields(state.profile, INDEX).length;
    if (sensitiveCount) {
      right += '<div class="sign-note warn" style="margin-top:10px">包含 ' + sensitiveCount + ' 个敏感字段；签名不加密字段值。</div>';
    }
    right += "";
    right += "</div>";
    return '<div class="sign-grid">' + left + right + "</div>";
  }

  function renderSignFooter() {
    var s = state.sign;
    if (s.result) {
      return '<div class="foot-left">' + icon("check") + "签名文件已就绪</div>" +
        '<button type="button" class="btn ghost" data-action="close-modal">关闭</button>' +
        '<button type="button" class="btn primary" data-action="download-signed">' + icon("download") + "下载签名版 .mobileconfig</button>";
    }
    return '<div class="foot-left">' + icon("lock") + "SHA-256 · 私钥不上传、不写入存储</div>" +
      '<button type="button" class="btn ghost" data-action="close-modal">取消</button>' +
      (s.creds
        ? '<button type="button" class="btn primary" data-action="sign-submit"' + (s.busy ? " disabled" : "") + ">" + (s.busy ? '<span class="spinner"></span>正在签名…' : icon("signature") + "签名并导出") + "</button>"
        : '<button type="button" class="btn primary" data-action="load-credential"' + (s.busy ? " disabled" : "") + ">" + (s.busy ? '<span class="spinner"></span>读取中…' : icon("key") + "读取签名身份") + "</button>");
  }

  function certInfoRows(info) {
    if (!info) return "";
    return '<dl>' +
      '<div class="cert-row"><dt>主题</dt><dd>' + escapeHtml(info.subject) + "</dd></div>" +
      '<div class="cert-row"><dt>颁发者</dt><dd>' + escapeHtml(info.issuer) + "</dd></div>" +
      '<div class="cert-row"><dt>有效期</dt><dd>' + escapeHtml(info.notBefore) + " → " + escapeHtml(info.notAfter) + "</dd></div>" +
      '<div class="cert-row"><dt>证书链</dt><dd>' + info.chainLength + " 张证书" + (info.keyBits ? " · RSA " + info.keyBits + " bit" : "") + "</dd></div>" +
      '<div class="cert-row"><dt>SHA-256</dt><dd>' + escapeHtml(info.fingerprint) + "</dd></div>" +
    "</dl>";
  }

  function handleSignFile(kind, file) {
    if (!file || !state.sign) return;
    var s = state.sign;
    s.creds = null;
    s.privateKeyPem = "";
    s.error = "";
    if (kind === "p12") {
      s.certificatePem = "";
      s.certificateChain = "";
      file.arrayBuffer().then(function (buffer) {
        s.p12Buffer = new Uint8Array(buffer);
        s.p12Name = file.name;
        refreshSignModal();
      }).catch(function (e) { s.error = "读取文件失败：" + e.message; refreshSignModal(); });
    } else {
      file.text().then(function (text) {
        if (kind === "pem-cert") { s.pemCert = text; s.pemCertName = file.name; s.certificatePem = text; }
        if (kind === "pem-key") { s.pemKey = text; s.pemKeyName = file.name; }
        if (kind === "pem-chain") { s.pemChain = text; s.pemChainName = file.name; s.certificateChain = text; }
        refreshSignModal();
      }).catch(function (e) { s.error = "读取文件失败：" + e.message; refreshSignModal(); });
    }
  }

  function loadSignCredential() {
    var s = state.sign;
    if (!s || s.busy) return;
    s.error = "";
    s.busy = true;
    refreshSignModal();
    setTimeout(function () {
      try {
        if (s.mode === "default") {
          s.creds = defaultSigningCredential();
        } else if (s.mode === "p12") {
          if (!s.p12Buffer) throw new Error("请先选择 PKCS#12 文件");
          s.creds = Signer.loadP12(s.p12Buffer, s.password || "");
        } else {
          if (!s.pemCert) throw new Error(s.mode === "paste" ? "请粘贴证书 PEM" : "请选择证书 PEM");
          if (!s.pemKey) throw new Error(s.mode === "paste" ? "请粘贴私钥 PEM" : "请选择私钥 PEM");
          s.creds = Signer.loadPem(s.pemCert, s.pemKey, s.keyPassword || "", s.pemChain || "");
        }
      } catch (e) {
        s.creds = null;
        s.error = e.message || String(e);
      }
      if (s.creds && s.creds.certificates) {
        var pems = Signer.certificatesToPem(s.creds.certificates);
        s.certificatePem = pems[0] || "";
        s.certificateChain = pems.slice(1).join("\n");
        s.privateKeyPem = Signer.privateKeyToPem(s.creds.key);
      }
      s.busy = false;
      refreshSignModal();
    }, 30);
  }

  function signingTimestamp() {
    var locale = { zh: "zh-CN", en: "en-US", fr: "fr-FR", ru: "ru-RU", es: "es-ES", ar: "ar" };
    var language = window.I18N ? window.I18N.language : "zh";
    return new Date().toLocaleString(locale[language] || "zh-CN", { hour12: false });
  }

  function submitSign() {
    var s = state.sign;
    if (!s || s.busy) return;
    if (!s.creds) {
      loadSignCredential();
      toast("请先读取签名身份", "warning");
      return;
    }
    s.busy = true;
    s.error = "";
    refreshSignModal();
    var xml;
    try { xml = Profile.toXML(state.profile, INDEX); } catch (e) {
      s.busy = false;
      s.error = "生成描述文件失败：" + e.message;
      refreshSignModal();
      return;
    }
    Signer.signAsync(xml, s.creds).then(function (bytes) {
      s.result = {
        bytes: bytes,
        info: s.creds.info,
        signedAt: signingTimestamp(),
      };
      state.signature = { info: s.creds.info, signedAt: new Date() };
      s.busy = false;
      refreshSignModal();
      renderTopbar();
      toast("签名完成", "success");
    }).catch(function (e) {
      s.busy = false;
      s.error = e.message || String(e);
      refreshSignModal();
    });
  }

  function downloadSigned() {
    var s = state.sign;
    if (!s || !s.result) return;
    downloadBytes(s.result.bytes, filenameBase() + "-signed.mobileconfig");
    toast("已下载签名版描述文件", "success");
  }

  /* ----------------------------------------------------------------------- */
  /* About / custom payload                                                  */
  /* ----------------------------------------------------------------------- */

  function openAbout() {
    var source = DATA.meta || {};
    openModal({
      size: "medium",
      title: "关于 HYAPL Profile Studio",
      subtitle: "本地运行的 Apple 配置描述文件编辑器",
      body: '<div class="about-hero">' +
        '<div class="about-logo"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.365 1.43c0 1.14-.47 2.17-1.23 2.93-.79.79-2.05 1.36-3.08 1.27-.13-1.1.43-2.26 1.18-2.99.83-.81 2.2-1.38 3.13-1.21zM20.5 17.2c-.56 1.28-.83 1.86-1.55 3-.99 1.58-2.39 3.55-4.12 3.56-1.54.01-1.94-1-4.03-.99-2.09.01-2.53 1.01-4.07.99-1.73-.02-3.05-1.79-4.04-3.37C.2 16.9-.02 11.9 1.55 9.35c1.12-1.82 2.88-2.89 4.54-2.89 1.69 0 2.75 1.03 4.15 1.03 1.36 0 2.19-1.03 4.14-1.03 1.48 0 3.05.81 4.17 2.2-3.66 2.01-3.07 7.25 1.95 8.54z"/></svg></div>' +
        "<div><h3>HYAPL Profile Studio</h3><p>Apple 配置描述文件编辑器。无后端，数据保存在本机。</p></div>" +
      "</div>" +
      '<div class="about-list">' +
        '<div class="about-item">' + icon("layers") + "<span><strong>Apple Device Management</strong><small>数据来源于官方文档，" + LIB.length + " 载荷，" + countAllFields() + " 字段，更新于 " + escapeHtml(source.retrieved || "2026-12-07") + "</small></span></div>" +
        '<div class="about-item">' + icon("lock") + "<span><strong>隐私与安全</strong><small>完全本地保存和处理你提供的数据</small></span></div>" +
      "</div>" +
      '<div class="about-links">' +
        '<a href="https://developer.apple.com/documentation/devicemanagement/profile-specific-payload-keys" target="_blank" rel="noopener">' + icon("link") + "载荷字段</a>" +
        '<a href="https://developer.apple.com/documentation/devicemanagement/configuring-multiple-devices-using-profiles" target="_blank" rel="noopener">' + icon("link") + "配置与签名</a>" +
        '<a href="https://developer.apple.com/documentation/devicemanagement/toplevel" target="_blank" rel="noopener">' + icon("link") + "顶层键</a>" +
        '<a href="https://github.com/HuaYuanNET/HYAPL-Profile-Studio" target="_blank" rel="noopener">' + icon("github") + "GitHub</a>" +
      "</div>" +
      '<div class="sign-note" style="margin-top:14px">Apple 是 Apple Inc. 的商标。本工具与 Apple 无隶属关系。字段说明版权归 Apple Inc.</div>',
      footer: '<div class="foot-left"></div><button type="button" class="btn primary" data-action="close-modal">知道了</button>',
    });
  }

  function countAllFields() {
    var count = 0;
    function walk(fields) {
      (fields || []).forEach(function (f) {
        count++;
        if (f.fields) walk(f.fields);
        if (f.items && f.items.fields) walk(f.items.fields);
      });
    }
    LIB.forEach(function (schema) { walk(schema.fields); });
    return count;
  }

  function openCustomModal() {
    state.customRaw = "{\n  \n}";
    openModal({
      size: "medium",
      title: "添加自定义载荷",
      subtitle: "添加未收录的载荷。",
      body: '<div class="custom-form">' +
        '<div class="field"><div class="field-label-row"><span class="field-label">PayloadType</span><span class="field-required">必填</span></div>' +
          '<div class="field-control"><input type="text" id="custom-type" value="com.example.custom" spellcheck="false" placeholder="com.example.custom"></div></div>' +
        '<div class="field"><div class="field-label-row"><span class="field-label">显示名称</span></div>' +
          '<div class="field-control"><input type="text" id="custom-name" value="' + escapeAttr(localizeData("自定义载荷", "Custom payload")) + '" placeholder="' + escapeAttr(localizeData("自定义载荷", "Custom payload")) + '"></div></div>' +
        '<div class="field"><div class="field-label-row"><span class="field-label">载荷内容（JSON 字典）</span></div>' +
          '<div class="field-control"><textarea class="code-editor" id="custom-json" spellcheck="false" placeholder="{ }">' + escapeHtml(state.customRaw) + "</textarea></div>" +
          '<div class="field-hint">公共键由生成器写入。</div></div>' +
      "</div>",
      footer: '<div class="foot-left">' + icon("alert") + "自定义载荷不做字段校验。</div>" +
        '<button type="button" class="btn ghost" data-action="close-modal">取消</button>' +
        '<button type="button" class="btn primary" data-action="add-custom">' + icon("plus") + "添加载荷</button>",
    });
  }

  function addCustomPayload() {
    var type = ($("#custom-type") || {}).value || "";
    var name = ($("#custom-name") || {}).value || localizeData("自定义载荷", "Custom payload");
    var rawText = ($("#custom-json") || {}).value || "{}";
    type = type.trim();
    if (!type) { toast("请填写 PayloadType", "error"); return; }
    var raw;
    try { raw = JSON.parse(rawText || "{}"); } catch (e) { toast("JSON 格式错误：" + e.message, "error"); return; }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { toast("载荷内容必须是 JSON 对象", "error"); return; }
    var payload = Profile.newCustomPayload(type, name, raw);
    state.profile.payloads.push(payload);
    if (payload.type === "com.apple.profileRemovalPassword") syncRemovalProtection();
    state.selectedUid = payload.uid;
    state.showValidation = false;
    markChanged();
    closeModal(true);
    renderMain();
    saveDraft();
    toast("已添加自定义载荷", "success");
  }

  /* ----------------------------------------------------------------------- */
  /* Payload operations                                                      */
  /* ----------------------------------------------------------------------- */

  function addPayload(schemaId, presetId) {
    var schema = INDEX.byId[schemaId];
    if (!schema) { toast("找不到载荷 schema", "error"); return; }
    var preset = presetId ? (schema.presets || []).find(function (p) { return p.id === presetId; }) : null;
    var payload = Profile.newPayload(schema, preset || null);
    state.profile.payloads.push(payload);
    state.selectedUid = payload.uid;
    state.showValidation = false;
    markChanged();
    closeModal(true);
    renderMain({ scrollToUid: payload.uid });
    saveDraft();
    toast("已添加 " + localizeData(payload.name, "Payload"), "success");
  }

  function duplicatePayload(uid) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    var copy = clone(payload);
    copy.uid = Profile.uuid();
    copy.uuid = Profile.uuid();
    var copySuffix = window.I18N ? window.I18N.t("副本") : "副本";
    copy.name = (payload.name || "载荷") + " " + copySuffix;
    copy.identifier = "";
    copy.enabled = true;
    var index = state.profile.payloads.indexOf(payload);
    state.profile.payloads.splice(index + 1, 0, copy);
    if (copy.type === "com.apple.profileRemovalPassword") syncRemovalProtection();
    state.selectedUid = copy.uid;
    markChanged();
    renderMain({ scrollToUid: copy.uid });
    saveDraft();
    toast("已复制载荷", "success");
  }

  function deletePayload(uid) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    confirmDialog({
      title: "删除载荷？",
      message: "将从描述文件中移除「" + (payload.name || "未命名载荷") + "」。此操作不影响已经下载的文件。",
      confirmLabel: "删除",
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      var index = state.profile.payloads.indexOf(payload);
      state.profile.payloads.splice(index, 1);
      if (payload.type === "com.apple.profileRemovalPassword") syncRemovalProtection();
      if (state.docs.uid === uid) { state.docs.open = false; }
      var next = state.profile.payloads[Math.min(index, state.profile.payloads.length - 1)];
      state.selectedUid = next ? next.uid : null;
      markChanged();
      renderMain();
      saveDraft();
      toast("已删除载荷", "info");
    });
  }

  function movePayload(uid, direction) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    var index = state.profile.payloads.indexOf(payload);
    var next = index + direction;
    if (next < 0 || next >= state.profile.payloads.length) return;
    state.profile.payloads.splice(index, 1);
    state.profile.payloads.splice(next, 0, payload);
    markChanged();
    renderMain({ preserveScroll: true });
    saveDraft();
  }

  function applyPreset(uid, presetId) {
    var payload = payloadByUid(uid);
    var schema = schemaFor(payload);
    if (!payload || !schema) return;
    var preset = (schema.presets || []).find(function (p) { return p.id === presetId; });
    if (!preset) return;
    var apply = function () {
      payload.values = clone(preset.values || {});
      payload.name = localizeData(preset.name || schema.name, schemaName(schema));
      payload.description = localizeData(preset.description || "", schemaTagline(schema));
      state.showValidation = false;
      state.showAll[payload.uid] = true;
      markChanged();
      renderMain();
      saveDraft();
      toast("已套用预设：" + localizeData(preset.name, schemaName(schema)), "success");
    };
    if (Object.keys(payload.values || {}).length) {
      confirmDialog({
        title: "套用预设？",
        message: "这会用「" + localizeData(preset.name, schemaName(schema)) + "」的值替换当前载荷的字段内容。",
        confirmLabel: "套用",
        danger: true,
      }).then(function (ok) { if (ok) apply(); });
    } else {
      apply();
    }
  }

  function arrayAdd(uid, path) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    var arr = getByPath(payload.values, path);
    if (!Array.isArray(arr)) {
      arr = [];
      setByPath(payload.values, path, arr);
    }
    arr.push({});
    markChanged();
    renderMain();
    saveDraft();
  }

  function arrayRemove(uid, path, index) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    var arr = getByPath(payload.values, path);
    if (Array.isArray(arr)) arr.splice(index, 1);
    markChanged();
    renderMain();
    saveDraft();
  }

  function arrayMove(uid, path, index, direction) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    var arr = getByPath(payload.values, path);
    var next = index + direction;
    if (!Array.isArray(arr) || next < 0 || next >= arr.length) return;
    var tmp = arr[index];
    arr[index] = arr[next];
    arr[next] = tmp;
    markChanged();
    renderMain();
    saveDraft();
  }

  function regenerateUuid(uid) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    confirmDialog({
      title: "重新生成 UUID？",
      message: "该载荷的 PayloadUUID 会变化。本描述文件中引用旧 UUID 的证书字段会被自动替换；外部描述文件中的引用不会更新。",
      confirmLabel: "重新生成",
    }).then(function (ok) {
      if (!ok) return;
      var oldUuid = payload.uuid;
      payload.uuid = Profile.uuid();
      replaceStringDeep(state.profile.payloads.map(function (p) { return p.values; }), oldUuid, payload.uuid);
      markChanged();
      renderMain();
      saveDraft();
      toast("UUID 已更新", "success");
    });
  }

  function replaceStringDeep(value, oldValue, newValue) {
    if (typeof value === "string") return value === oldValue ? newValue : value;
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) value[i] = replaceStringDeep(value[i], oldValue, newValue);
      return value;
    }
    if (value && typeof value === "object") {
      Object.keys(value).forEach(function (key) { value[key] = replaceStringDeep(value[key], oldValue, newValue); });
      return value;
    }
    return value;
  }

  function revealField(uid, validationPath) {
    var payload = payloadByUid(uid);
    if (!payload) return;
    var path = parseValidationPath(validationPath);
    state.selectedUid = uid;
    state.showValidation = true;
    state.filters[uid] = "";
    state.showAll[uid] = true;
    if (state.docs.open) {
      state.docs.uid = uid;
      state.docs.path = path;
    }
    renderMain();
    requestAnimationFrame(function () {
      var shell = $('[data-field-shell="' + pathAttr(path) + '"]');
      if (shell) {
        var details = shell.closest("details");
        while (details) {
          details.open = true;
          details = details.parentElement ? details.parentElement.closest("details") : null;
        }
        shell.scrollIntoView({ block: "center", behavior: "smooth" });
        var input = shell.querySelector("input, textarea, select, button");
        if (input) setTimeout(function () { input.focus(); }, 350);
      }
    });
  }

  function parseValidationPath(value) {
    var text = String(value || "");
    if (text.indexOf("values.") === 0) text = text.slice(7);
    var parts = [];
    text.replace(/([^.[\]]+)|\[(\d+)\]/g, function (match, key, index) {
      parts.push(index !== undefined ? Number(index) : key);
      return match;
    });
    return parts;
  }

  /* ----------------------------------------------------------------------- */
  /* Import                                                                  */
  /* ----------------------------------------------------------------------- */

  function handleImportFile(file) {
    if (!file) return;
    file.arrayBuffer().then(function (buffer) {
      var head = new TextDecoder().decode(buffer.slice(0, 160)).replace(/^\uFEFF/, "").trimStart();
      if (!head.startsWith("<")) {
        throw new Error("这是已签名或二进制描述文件。请使用未签名 XML，或先用 CMS 工具解包后再导入。");
      }
      var text = new TextDecoder().decode(buffer);
      var result = Profile.importXML(text, INDEX);
      var doImport = function () {
        state.profile = normalizeProfile(result.profile);
        state.selectedUid = state.profile.payloads.length ? state.profile.payloads[0].uid : null;
        state.showValidation = false;
        state.docs.open = false;
        state.signature = null;
        renderMain();
        saveDraft();
        toast("已导入描述文件" + (result.warnings.length ? "（" + result.warnings.length + " 条提示）" : ""), "success");
        if (result.warnings.length) result.warnings.slice(0, 2).forEach(function (warning) { toast(warning, "warning"); });
      };
      if (state.profile.payloads.length) {
        confirmDialog({
          title: "导入并替换？",
          message: "导入会替换当前描述文件，无法撤销。",
          confirmLabel: "导入",
          danger: true,
        }).then(function (ok) { if (ok) doImport(); });
      } else {
        doImport();
      }
    }).catch(function (e) {
      toast(e.message || String(e), "error");
    });
    var input = $("#import-file");
    if (input) input.value = "";
  }

  /* ----------------------------------------------------------------------- */
  /* Event handling                                                          */
  /* ----------------------------------------------------------------------- */

  function handleAction(action, el) {
    var uid = el.getAttribute("data-uid");
    switch (action) {
      case "close-modal":
        closeModal();
        break;
      case "confirm-yes":
        if (state.pendingConfirm) {
          var yes = state.pendingConfirm;
          state.pendingConfirm = null;
          closeModal(true);
          yes(true);
        }
        break;
      case "confirm-no":
        if (state.pendingConfirm) {
          var no = state.pendingConfirm;
          state.pendingConfirm = null;
          closeModal(true);
          no(false);
        } else closeModal();
        break;
      case "open-sidebar":
        document.body.classList.add("sidebar-open");
        break;
      case "close-sidebar":
        document.body.classList.remove("sidebar-open");
        break;
      case "close-docs":
        state.docs.open = false;
        renderDocs();
        break;
      case "toggle-theme":
        toggleTheme();
        break;
      case "focus-meta":
        document.body.classList.remove("sidebar-open");
        var meta = $("#meta-card");
        if (meta) meta.scrollIntoView({ behavior: "smooth", block: "start" });
        setTimeout(function () { var input = $("#profile-title"); if (input) input.focus(); }, 300);
        break;
      case "select-payload":
        if (uid) {
          state.selectedUid = uid;
          if (state.docs.open) { state.docs.uid = uid; state.docs.path = null; }
          renderMain();
          renderSidebar();
          if (state.docs.open) renderDocs();
        }
        break;
      case "toggle-payload":
        if (uid) {
          state.selectedUid = state.selectedUid === uid ? null : uid;
          if (state.selectedUid && state.docs.open) { state.docs.uid = state.selectedUid; state.docs.path = null; }
          renderMain();
          renderSidebar();
          if (state.docs.open) renderDocs();
        }
        break;
      case "open-payload-docs":
        if (uid) {
          state.docs.open = true;
          state.docs.uid = uid;
          state.docs.path = null;
          renderDocs();
        }
        break;
      case "field-docs":
        if (uid) {
          state.docs.open = true;
          state.docs.uid = uid;
          state.docs.path = decodePath(el.getAttribute("data-path"));
          renderDocs();
        }
        break;
      case "docs-payload":
        state.docs.path = null;
        renderDocs();
        break;
      case "duplicate-payload":
        if (uid) duplicatePayload(uid);
        break;
      case "toggle-payload-enabled":
        var togglePayload = payloadByUid(uid);
        if (togglePayload) {
          togglePayload.enabled = togglePayload.enabled === false;
          if (togglePayload.type === "com.apple.profileRemovalPassword") syncRemovalProtection();
          markChanged();
          renderMain();
          renderSidebar();
        }
        break;
      case "delete-payload":
        if (uid) deletePayload(uid);
        break;
      case "move-payload-up":
        if (uid) movePayload(uid, -1);
        break;
      case "move-payload-down":
        if (uid) movePayload(uid, 1);
        break;
      case "open-library":
        openLibrary();
        break;
      case "open-templates":
        openTemplates();
        break;
      case "apply-template":
        applyTemplate(el.getAttribute("data-template"));
        break;
      case "open-about":
        openAbout();
        break;
      case "open-share":
        openShare();
        break;
      case "copy-share-url":
        var shareUrlField = $("#share-url");
        if (shareUrlField) copyText(shareUrlField.value).then(function () { toast("链接已复制", "success"); }).catch(function () { toast("复制失败", "error"); });
        break;
      case "open-import":
        var importInput = $("#import-file");
        if (importInput) importInput.click();
        break;
      case "open-preview":
        openPreview();
        break;
      case "refresh-preview":
        openPreview();
        break;
      case "download-unsigned":
        downloadXML();
        break;
      case "download-unsigned-now":
        if (!el.disabled) {
          downloadBlob(new Blob([state.previewXml], { type: "application/x-apple-aspen-config" }), filenameBase() + ".mobileconfig");
          toast("已下载 " + filenameBase() + ".mobileconfig", "success");
        }
        break;
      case "copy-xml":
        copyText(state.previewXml).then(function () { toast("XML 已复制", "success"); }).catch(function () { toast("复制失败", "error"); });
        break;
      case "open-sign":
        openSign();
        break;
      case "open-sign-from-preview":
        closeModal(true);
        openSign();
        break;
      case "add-schema":
        addPayload(el.getAttribute("data-schema"));
        break;
      case "add-preset":
        addPayload(el.getAttribute("data-schema"), el.getAttribute("data-preset"));
        break;
      case "library-category":
        updateLibraryCategory(el.getAttribute("data-category"));
        break;
      case "library-more":
        state.library.limit = (state.library.limit || 60) + 60;
        renderLibraryGrid();
        break;
      case "library-clear-filters":
        clearLibraryFilters();
        break;
      case "open-custom":
        openCustomModal();
        break;
      case "add-custom":
        addCustomPayload();
        break;
      case "toggle-all-fields":
        if (uid) {
          state.showAll[uid] = !state.showAll[uid];
          renderMain();
        }
        break;
      case "toggle-filled-only":
        if (uid) {
          state.filledOnly[uid] = !state.filledOnly[uid];
          renderMain();
        }
        break;
      case "array-add":
        if (uid) arrayAdd(uid, decodePath(el.getAttribute("data-path")));
        break;
      case "array-remove":
        if (uid) arrayRemove(uid, decodePath(el.getAttribute("data-path")), Number(el.getAttribute("data-index")));
        break;
      case "array-up":
        if (uid) arrayMove(uid, decodePath(el.getAttribute("data-path")), Number(el.getAttribute("data-index")), -1);
        break;
      case "array-down":
        if (uid) arrayMove(uid, decodePath(el.getAttribute("data-path")), Number(el.getAttribute("data-index")), 1);
        break;
      case "regen-uuid":
        if (uid) regenerateUuid(uid);
        break;
      case "copy-text":
        copyText(el.getAttribute("data-copy") || "").then(function () { toast("已复制", "success"); }).catch(function () { toast("复制失败", "error"); });
        break;
      case "copy-payload-json":
        var copyPayload = payloadByUid(uid);
        if (copyPayload) {
          var copyData = copyPayload.custom ? (copyPayload.raw || {}) : (copyPayload.values || {});
          copyText(JSON.stringify(copyData, null, 2)).then(function () { toast("载荷 JSON 已复制", "success"); }).catch(function () { toast("复制失败", "error"); });
        }
        break;
      case "clear-payload-values":
        var clearPayload = payloadByUid(uid);
        if (clearPayload) {
          confirmDialog({
            title: "清空字段？",
            message: "将清空「" + (clearPayload.name || "未命名载荷") + "」中已经填写的所有值，载荷本身保留。",
            confirmLabel: "清空",
            danger: true,
          }).then(function (ok) {
            if (!ok) return;
            clearPayload.values = {};
            if (clearPayload.custom) clearPayload.raw = {};
            state.showValidation = false;
            markChanged();
            renderMain();
            renderSidebar();
            saveDraft();
            toast("字段已清空", "info");
          });
        }
        break;
      case "toggle-password":
        var input = el.parentElement ? el.parentElement.querySelector("input") : null;
        if (input) {
          var reveal = input.type === "password";
          input.type = reveal ? "text" : "password";
          el.innerHTML = icon(reveal ? "eyeOff" : "eye");
          el.setAttribute("aria-label", reveal ? "隐藏密码" : "显示密码");
        }
        break;
      case "jump-issue":
        closeModal(true);
        revealField(el.getAttribute("data-uid"), el.getAttribute("data-path"));
        break;
      case "sign-mode":
        if (state.sign) {
          state.sign.mode = el.getAttribute("data-mode");
          state.sign.creds = null;
          state.sign.error = "";
          if (state.sign.mode === "default") {
            try {
              state.sign.creds = defaultSigningCredential();
            } catch (error) {
              state.sign.error = error.message || String(error);
            }
          }
          refreshSignModal();
        }
        break;
      case "load-credential":
        loadSignCredential();
        break;
      case "sign-submit":
        submitSign();
        break;
      case "download-signed":
        downloadSigned();
        break;
      case "new-profile":
        confirmDialog({
          title: "新建空白描述文件？",
          message: "当前内容不会保留。",
          confirmLabel: "新建",
          danger: true,
        }).then(function (ok) {
          if (!ok) return;
          state.profile = Profile.newProfile();
          state.selectedUid = null;
          state.showValidation = false;
          state.signature = null;
          state.docs.open = false;
          renderMain();
          saveDraft();
          toast("已新建空白描述文件", "success");
        });
        break;
      default:
        break;
    }
  }

  function handleClick(event) {
    if (event.target.matches("[data-modal-backdrop]")) {
      closeModal();
      return;
    }
    if (event.target.matches(".sidebar-backdrop")) {
      document.body.classList.remove("sidebar-open");
      return;
    }
    if (event.target.matches(".docs-backdrop")) {
      state.docs.open = false;
      renderDocs();
      return;
    }
    var actionEl = event.target.closest("[data-action]");
    if (!actionEl) return;
    // Don't let a click on a nested control double-trigger the card header.
    event.stopPropagation();
    handleAction(actionEl.getAttribute("data-action"), actionEl);
  }

  function handleInput(event) {
    var target = event.target;
    if (target.matches("[data-meta]")) {
      var key = target.getAttribute("data-meta");
      state.profile.meta[key] = key === "removalDisallowed" ? target.checked : target.value;
      if (key === "name") updateMetaNameDom();
      markChanged();
      return;
    }
    if (target.matches("[data-field-path]")) {
      var uid = target.getAttribute("data-uid");
      var payload = payloadByUid(uid);
      if (!payload) return;
      var path = decodePath(target.getAttribute("data-field-path"));
      var type = target.getAttribute("data-field-type");
      if (type === "boolean") return;
      var value = target.value;
      if (type === "array-lines") {
        var itemType = target.getAttribute("data-item-type");
        var lines = value.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
        var arr = lines.map(function (line) {
          return itemType === "integer" ? parseInt(line, 10) : itemType === "number" ? Number(line) : line;
        });
        setByPath(payload.values, path, arr.length ? arr : undefined);
      } else if (type === "raw-json") {
        setByPath(payload.values, path, value.trim() ? value : undefined);
      } else if (type === "data") {
        setByPath(payload.values, path, value.replace(/\s+/g, "") || undefined);
      } else {
        setByPath(payload.values, path, value === "" ? undefined : value);
      }
      markChanged();
      return;
    }
    if (target.matches("[data-payload-meta]")) {
      var pUid = target.getAttribute("data-uid");
      var payload2 = payloadByUid(pUid);
      if (!payload2) return;
      var pKey = target.getAttribute("data-payload-meta");
      payload2[pKey] = target.value;
      if (pKey === "name") {
        var cardName = $('[data-payload-card="' + CSS.escape(pUid) + '"] .payload-name');
        if (cardName) cardName.textContent = target.value || "未命名载荷";
        renderSidebar();
      }
      markChanged();
      return;
    }
    if (target.matches("[data-custom-raw]")) {
      var payload3 = payloadByUid(target.getAttribute("data-uid"));
      if (!payload3) return;
      payload3.rawText = target.value;
      try {
        var parsed = JSON.parse(target.value || "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          payload3.raw = parsed;
          delete payload3.rawText;
        }
      } catch (e) { /* keep raw text while typing */ }
      markChanged();
      return;
    }
    if (target.matches("[data-library-search]")) {
      state.library.query = target.value;
      state.library.limit = 60;
      updateLibraryFilterSummary();
      renderLibraryGrid();
      return;
    }
    if (target.matches("[data-field-filter]")) {
      var filterUid = target.getAttribute("data-field-filter");
      state.filters[filterUid] = target.value;
      // Re-render only the payload body is complex; keep the filter text while
      // re-rendering the full card is acceptable after a short debounce.
      clearTimeout(target._filterTimer);
      target._filterTimer = setTimeout(function () {
        renderMain();
        var input = $('[data-field-filter="' + CSS.escape(filterUid) + '"]');
        if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
      }, 180);
      return;
    }
    if (target.matches("[data-share-cert-pem], [data-share-cert-chain], [data-share-private-key]")) {
      if (!state.share) state.share = { certPem: "", certChain: "", includeKey: false, privateKeyPem: "" };
      if (target.matches("[data-share-cert-pem]")) state.share.certPem = target.value;
      else if (target.matches("[data-share-cert-chain]")) state.share.certChain = target.value;
      else state.share.privateKeyPem = target.value;
      var certNote = $("[data-share-cert-note]");
      if (certNote) certNote.hidden = String(state.share.certPem || "").trim().length > 0;
      var keyNote = $("[data-share-key-note]");
      if (keyNote) keyNote.hidden = String(state.share.privateKeyPem || "").trim().length > 0 || String(state.share.certPem || "").trim().length === 0;
      var keyCertNote = $("[data-share-key-cert-note]");
      if (keyCertNote) keyCertNote.hidden = String(state.share.certPem || "").trim().length > 0;
      updateShareUrl();
      return;
    }
    if (target.matches("[data-sign-paste]")) {
      if (!state.sign) return;
      var pasteKind = target.getAttribute("data-sign-paste");
      if (pasteKind === "cert") { state.sign.pemCert = target.value; state.sign.certificatePem = target.value; }
      if (pasteKind === "key") state.sign.pemKey = target.value;
      if (pasteKind === "chain") { state.sign.pemChain = target.value; state.sign.certificateChain = target.value; }
      state.sign.creds = null;
      state.sign.privateKeyPem = "";
      state.sign.error = "";
      return;
    }
    if (target.matches("[data-sign-password]")) {
      if (!state.sign) return;
      if (target.getAttribute("data-sign-password") === "p12") state.sign.password = target.value;
      else state.sign.keyPassword = target.value;
      state.sign.creds = null;
      state.sign.error = "";
      return;
    }
  }

  function rerenderForConditions(uid, path) {
    renderMain();
    if (!path) return;
    requestAnimationFrame(function () {
      var target = document.querySelector('[data-field-path="' + pathAttr(path) + '"]');
      if (target) {
        try { target.focus(); } catch (e) { /* ignore */ }
      }
    });
  }

  function removalPayloads() {
    return state.profile.payloads.filter(function (payload) {
      return payload.type === "com.apple.profileRemovalPassword";
    });
  }

  function syncRemovalProtection() {
    var active = removalPayloads().some(function (payload) {
      return payload.enabled !== false;
    });
    state.profile.meta.removalDisallowed = active;
    return active;
  }

  function setRemovalProtection(enabled) {
    var list = removalPayloads();
    var added = null;
    if (enabled) {
      if (!list.length) {
        var schema = INDEX.byId["profileremovalpassword"] || LIB.find(function (item) {
          return item.payloadType === "com.apple.profileRemovalPassword";
        });
        if (!schema) return null;
        var payload = Profile.newPayload(schema);
        state.profile.payloads.push(payload);
        state.selectedUid = payload.uid;
        state.showValidation = false;
        list = [payload];
        added = payload;
      } else {
        list.forEach(function (payload) { payload.enabled = true; });
      }
    } else {
      list.forEach(function (payload) { payload.enabled = false; });
    }
    state.profile.meta.removalDisallowed = !!enabled;
    return added;
  }

  function handleChange(event) {
    var target = event.target;
    if (target.matches("[data-share-key]")) {
      if (!state.share) state.share = { certPem: "", certChain: "", includeKey: false, privateKeyPem: "" };
      state.share.includeKey = target.checked;
      refreshShareModal();
      return;
    }
    if (target.matches("[data-share-download], [data-share-sign], [data-share-certificate]")) {
      refreshShareModal();
      return;
    }
    if (target.matches("[data-library-filter]")) {
      updateLibraryFilter(target.getAttribute("data-library-filter"), target.value);
      return;
    }
    if (target.matches("[data-meta]")) {
      var key = target.getAttribute("data-meta");
      if (key === "removalDisallowed") {
        var addedRemoval = setRemovalProtection(target.checked);
        markChanged();
        renderMain(addedRemoval ? { scrollToUid: addedRemoval.uid } : {});
        renderSidebar();
        if (addedRemoval) toast("已添加移除密码载荷，请填写密码", "warning");
        return;
      }
      state.profile.meta[key] = target.value;
      markChanged();
      return;
    }
    if (target.matches("[data-field-path]")) {
      var uid = target.getAttribute("data-uid");
      var payload = payloadByUid(uid);
      if (!payload) return;
      var path = decodePath(target.getAttribute("data-field-path"));
      var type = target.getAttribute("data-field-type");
      if (type === "boolean") {
        setByPath(payload.values, path, target.checked);
      } else if (type === "select") {
        var raw = target.value;
        var field = findFieldByPath(schemaFor(payload).fields, path);
        var value = raw;
        if (field && field.type === "integer") value = raw === "" ? undefined : parseInt(raw, 10);
        else if (field && field.type === "number") value = raw === "" ? undefined : Number(raw);
        setByPath(payload.values, path, value);
      } else {
        return;
      }
      markChanged();
      rerenderForConditions(uid, path);
      return;
    }
    if (target.matches("[data-preset-select]")) {
      var pUid = target.getAttribute("data-uid");
      var presetId = target.value;
      target.value = "";
      if (presetId) applyPreset(pUid, presetId);
      return;
    }
    if (target.matches("[data-data-file]")) {
      var file = target.files && target.files[0];
      if (!file) return;
      var dataUid = target.getAttribute("data-uid");
      var dataPayload = payloadByUid(dataUid);
      if (!dataPayload) return;
      var dataPath = decodePath(target.getAttribute("data-path"));
      var convertPem = target.getAttribute("data-convert-pem") === "true";
      var reader = new FileReader();
      reader.onload = function () {
        var bytes = new Uint8Array(reader.result);
        var base64 = Plist.bytesToBase64(bytes);
        if (convertPem) {
          var text = new TextDecoder().decode(bytes);
          if (/-----BEGIN CERTIFICATE-----/.test(text)) {
            var pemDer = Signer.pemToDer(text);
            if (pemDer) base64 = pemDer;
          }
        }
        setByPath(dataPayload.values, dataPath, base64);
        var editor = target.closest(".data-editor");
        if (editor) {
          var textarea = editor.querySelector("textarea[data-field-type='data']");
          if (textarea) textarea.value = base64;
          var status = editor.querySelector("[data-data-status]");
          if (status) status.innerHTML = '<span class="ok">已加载 ' + formatBytes(base64Size(base64)) + " · " + base64.length + " 字符 Base64</span>";
        }
        markChanged();
        toast("已加载 " + file.name + "（" + formatBytes(file.size) + "）", "success");
      };
      reader.onerror = function () { toast("读取文件失败", "error"); };
      reader.readAsArrayBuffer(file);
      target.value = "";
      return;
    }
    if (target.matches("[data-sign-file]")) {
      var signFile = target.files && target.files[0];
      if (signFile) handleSignFile(target.getAttribute("data-sign-file"), signFile);
      return;
    }
  }

  function handleFocusIn(event) {
    if (!state.docs.open) return;
    var target = event.target;
    if (!target.matches("[data-field-path]")) return;
    var uid = target.getAttribute("data-uid");
    var path = decodePath(target.getAttribute("data-field-path"));
    if (state.docs.uid !== uid || pathKey(state.docs.path) !== pathKey(path)) {
      state.docs.uid = uid;
      state.docs.path = path;
      renderDocs();
    }
  }

  function handleDragStart(event) {
    var handle = event.target.closest("[data-drag-handle]");
    if (!handle) return;
    state.dragUid = handle.getAttribute("data-uid");
    event.dataTransfer.effectAllowed = "move";
    try { event.dataTransfer.setData("text/plain", state.dragUid); } catch (e) { /* ignore */ }
    var card = handle.closest("[data-payload-card]");
    if (card) card.classList.add("dragging");
  }

  function handleDragOver(event) {
    var signZone = event.target.closest("[data-sign-drop]");
    if (signZone && state.sign) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      signZone.classList.add("dragover");
      return;
    }
    var card = event.target.closest("[data-payload-card]");
    if (!card || !state.dragUid) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    $$(".payload-card.drag-over").forEach(function (c) { if (c !== card) c.classList.remove("drag-over"); });
    card.classList.add("drag-over");
  }

  function handleDrop(event) {
    var signZone = event.target.closest("[data-sign-drop]");
    if (signZone && state.sign) {
      event.preventDefault();
      event.stopPropagation();
      signZone.classList.remove("dragover");
      var dropped = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (dropped) handleSignFile(signZone.getAttribute("data-sign-drop"), dropped);
      return;
    }
    var card = event.target.closest("[data-payload-card]");
    if (!card || !state.dragUid) return;
    event.preventDefault();
    var targetUid = card.getAttribute("data-payload-card");
    var from = state.profile.payloads.findIndex(function (p) { return p.uid === state.dragUid; });
    var to = state.profile.payloads.findIndex(function (p) { return p.uid === targetUid; });
    if (from !== -1 && to !== -1 && from !== to) {
      var moved = state.profile.payloads.splice(from, 1)[0];
      state.profile.payloads.splice(to, 0, moved);
      state.selectedUid = moved.uid;
      markChanged();
      renderMain();
      saveDraft();
      toast("载荷顺序已更新", "success");
    }
    cleanupDrag();
  }

  function cleanupDrag() {
    state.dragUid = null;
    $$(".payload-card.dragging, .payload-card.drag-over").forEach(function (c) {
      c.classList.remove("dragging", "drag-over");
    });
    $$("[data-sign-drop].dragover").forEach(function (zone) { zone.classList.remove("dragover"); });
  }

  function handleKeydown(event) {
    var mod = event.metaKey || event.ctrlKey;
    if (event.key === "Tab") {
      var modal = $("#modal-root .modal");
      if (modal) {
        var focusable = Array.prototype.slice.call(modal.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        )).filter(function (el) { return el.offsetParent !== null; });
        if (focusable.length) {
          var first = focusable[0];
          var last = focusable[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }
    if (event.key === "Escape") {
      if ($("#modal-root") && $("#modal-root").children.length) { closeModal(); return; }
      if (state.docs.open) { state.docs.open = false; renderDocs(); return; }
      if (document.body.classList.contains("sidebar-open")) { document.body.classList.remove("sidebar-open"); return; }
    }
    if (mod && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openLibrary();
      return;
    }
    if (mod && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (event.shiftKey) openSign();
      else openPreview();
      return;
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Init                                                                    */
  /* ----------------------------------------------------------------------- */

  function hydrateStaticIcons() {
    $$("[data-icon]").forEach(function (el) {
      el.innerHTML = icon(el.getAttribute("data-icon"));
    });
  }

  function bindEvents() {
    document.addEventListener("click", handleClick);
    document.addEventListener("input", handleInput);
    document.addEventListener("change", handleChange);
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("keydown", handleKeydown);
    document.addEventListener("dragstart", handleDragStart);
    document.addEventListener("dragover", handleDragOver);
    document.addEventListener("dragleave", function (event) {
      var zone = event.target.closest("[data-sign-drop]");
      if (zone) zone.classList.remove("dragover");
    });
    document.addEventListener("drop", handleDrop);
    document.addEventListener("dragend", cleanupDrag);
    var importInput = $("#import-file");
    if (importInput) importInput.addEventListener("change", function () {
      if (importInput.files && importInput.files[0]) handleImportFile(importInput.files[0]);
    });
    var app = $("#app");
    if (app) {
      app.addEventListener("dragover", function (event) {
        if (event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types || [], "Files") !== -1) {
          event.preventDefault();
        }
      });
      app.addEventListener("drop", function (event) {
        if (!event.dataTransfer || !event.dataTransfer.files || !event.dataTransfer.files.length) return;
        var file = event.dataTransfer.files[0];
        if (/\.(mobileconfig|plist|xml)$/i.test(file.name)) {
          event.preventDefault();
          handleImportFile(file);
        }
      });
    }
    window.addEventListener("beforeunload", function () {
      if (state.saveTimer) saveDraft();
    });
  }

  function init() {
    initTheme();
    hydrateStaticIcons();
    var draft = loadDraft();
    state.profile = normalizeProfile(draft ? draft.profile : Profile.newProfile());
    state.selectedUid = draft && draft.selectedUid ? draft.selectedUid : (state.profile.payloads[0] ? state.profile.payloads[0].uid : null);
    if (!payloadByUid(state.selectedUid)) state.selectedUid = state.profile.payloads.length ? state.profile.payloads[0].uid : null;
    if (draft && draft.savedAt) {
      state.lastSaved = new Date(draft.savedAt);
      setSaveStatus("saved", "已保存 " + formatTime(state.lastSaved));
    } else {
      setSaveStatus("saved", "本地草稿");
    }
    bindEvents();
    if (!applyUrlConfig()) renderMain();
    // No welcome toast: keep first load quiet.
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
