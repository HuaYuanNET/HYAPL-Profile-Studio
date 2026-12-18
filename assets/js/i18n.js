/* Lightweight UI localizer. Source strings are Chinese; translations are in i18n-data.js. */
(function () {
  "use strict";

  var LANGUAGE_STORAGE_KEY = "hyapl-profile-studio:language:v1";
  var BUILD_COMMENT_SOURCE = "基于 HYAPL Profile Studio 构建(https://github.com/HuaYuanNET/HYAPL-Profile-Studio)";
  var LANGUAGES = [
    { code: "zh", label: "中文", htmlLang: "zh-CN", dir: "ltr" },
    { code: "en", label: "English", htmlLang: "en", dir: "ltr" },
    { code: "fr", label: "Français", htmlLang: "fr", dir: "ltr" },
    { code: "ru", label: "Русский", htmlLang: "ru", dir: "ltr" },
    { code: "es", label: "Español", htmlLang: "es", dir: "ltr" },
    { code: "ar", label: "العربية", htmlLang: "ar", dir: "rtl" }
  ];
  var dictionaries = window.I18N_DATA || {};
  var textSources = new WeakMap();
  var attributeSources = new WeakMap();
  var valueSources = new WeakMap();
  var numericRules = {};
  var patternRules = {};
  var current = "zh";
  var titleSource = document.title;
  var translating = false;

  function trim(value) {
    return String(value == null ? "" : value).trim();
  }

  function buildNumericRules() {
    Object.keys(dictionaries).forEach(function (locale) {
      var map = dictionaries[locale] || {};
      numericRules[locale] = Object.keys(map).filter(function (key) {
        return /\d/.test(key) && !/\{\d+\}/.test(key);
      }).sort(function (a, b) { return b.length - a.length; }).map(function (key) {
        var escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\d[\d,]*/g, "(\\d[\\d,]*)");
        return { re: new RegExp("^" + escaped + "$"), translation: map[key] };
      });
    });
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function buildPatternRules() {
    Object.keys(dictionaries).forEach(function (locale) {
      var map = dictionaries[locale] || {};
      patternRules[locale] = Object.keys(map).filter(function (key) {
        return /\{\d+\}/.test(key);
      }).sort(function (a, b) { return b.length - a.length; }).map(function (key) {
        var groups = [];
        var source = key.split(/(\{\d+\})/).map(function (part) {
          var match = part.match(/^\{(\d+)\}$/);
          if (match) {
            groups.push(Number(match[1]));
            return "(.+?)";
          }
          return escapeRegExp(part);
        }).join("");
        return {
          re: new RegExp("^" + source + "$"),
          groups: groups,
          translation: map[key]
        };
      });
    });
  }

  function translateRaw(source) {
    var value = String(source == null ? "" : source);
    var key = trim(value);
    if (!key || current === "zh") return value;
    var map = dictionaries[current] || {};
    var dynamicPrefixes = {
      en: [["已添加 ", "Added: "], ["已保存 ", "Saved "], ["已导出 ", "Exported: "], ["已下载 ", "Downloaded: "], ["已删除 ", "Deleted: "], ["已复制 ", "Copied: "], ["已加载 ", "Loaded: "]],
      fr: [["已添加 ", "Ajouté : "], ["已保存 ", "Enregistré "], ["已导出 ", "Exporté : "], ["已下载 ", "Téléchargé : "], ["已删除 ", "Supprimé : "], ["已复制 ", "Copié : "], ["已加载 ", "Chargé : "]],
      ru: [["已添加 ", "Добавлено: "], ["已保存 ", "Сохранено "], ["已导出 ", "Экспортировано: "], ["已下载 ", "Скачано: "], ["已删除 ", "Удалено: "], ["已复制 ", "Скопировано: "], ["已加载 ", "Загружено: "]],
      es: [["已添加 ", "Añadido: "], ["已保存 ", "Guardado "], ["已导出 ", "Exportado: "], ["已下载 ", "Descargado: "], ["已删除 ", "Eliminado: "], ["已复制 ", "Copiado: "], ["已加载 ", "Cargado: "]],
      ar: [["已添加 ", "تمت الإضافة: "], ["已保存 ", "تم الحفظ "], ["已导出 ", "تم التصدير: "], ["已下载 ", "تم التنزيل: "], ["已删除 ", "تم الحذف: "], ["已复制 ", "تم النسخ: "], ["已加载 ", "تم التحميل: "]]
    };
    var prefixed = (dynamicPrefixes[current] || []).find(function (pair) { return key.indexOf(pair[0]) === 0; });
    if (prefixed) return value.replace(key, prefixed[1] + key.slice(prefixed[0].length));
    var translated = map[key];
    if (translated == null) {
      var patterns = patternRules[current] || [];
      for (var j = 0; j < patterns.length; j += 1) {
        var patternMatch = key.match(patterns[j].re);
        if (!patternMatch) continue;
        var rendered = patterns[j].translation;
        for (var g = 0; g < patterns[j].groups.length; g += 1) {
          var captured = translateRaw(patternMatch[g + 1]);
          rendered = rendered.split("{" + patterns[j].groups[g] + "}").join(captured);
        }
        translated = rendered;
        break;
      }
    }
    if (translated == null) {
      var rules = numericRules[current] || [];
      for (var i = 0; i < rules.length; i += 1) {
        var match = key.match(rules[i].re);
        if (!match) continue;
        translated = rules[i].translation;
        for (var n = 1; n < match.length; n += 1) {
          var number = match[n];
          translated = translated.replace(/\d[\d,]*/, number);
        }
        break;
      }
    }
    if (translated == null) return value;
    return value.replace(key, translated);
  }

  function translateTextNode(node) {
    var original = textSources.has(node) ? textSources.get(node) : node.nodeValue;
    if (!textSources.has(node)) textSources.set(node, original);
    var next = current === "zh" ? original : translateRaw(original);
    if (next !== node.nodeValue) node.nodeValue = next;
  }

  function translateAttribute(element, name) {
    var sources = attributeSources.get(element) || {};
    if (!(name in sources)) sources[name] = element.getAttribute(name) || "";
    attributeSources.set(element, sources);
    var next = current === "zh" ? sources[name] : translateRaw(sources[name]);
    if (element.getAttribute(name) !== next) element.setAttribute(name, next);
  }

  function translateControl(element) {
    if (!element.matches("[data-i18n-value]") || element.dataset.i18nDirty === "1") return;
    var original = valueSources.has(element) ? valueSources.get(element) : element.value;
    if (!valueSources.has(element)) valueSources.set(element, original);
    var next = current === "zh" ? original : translateRaw(original);
    if (element.value !== next) element.value = next;
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      var parent = root.parentElement;
      if (parent && !parent.closest("script,style,textarea,pre,code,[data-i18n-skip]")) translateTextNode(root);
      return;
    }
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var parent = node.parentElement;
      if (!parent || parent.closest("script,style,textarea,pre,code,[data-i18n-skip]")) return;
      translateTextNode(node);
    });
    var controls = root.querySelectorAll ? root.querySelectorAll("[data-i18n-value]") : [];
    controls.forEach(translateControl);
    var elements = root.querySelectorAll ? root.querySelectorAll("[placeholder],[title],[aria-label]") : [];
    elements.forEach(function (element) {
      ["placeholder", "title", "aria-label"].forEach(function (name) {
        if (element.hasAttribute(name)) translateAttribute(element, name);
      });
    });
  }


  function setLanguage(code) {
    var language = LANGUAGES.find(function (item) { return item.code === code; }) || LANGUAGES[0];
    current = language.code;
    try { localStorage.setItem(LANGUAGE_STORAGE_KEY, current); } catch (e) {}
    document.documentElement.lang = language.htmlLang;
    document.documentElement.dir = language.dir;
    var select = document.getElementById("language-select");
    if (select) select.value = current;
    window.PROFILE_BUILD_COMMENT = current === "zh" ? BUILD_COMMENT_SOURCE : translateRaw(BUILD_COMMENT_SOURCE);
    window.PROFILE_DEFAULT_NAME = translateRaw("未命名配置描述文件");
    translating = true;
    walk(document.body);
    translating = false;
    applyDocumentText();
  }

  function applyDocumentText() {
    if (current === "zh") return;
    var title = "HYAPL Profile Studio · Apple 配置描述文件编辑器";
    document.title = current === "zh" ? titleSource : translateRaw(titleSource);
    var meta = document.querySelector('meta[name="description"]');
    if (meta && meta.getAttribute("data-i18n-source") === null) {
      meta.setAttribute("data-i18n-source", meta.getAttribute("content") || "");
    }
    if (meta && meta.getAttribute("data-i18n-source")) {
      meta.setAttribute("content", current === "zh" ? meta.getAttribute("data-i18n-source") : translateRaw(meta.getAttribute("data-i18n-source")));
    }
  }

  function initialLanguage() {
    var stored = "";
    try { stored = localStorage.getItem(LANGUAGE_STORAGE_KEY) || ""; } catch (e) {}
    if (LANGUAGES.some(function (item) { return item.code === stored; })) return stored;
    var browser = (navigator.language || "zh").slice(0, 2).toLowerCase();
    return LANGUAGES.some(function (item) { return item.code === browser; }) ? browser : "zh";
  }

  buildNumericRules();
  buildPatternRules();
  window.I18N = {
    languages: LANGUAGES,
    t: translateRaw,
    get language() { return current; },
    setLanguage: setLanguage
  };

  var observer = new MutationObserver(function (records) {
    if (translating) return;
    for (var i = 0; i < records.length; i += 1) {
      if (records[i].type === "characterData") {
        var parent = records[i].target.parentElement;
        if (parent && !parent.closest("script,style,textarea,pre,code,[data-i18n-skip]")) translateTextNode(records[i].target);
      } else {
        records[i].addedNodes.forEach(function (node) { walk(node); });
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  document.addEventListener("input", function (event) {
    var control = event.target;
    if (!control || !control.matches || !control.matches("[data-i18n-value]")) return;
    valueSources.set(control, control.value);
    control.dataset.i18nDirty = "1";
  });

  var select = document.getElementById("language-select");
  if (select) {
    select.addEventListener("change", function () { setLanguage(select.value); });
  }
  setLanguage(initialLanguage());
})();
