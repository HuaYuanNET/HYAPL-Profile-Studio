/*
 * Profile — profile state, validation, plist building and import/export.
 * Requires Plist (loaded before this file in the browser; required in Node).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./plist.js"));
  } else {
    root.Profile = factory(root.Plist);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Plist) {
  "use strict";

  function localizeText(value, fallback) {
    if (!value) return fallback || value || "";
    if (!window.I18N || window.I18N.language === "zh") return value;
    var translated = window.I18N.t(value);
    if (translated !== value) return translated;
    return /[\u4e00-\u9fff]/.test(value) ? (fallback || value) : value;
  }

  var COMMON_PAYLOAD_KEYS = [
    "PayloadType",
    "PayloadVersion",
    "PayloadUUID",
    "PayloadIdentifier",
    "PayloadDisplayName",
    "PayloadDescription",
    "PayloadOrganization",
  ];

  var COMMON_ROOT_KEYS = [
    "PayloadType",
    "PayloadVersion",
    "PayloadUUID",
    "PayloadIdentifier",
    "PayloadDisplayName",
    "PayloadDescription",
    "PayloadOrganization",
    "PayloadRemovalDisallowed",
    "PayloadExpirationDate",
    "PayloadContent",
  ];

  function clone(value) {
    if (value === null || typeof value !== "object") return value;
    if (value instanceof Date) return new Date(value.getTime());
    if (value instanceof Uint8Array) return new Uint8Array(value);
    if (Array.isArray(value)) return value.map(clone);
    var out = {};
    Object.keys(value).forEach(function (key) { out[key] = clone(value[key]); });
    return out;
  }

  function uuid() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    var bytes = new Uint8Array(16);
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(bytes, function (b) {
      return b.toString(16).padStart(2, "0");
    }).join("");
    return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
  }

  function slugify(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
  }

  function nowStamp() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, "0"); }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  function newProfile() {
    return {
      schemaVersion: 1,
      meta: {
        name: window.PROFILE_DEFAULT_NAME || "未命名配置描述文件",
        identifier: "com.example.profile",
        organization: "",
        description: "",
        uuid: uuid(),
        removalDisallowed: false,
        expirationDate: "",
        extra: {},
      },
      payloads: [],
      updatedAt: new Date().toISOString(),
    };
  }

  function newPayload(schema, preset) {
    if (!schema) throw new Error("Unknown payload schema");
    var localize = function (value, fallback) {
      if (!window.I18N || window.I18N.language === "zh") return value;
      var translated = window.I18N.t(value);
      if (translated !== value) return translated;
      return /[\u4e00-\u9fff]/.test(value) ? (fallback || value) : value;
    };
    var p = {
      uid: uuid(),
      schemaId: schema.id,
      type: schema.kind === "preference" ? "com.apple.ManagedClient.preferences" : schema.payloadType,
      domain: schema.domain || "",
      name: localize(schema.name, schema.officialName || schema.payloadType),
      uuid: uuid(),
      identifier: "",
      description: "",
      values: {},
      extra: {},
      custom: false,
      enabled: true,
    };
    if (preset) {
      p.name = localize(preset.name || schema.name, schema.officialName || schema.payloadType);
      p.values = clone(preset.values || {});
      if (preset.description) p.description = localize(preset.description, schema.summary || "");
    }
    return p;
  }

  function newCustomPayload(type, name, raw) {
    return {
      uid: uuid(),
      schemaId: "__custom__",
      type: type || "com.example.custom",
      name: window.I18N ? window.I18N.t(name || "自定义载荷") : (name || "自定义载荷"),
      uuid: uuid(),
      identifier: "",
      description: "",
      values: {},
      extra: {},
      custom: true,
      enabled: true,
      raw: raw || {},
    };
  }

  function libraryIndex(library) {
    var byId = {};
    var byType = {};
    var byDomain = {};
    (library || []).forEach(function (schema) {
      byId[schema.id] = schema;
      if (schema.payloadType) {
        if (!byType[schema.payloadType]) byType[schema.payloadType] = [];
        byType[schema.payloadType].push(schema);
      }
      if (schema.domain) byDomain[schema.domain] = schema;
    });
    return { byId: byId, byType: byType, byDomain: byDomain };
  }

  function schemaFor(payload, index) {
    if (payload.domain && index.byDomain && index.byDomain[payload.domain]) return index.byDomain[payload.domain];
    return index.byId[payload.schemaId] || (index.byType[payload.type] || [])[0] || null;
  }

  function payloadIdentifier(profile, payload) {
    if (payload.identifier) return payload.identifier;
    var suffix = (payload.uuid || payload.uid || "").replace(/-/g, "").slice(0, 8);
    var base = profile.meta.identifier || "com.example.profile";
    return base + "." + (payload.schemaId === "__custom__" ? slugify(payload.type) || "custom" : payload.schemaId) + "." + suffix;
  }

  function fieldMap(fields) {
    var map = {};
    (fields || []).forEach(function (field) { map[field.key] = field; });
    return map;
  }

  function targetValue(values, path) {
    if (!values || typeof values !== "object") return undefined;
    if (Object.prototype.hasOwnProperty.call(values, path)) return values[path];
    var parts = String(path).split(".");
    var current = values;
    for (var i = 0; i < parts.length; i++) {
      if (current === null || current === undefined) return undefined;
      current = current[parts[i]];
    }
    return current;
  }

  function scalarEqual(a, b) {
    if (a === b) return true;
    if (a === null || a === undefined || b === null || b === undefined) return false;
    return String(a) === String(b);
  }

  function matchTarget(condition, values) {
    // Manifest selector fields are not part of the exported payload; a
    // condition that depends on them cannot be evaluated in this editor.
    if (/^PFC_/.test(String(condition.target || ""))) return false;
    var actual = targetValue(values, condition.target);
    var valuesList = condition.values || [];
    switch (condition.op) {
      case "in":
        return valuesList.some(function (v) { return scalarEqual(actual, v); });
      case "notIn":
        return !valuesList.some(function (v) { return scalarEqual(actual, v); });
      case "containsAny":
        if (Array.isArray(actual)) return valuesList.some(function (v) { return actual.some(function (a) { return scalarEqual(a, v); }); });
        if (typeof actual === "string") return valuesList.some(function (v) { return actual.indexOf(String(v)) !== -1; });
        return false;
      case "notContainsAny":
        if (Array.isArray(actual)) return !valuesList.some(function (v) { return actual.some(function (a) { return scalarEqual(a, v); }); });
        if (typeof actual === "string") return !valuesList.some(function (v) { return actual.indexOf(String(v)) !== -1; });
        return true;
      case "present":
        return actual !== undefined && actual !== null;
      case "absent":
        return actual === undefined || actual === null;
      case "empty":
        return actual === undefined || actual === null || actual === "" || (Array.isArray(actual) && !actual.length) ||
          (typeof actual === "object" && !Array.isArray(actual) && !Object.keys(actual).length);
      case "notEmpty":
        return !(actual === undefined || actual === null || actual === "" || (Array.isArray(actual) && !actual.length) ||
          (typeof actual === "object" && !Array.isArray(actual) && !Object.keys(actual).length));
      case "always":
        return true;
      case "never":
        return false;
      default:
        return true;
    }
  }

  function conditionsMatch(groups, values) {
    if (!groups || !groups.length) return false;
    return groups.some(function (group) {
      return (group.targets || []).every(function (target) { return matchTarget(target, values); });
    });
  }

  function fieldExcluded(field, values) {
    return conditionsMatch(field && field.excludeConditions, values);
  }

  function fieldRequired(field, values) {
    if (!field) return false;
    if (field.required) return true;
    if (!field.conditions || !field.conditions.length) return false;
    return field.conditions.some(function (group) {
      return group.require === "always" && (group.targets || []).every(function (target) { return matchTarget(target, values); });
    });
  }

  function buildScalar(field, value) {
    if (value === null || value === undefined) return undefined;
    var type = field.type;
    if (type === "data") {
      if (Plist.isData(value)) return value;
      if (typeof value !== "string" || !value.trim()) return undefined;
      return Plist.data(value);
    }
    if (type === "date") {
      if (Plist.isDate(value)) return value;
      if (!value) return undefined;
      var dateValue = String(value);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) dateValue += "T00:00:00Z";
      return Plist.date(dateValue);
    }
    if (type === "integer" || type === "number") {
      if (value === "") return undefined;
      var num = Number(value);
      return isFinite(num) ? num : value;
    }
    if (type === "boolean") {
      if (typeof value === "boolean") return value;
      if (value === "true") return true;
      if (value === "false") return false;
      return undefined;
    }
    if (type === "string") {
      if (value === "") return undefined;
      return String(value);
    }
    if (type === "raw") {
      if (typeof value !== "string") return clone(value);
      var trimmed = value.trim();
      if (!trimmed) return undefined;
      if (trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") {
        try { return JSON.parse(trimmed); } catch (e) { return trimmed; }
      }
      return value;
    }
    return clone(value);
  }

  function buildValue(field, value) {
    if (value === null || value === undefined) return undefined;
    if (field.type === "object") {
      if (typeof value !== "object" || Array.isArray(value)) return undefined;
      var fields = fieldMap(field.fields);
      var out = {};
      Object.keys(value).forEach(function (key) {
        var child = fields[key];
        var built = child ? buildValue(child, value[key]) : clone(value[key]);
        if (built !== undefined) out[key] = built;
      });
      return Object.keys(out).length ? out : undefined;
    }
    if (field.type === "array") {
      if (typeof value === "string") {
        try { value = JSON.parse(value); } catch (e) { return undefined; }
      }
      if (!Array.isArray(value)) return undefined;
      var itemField = field.items || { type: "raw" };
      var items = value.map(function (item) {
        return buildValue(itemField, item);
      }).filter(function (item) { return item !== undefined; });
      return items;
    }
    return buildScalar(field, value);
  }

  function buildValues(fields, values) {
    var map = fieldMap(fields);
    var out = {};
    Object.keys(values || {}).forEach(function (key) {
      var field = map[key];
      if (field && fieldExcluded(field, values)) return;
      if (!field) {
        var unknown = clone(values[key]);
        if (unknown !== undefined && unknown !== "") out[key] = unknown;
        return;
      }
      var built = buildValue(field, values[key]);
      if (built !== undefined) out[key] = built;
    });
    return out;
  }

  function build(profile, index) {
    index = index || libraryIndex([]);
    var meta = profile.meta || {};
    var profileUUID = meta.uuid || uuid();
    var root = {
      PayloadType: "Configuration",
      PayloadVersion: 1,
      PayloadUUID: profileUUID,
      PayloadIdentifier: meta.identifier || "com.example.profile",
      PayloadDisplayName: meta.name || "Untitled Profile",
    };
    if (meta.organization) root.PayloadOrganization = meta.organization;
    if (meta.description) root.PayloadDescription = meta.description;
    if (meta.removalDisallowed) root.PayloadRemovalDisallowed = true;
    if (meta.expirationDate) {
      var expiry = String(meta.expirationDate);
      if (/^\d{4}-\d{2}-\d{2}$/.test(expiry)) expiry += "T00:00:00Z";
      root.PayloadExpirationDate = Plist.date(expiry);
    }
    var payloadContent = [];
    (profile.payloads || []).filter(function (p) { return p.enabled !== false; }).forEach(function (payload) {
      var schema = schemaFor(payload, index);
      var common = {
        PayloadType: payload.type || (schema && schema.payloadType) || "",
        PayloadVersion: 1,
        PayloadUUID: payload.uuid || uuid(),
        PayloadIdentifier: payloadIdentifier(profile, payload),
        PayloadDisplayName: payload.name || (schema && schema.name) || "Payload",
      };
      if (payload.description) common.PayloadDescription = payload.description;
      if (payload.organization) common.PayloadOrganization = payload.organization;
      var body = {};
      if (payload.custom) {
        var rawBody = payload.raw || {};
        if (typeof payload.rawText === "string" && payload.rawText.trim()) {
          try { rawBody = JSON.parse(payload.rawText); } catch (e) { rawBody = {}; }
        }
        body = clone(rawBody);
      } else if (schema) {
        var values = buildValues(schema.fields || [], payload.values || {});
        if (schema.kind === "preference") {
          var domain = payload.domain || schema.domain;
          body.PayloadContent = {};
          body.PayloadContent[domain] = {
            Forced: [{ mcx_preference_settings: values }]
          };
        } else {
          body = values;
        }
      }
      var extra = clone(payload.extra || {});
      Object.keys(extra).forEach(function (key) {
        if (COMMON_PAYLOAD_KEYS.indexOf(key) !== -1) delete extra[key];
      });
      payloadContent.push(Object.assign(extra, body, common));
    });
    root.PayloadContent = payloadContent;
    Object.keys(meta.extra || {}).forEach(function (key) {
      if (COMMON_ROOT_KEYS.indexOf(key) === -1 && root[key] === undefined) {
        root[key] = clone(meta.extra[key]);
      }
    });
    return root;
  }

  var BUILD_COMMENT = "基于 HYAPL Profile Studio 构建(https://github.com/HuaYuanNET/HYAPL-Profile-Studio)";

  function xmlComment(text) {
    return "<!-- " + String(text).replace(/--/g, "- -") + " -->";
  }

  function toXML(profile, index) {
    var xml = Plist.serialize(build(profile, index));
    var comment = window.PROFILE_BUILD_COMMENT || BUILD_COMMENT;
    return xml.replace('<plist version="1.0">', xmlComment(comment) + '\n<plist version="1.0">');
  }

  function hasValue(value) {
    if (value === null || value === undefined) return false;
    if (typeof value === "string") return value.trim() !== "";
    if (Array.isArray(value)) return value.length > 0;
    return true;
  }

  function validateValue(field, value, path, payloadUid, issues, labels, required) {
    var label = (labels && labels[field.key]) || field.label || field.key;
    if (!hasValue(value)) {
      if (required === undefined ? field.required : required) {
        issues.push({
          level: "error",
          payloadUid: payloadUid,
          path: path,
          message: "必填项「" + label + "」尚未填写",
        });
      }
      return;
    }
    if (field.type === "data") {
      try {
        Plist.base64ToBytes(value);
      } catch (e) {
        issues.push({
          level: "error",
          payloadUid: payloadUid,
          path: path,
          message: "「" + label + "」不是有效的 Base64 数据",
        });
      }
    }
    if (field.type === "integer" || field.type === "number") {
      var num = Number(value);
      if (!isFinite(num)) {
        issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」必须是数字" });
      } else {
        if (field.min !== undefined && num < field.min) {
          issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」不能小于 " + field.min });
        }
        if (field.max !== undefined && num > field.max) {
          issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」不能大于 " + field.max });
        }
      }
      if (field.type === "integer" && isFinite(num) && !Number.isInteger(num)) {
        issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」必须是整数" });
      }
    }
    if (field.allowed && field.allowed.length) {
      var match = field.allowed.some(function (allowed) { return String(allowed) === String(value); });
      if (!match) {
        issues.push({
          level: "error",
          payloadUid: payloadUid,
          path: path,
          message: "「" + label + "」的值不在 Apple 允许的范围内：" + field.allowed.join(", "),
        });
      }
    }
    if ((field.type === "raw" || field.type === "array") && typeof value === "string" && /^\s*[\[{]/.test(value)) {
      try {
        JSON.parse(value);
      } catch (e) {
        issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」不是有效的 JSON" });
      }
    }
    if (field.pattern && typeof value === "string") {
      try {
        if (!(new RegExp(field.pattern)).test(value)) {
          issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」不符合所需格式" });
        }
      } catch (e) { /* ignore malformed community regex */ }
    }
    if (field.type === "array" && Array.isArray(value)) {
      if (field.minItems !== undefined && value.length < field.minItems) {
        issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」至少需要 " + field.minItems + " 项" });
      }
      if (field.maxItems !== undefined && value.length > field.maxItems) {
        issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」最多允许 " + field.maxItems + " 项" });
      }
    }
    if (field.type === "object" && field.fields) {
      validateFields(field.fields, value, path, payloadUid, issues, labels);
    }
    if (field.type === "array" && field.items) {
      var arrayValue = value;
      if (typeof arrayValue === "string") {
        try { arrayValue = JSON.parse(arrayValue); } catch (e) { arrayValue = null; }
      }
      if (!Array.isArray(arrayValue)) {
        issues.push({ level: "error", payloadUid: payloadUid, path: path, message: "「" + label + "」必须是数组" });
        return;
      }
      if (field.items.type === "object" && field.items.fields) {
        arrayValue.forEach(function (item, i) {
          validateFields(field.items.fields, item, path + "[" + i + "]", payloadUid, issues, labels);
        });
      }
    }
  }

  function validateFields(fields, values, prefix, payloadUid, issues, labels) {
    fields.forEach(function (field) {
      if (fieldExcluded(field, values || {})) return;
      var path = prefix ? prefix + "." + field.key : field.key;
      var value = values ? values[field.key] : undefined;
      var required = fieldRequired(field, values || {});
      validateValue(field, value, path, payloadUid, issues, labels, required);
    });
  }

  function validate(profile, index) {
    index = index || libraryIndex([]);
    var issues = [];
    var meta = profile.meta || {};
    if (!hasValue(meta.name)) {
      issues.push({ level: "error", path: "meta.name", message: "描述文件名称不能为空" });
    }
    if (!hasValue(meta.identifier)) {
      issues.push({ level: "error", path: "meta.identifier", message: "描述文件标识符不能为空" });
    } else if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.[A-Za-z0-9._-]+$/.test(meta.identifier)) {
      issues.push({
        level: "error",
        path: "meta.identifier",
        message: "标识符应使用反向域名格式，例如 com.example.profile",
      });
    }
    if (!hasValue(meta.organization)) {
      issues.push({ level: "info", path: "meta.organization", message: "建议填写组织名称，安装时会显示给用户" });
    }
    if (meta.expirationDate) {
      var expiry = new Date(meta.expirationDate);
      if (!isFinite(expiry.getTime())) {
        issues.push({ level: "error", path: "meta.expirationDate", message: "过期日期无效" });
      } else if (expiry.getTime() < Date.now()) {
        issues.push({ level: "warning", path: "meta.expirationDate", message: "过期日期已经过去，描述文件将无法安装" });
      }
    }
    var enabledPayloads = (profile.payloads || []).filter(function (p) { return p.enabled !== false; });
    if (!enabledPayloads.length) {
      issues.push({ level: "info", path: "payloads", message: "还没有启用的载荷，描述文件不能提供实际配置" });
      return issues;
    }
    if (meta.removalDisallowed) {
      var hasRemovalPassword = profile.payloads.some(function (p) {
        return p.type === "com.apple.profileRemovalPassword" && p.enabled !== false &&
          String((p.values || {}).RemovalPassword || "").length > 0;
      });
      if (!hasRemovalPassword) {
        issues.push({ level: "warning", path: "meta.removalDisallowed", message: "已禁止移除描述文件，但没有填写移除密码" });
      }
    }
    var uuids = {};
    var identifiers = {};
    var certUuids = {};
    var disabledCertUuids = {};
    profile.payloads.forEach(function (payload) {
      if (payload.uuid && (payload.type === "com.apple.security.root" ||
          payload.type === "com.apple.security.pkcs1" ||
          payload.type === "com.apple.security.pkcs12" ||
          payload.type === "com.apple.security.scep")) {
        if (payload.enabled === false) disabledCertUuids[payload.uuid] = true;
        else certUuids[payload.uuid] = true;
      }
    });
    enabledPayloads.forEach(function (payload) {
      var schema = schemaFor(payload, index);
      var name = payload.name || (schema && schema.name) || payload.type || localizeText("未命名载荷");
      if (!payload.type) {
        issues.push({ level: "error", payloadUid: payload.uid, path: "type", message: "载荷类型不能为空" });
      }
      if (payload.uuid) {
        if (uuids[payload.uuid]) {
          issues.push({ level: "error", payloadUid: payload.uid, path: "uuid", message: "载荷 UUID 与其他载荷重复：" + payload.uuid });
        }
        uuids[payload.uuid] = true;
      }
      var identifier = payloadIdentifier(profile, payload);
      if (identifiers[identifier]) {
        issues.push({ level: "error", payloadUid: payload.uid, path: "identifier", message: "载荷标识符重复：" + identifier });
      }
      identifiers[identifier] = true;
      if (!schema) {
        if (payload.custom) {
          var customRaw = payload.raw;
          if (typeof payload.rawText === "string" && payload.rawText.trim()) {
            try { customRaw = JSON.parse(payload.rawText); } catch (e) { customRaw = null; }
          }
          if (!customRaw || typeof customRaw !== "object" || Array.isArray(customRaw)) {
            issues.push({ level: "error", payloadUid: payload.uid, path: "raw", message: "「" + name + "」的自定义 JSON 不是有效对象" });
          }
        } else {
          issues.push({ level: "warning", payloadUid: payload.uid, path: "type", message: "「" + name + "」是未知或自定义载荷，无法校验字段" });
        }
        return;
      }
      if (!payload.custom) {
        validateFields(schema.fields || [], payload.values || {}, "", payload.uid, issues, null);
      }
      if (schema.kind === "preference") {
        if (!payload.domain) {
          issues.push({ level: "error", payloadUid: payload.uid, path: "domain", message: "应用偏好载荷缺少 domain" });
        }
        if (!payload.values || !Object.keys(payload.values).length) {
          issues.push({ level: "warning", payloadUid: payload.uid, path: "values", message: "应用偏好还没有设置任何键" });
        }
      }
      if (payload.type === "com.apple.wifi.managed") {
        var v = payload.values || {};
        if (!hasValue(v.SSID_STR)) {
          issues.push({ level: "error", payloadUid: payload.uid, path: "values.SSID_STR", message: "Wi-Fi 必须填写 SSID" });
        }
        if (v.EncryptionType && v.EncryptionType !== "None" && !hasValue(v.Password) && !hasValue(v.EAPClientConfiguration) && !hasValue(v.PayloadCertificateUUID)) {
          issues.push({ level: "warning", payloadUid: payload.uid, path: "values.Password", message: "加密网络未提供密码、EAP 配置或身份证书" });
        }
      }
      if (payload.type === "com.apple.webClip.managed") {
        var u = (payload.values || {}).URL;
        if (u && !/^https?:\/\//i.test(u)) {
          issues.push({ level: "warning", payloadUid: payload.uid, path: "values.URL", message: "Web Clip URL 建议包含 https:// 前缀" });
        }
      }
      if (payload.type === "com.apple.security.pkcs12" && !hasValue((payload.values || {}).Password)) {
        issues.push({ level: "warning", payloadUid: payload.uid, path: "values.Password", message: "PKCS#12 通常需要密码才能导入私钥" });
      }
      if (payload.type === "com.apple.mdm") {
        var identity = (payload.values || {}).IdentityCertificateUUID;
        if (hasValue(identity) && !certUuids[identity]) {
          issues.push({ level: "warning", payloadUid: payload.uid, path: "values.IdentityCertificateUUID", message: "IdentityCertificateUUID 未指向本描述文件中的证书载荷" });
        }
      }
      ["PayloadCertificateUUID", "IdentityCertificateUUID", "PayloadCertificateAnchorUUID"].forEach(function (key) {
        var reference = (payload.values || {})[key];
        if (!hasValue(reference)) return;
        var references = Array.isArray(reference) ? reference : [reference];
        references.forEach(function (value, i) {
          var valuePath = "values." + key + (Array.isArray(reference) ? "[" + i + "]" : "");
          if (!/^[0-9a-f-]{36}$/i.test(String(value))) {
            issues.push({ level: "error", payloadUid: payload.uid, path: valuePath, message: key + " 不是有效的 UUID" });
          } else if (!certUuids[value]) {
            issues.push({
              level: "warning",
              payloadUid: payload.uid,
              path: valuePath,
              message: key + " 指向的证书不在本描述文件的启用载荷中（可能由 MDM 另行下发）",
            });
          }
        });
      });
    });
    var types = {};
    enabledPayloads.forEach(function (p) {
      types[p.type] = (types[p.type] || 0) + 1;
    });
    if (types["com.apple.applicationaccess"] > 1) {
      issues.push({ level: "warning", path: "payloads", message: "存在多个访问限制 payload，Apple 建议不要在不同 payload 中管理同一项限制" });
    }
    var uniqueTypes = {};
    enabledPayloads.forEach(function (payload) {
      var schema = schemaFor(payload, index);
      if (schema && schema.unique === true) {
        if (uniqueTypes[schema.id]) {
          issues.push({ level: "warning", payloadUid: payload.uid, path: "type", message: "「" + (payload.name || schema.name) + "」通常只允许一个实例" });
        }
        uniqueTypes[schema.id] = true;
      }
    });
    return issues;
  }

  function unwrapForForm(value) {
    if (Plist.isData(value)) return value.value;
    if (Plist.isDate(value)) return value.value;
    if (Array.isArray(value)) return value.map(unwrapForForm);
    if (value && typeof value === "object") {
      var out = {};
      Object.keys(value).forEach(function (key) { out[key] = unwrapForForm(value[key]); });
      return out;
    }
    return value;
  }

  function extractValue(field, source) {
    if (source === undefined) return undefined;
    if (field.type === "data") return Plist.isData(source) ? source.value : source;
    if (field.type === "date") return Plist.isDate(source) ? source.value : source;
    if (field.type === "object") {
      var fields = fieldMap(field.fields);
      var out = {};
      if (source && typeof source === "object" && !Array.isArray(source)) {
        Object.keys(source).forEach(function (key) {
          var child = fields[key];
          out[key] = child ? extractValue(child, source[key]) : unwrapForForm(source[key]);
        });
      }
      return out;
    }
    if (field.type === "array") {
      if (!Array.isArray(source)) return source;
      var itemField = field.items || { type: "raw" };
      return source.map(function (item) {
        if (itemField.type === "object") return extractValue(itemField, item);
        if (itemField.type === "raw") return unwrapForForm(item);
        return extractValue(itemField, item);
      });
    }
    if (field.type === "raw") return unwrapForForm(source);
    return Plist.isData(source) || Plist.isDate(source) ? unwrapForForm(source) : source;
  }

  function extractValues(fields, source) {
    var map = fieldMap(fields);
    var values = {};
    Object.keys(source || {}).forEach(function (key) {
      var field = map[key];
      if (field) {
        var value = extractValue(field, source[key]);
        if (value !== undefined) values[key] = value;
      }
    });
    return values;
  }

  function preferenceSettingsFromContent(content) {
    if (!content || typeof content !== "object") return {};
    var containers = ["Forced", "Set-Once", "SetOnce"];
    for (var i = 0; i < containers.length; i++) {
      var list = content[containers[i]];
      if (Array.isArray(list) && list.length && list[0] && typeof list[0] === "object") {
        return list[0].mcx_preference_settings || list[0];
      }
    }
    if (content.mcx_preference_settings && typeof content.mcx_preference_settings === "object") {
      return content.mcx_preference_settings;
    }
    return content;
  }

  function importPreferencePayload(item, index, uid) {
    if (item.PayloadType !== "com.apple.ManagedClient.preferences") return null;
    if (!item.PayloadContent || typeof item.PayloadContent !== "object" || Array.isArray(item.PayloadContent)) return null;
    var domains = Object.keys(item.PayloadContent);
    if (!domains.length) return null;
    var domain = domains[0];
    var schema = domains.length === 1 && index.byDomain ? index.byDomain[domain] : null;
    var payload;
    if (schema) {
      var settings = preferenceSettingsFromContent(item.PayloadContent[domain]);
      payload = {
        uid: uid || uuid(),
        schemaId: schema.id,
        type: "com.apple.ManagedClient.preferences",
        domain: domain,
        name: item.PayloadDisplayName || localizeText(schema.name, schema.officialName || schema.payloadType || ""),
        uuid: item.PayloadUUID || uuid(),
        identifier: item.PayloadIdentifier || "",
        description: item.PayloadDescription || "",
        organization: item.PayloadOrganization || "",
        values: extractValues(schema.fields || [], settings),
        extra: {},
        custom: false,
        enabled: true,
      };
    } else {
      // Multiple domains or unknown preference domain: preserve the entire
      // wrapper as a custom payload so no settings are lost.
      payload = {
        uid: uid || uuid(),
        schemaId: "__custom__",
        type: "com.apple.ManagedClient.preferences",
        domain: "",
        name: item.PayloadDisplayName || "Managed Preferences",
        uuid: item.PayloadUUID || uuid(),
        identifier: item.PayloadIdentifier || "",
        description: item.PayloadDescription || "",
        organization: item.PayloadOrganization || "",
        values: {},
        extra: {},
        custom: true,
        enabled: true,
        raw: { PayloadContent: clone(item.PayloadContent) },
      };
    }
    Object.keys(item).forEach(function (key) {
      if (COMMON_PAYLOAD_KEYS.indexOf(key) !== -1 || key === "PayloadContent") return;
      payload.extra[key] = unwrapForForm(item[key]);
    });
    return payload;
  }

  function importXML(xml, index) {
    if (typeof xml !== "string") throw new Error("Expected profile XML");
    if (Plist.looksSigned(xml)) {
      throw new Error("这是已签名或二进制的描述文件。请先导出未签名 XML，或使用支持 CMS 解包的签名工具后再导入。");
    }
    var root = Plist.parse(xml);
    if (!root || typeof root !== "object" || Array.isArray(root)) {
      throw new Error("描述文件根节点必须是字典");
    }
    if (root.PayloadType && root.PayloadType !== "Configuration") {
      throw new Error("这不是完整的配置描述文件（PayloadType 应为 Configuration）");
    }
    var warnings = [];
    var profile = newProfile();
    profile.meta.name = root.PayloadDisplayName || localizeText("导入的描述文件");
    profile.meta.identifier = root.PayloadIdentifier || "com.example.profile";
    profile.meta.organization = root.PayloadOrganization || "";
    profile.meta.description = root.PayloadDescription || "";
    profile.meta.uuid = root.PayloadUUID || uuid();
    profile.meta.removalDisallowed = root.PayloadRemovalDisallowed === true;
    profile.meta.expirationDate = Plist.isDate(root.PayloadExpirationDate) ? root.PayloadExpirationDate.value : "";
    var metaExtra = {};
    Object.keys(root).forEach(function (key) {
      if (COMMON_ROOT_KEYS.indexOf(key) === -1) metaExtra[key] = unwrapForForm(root[key]);
    });
    profile.meta.extra = metaExtra;
    var content = root.PayloadContent;
    if (!Array.isArray(content)) {
      throw new Error("描述文件缺少 PayloadContent 数组");
    }
    profile.payloads = content.map(function (item, i) {
      if (!item || typeof item !== "object") {
        throw new Error("PayloadContent[" + i + "] 不是字典");
      }
      var type = item.PayloadType || "";
      var preferencePayload = importPreferencePayload(item, index);
      if (preferencePayload) return preferencePayload;
      var candidates = index.byType[type] || [];
      var schema = candidates[0] || null;
      if (candidates.length > 1) {
        // Some Apple payload types are shared (for example com.apple.MCX).
        // Pick the schema with the most matching keys.
        var bestScore = -1;
        candidates.forEach(function (candidate) {
          var keys = {};
          (candidate.fields || []).forEach(function (f) { keys[f.key] = true; });
          var score = Object.keys(item).filter(function (k) { return keys[k]; }).length;
          if (score > bestScore) { bestScore = score; schema = candidate; }
        });
      }
      var payload;
      if (schema) {
        payload = {
          uid: uuid(),
          schemaId: schema.id,
          type: type,
          name: item.PayloadDisplayName || localizeText(schema.name, schema.officialName || schema.payloadType || ""),
          uuid: item.PayloadUUID || uuid(),
          identifier: item.PayloadIdentifier || "",
          description: item.PayloadDescription || "",
          organization: item.PayloadOrganization || "",
          values: extractValues(schema.fields || [], item),
          extra: {},
          custom: false,
          enabled: true,
        };
        Object.keys(item).forEach(function (key) {
          if (COMMON_PAYLOAD_KEYS.indexOf(key) !== -1) return;
          if (fieldMap(schema.fields || [])[key]) return;
          payload.extra[key] = unwrapForForm(item[key]);
        });
      } else {
        var raw = {};
        Object.keys(item).forEach(function (key) {
          if (COMMON_PAYLOAD_KEYS.indexOf(key) === -1) raw[key] = unwrapForForm(item[key]);
        });
        payload = {
          uid: uuid(),
          schemaId: "__custom__",
          type: type || "com.example.custom",
          name: item.PayloadDisplayName || type || localizeText("自定义载荷"),
          uuid: item.PayloadUUID || uuid(),
          identifier: item.PayloadIdentifier || "",
          description: item.PayloadDescription || "",
          organization: item.PayloadOrganization || "",
          values: {},
          extra: {},
          custom: true,
          enabled: true,
          raw: raw,
        };
        warnings.push("未知载荷类型「" + type + "」已作为自定义载荷保留，字段不会被校验。");
      }
      return payload;
    });
    return { profile: profile, warnings: warnings };
  }

  function payloadPlatforms(profile, index) {
    var set = {};
    (profile.payloads || []).filter(function (p) { return p.enabled !== false; }).forEach(function (payload) {
      var schema = schemaFor(payload, index);
      (schema && schema.platforms || []).forEach(function (platform) {
        var name = platform === "Mac Catalyst" ? "macOS" : platform;
        set[name] = true;
      });
    });
    return Object.keys(set);
  }

  function summary(profile, index) {
    var issues = validate(profile, index);
    return {
      errors: issues.filter(function (i) { return i.level === "error"; }).length,
      warnings: issues.filter(function (i) { return i.level === "warning"; }).length,
      infos: issues.filter(function (i) { return i.level === "info"; }).length,
      platforms: payloadPlatforms(profile, index),
      payloadCount: (profile.payloads || []).length,
      enabledCount: (profile.payloads || []).filter(function (p) { return p.enabled !== false; }).length,
    };
  }

  function sensitiveFields(profile, index) {
    var found = [];
    function hasValue(value) {
      if (value === undefined || value === null || value === "") return false;
      if (Array.isArray(value)) return value.length > 0;
      if (typeof value === "object") return Object.keys(value).length > 0;
      return true;
    }
    function walk(payload, fields, values, prefix) {
      (fields || []).forEach(function (field) {
        var path = prefix ? prefix + "." + field.key : field.key;
        var value = values ? values[field.key] : undefined;
        var sensitive = field.sensitive === true || /password|passphrase|secret|challenge|sharedsecret|removalpassword|apikey|api_key|token/i.test(field.key);
        if (sensitive && hasValue(value)) {
          found.push({
            payloadUid: payload.uid,
            payloadName: payload.name || payload.type,
            key: path,
            label: field.label || field.key,
          });
        }
        if (field.fields && value && typeof value === "object") {
          walk(payload, field.fields, value, path);
        }
        if (field.items && field.items.fields && Array.isArray(value)) {
          value.forEach(function (item, i) {
            if (item && typeof item === "object") walk(payload, field.items.fields, item, path + "[" + i + "]");
          });
        }
      });
    }
    function walkRaw(payload, value, prefix) {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      Object.keys(value).forEach(function (key) {
        var path = prefix ? prefix + "." + key : key;
        if (/password|passphrase|secret|challenge|sharedsecret|removalpassword|apikey|api_key|token/i.test(key) && hasValue(value[key])) {
          found.push({ payloadUid: payload.uid, payloadName: payload.name || payload.type, key: path, label: key });
        }
        walkRaw(payload, value[key], path);
      });
    }
    (profile.payloads || []).filter(function (p) { return p.enabled !== false; }).forEach(function (payload) {
      var schema = schemaFor(payload, index);
      if (schema) walk(payload, schema.fields || [], payload.values || {}, "");
      if (payload.custom) walkRaw(payload, payload.raw || {}, "");
    });
    return found;
  }

  function flattenFields(fields, prefix, out) {
    out = out || [];
    (fields || []).forEach(function (field) {
      var path = prefix ? prefix + "." + field.key : field.key;
      out.push({ field: field, path: path });
      if (field.type === "object" && field.fields) flattenFields(field.fields, path, out);
      if (field.type === "array" && field.items && field.items.fields) {
        flattenFields(field.items.fields, path + "[]", out);
      }
    });
    return out;
  }

  return {
    COMMON_PAYLOAD_KEYS: COMMON_PAYLOAD_KEYS,
    clone: clone,
    uuid: uuid,
    slugify: slugify,
    nowStamp: nowStamp,
    newProfile: newProfile,
    newPayload: newPayload,
    newCustomPayload: newCustomPayload,
    libraryIndex: libraryIndex,
    schemaFor: schemaFor,
    payloadIdentifier: payloadIdentifier,
    build: build,
    toXML: toXML,
    validate: validate,
    importXML: importXML,
    payloadPlatforms: payloadPlatforms,
    summary: summary,
    flattenFields: flattenFields,
    hasValue: hasValue,
    fieldExcluded: fieldExcluded,
    fieldRequired: fieldRequired,
    conditionsMatch: conditionsMatch,
    sensitiveFields: sensitiveFields,
  };
});
