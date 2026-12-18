/*
 * Plist — a small, dependency-free XML property list codec.
 *
 * Works in browsers and Node.  Data values are represented with
 * { __plistType: "data", value: "<base64>" } and dates with
 * { __plistType: "date", value: "<ISO string>" } so that round-trips do not
 * silently turn binary data into strings.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Plist = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>';
  var DOCTYPE =
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';

  function escapeXml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function decodeEntities(value) {
    return String(value).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, function (m, entity) {
      var lower = entity.toLowerCase();
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower.charAt(0) === "#") {
        var code =
          lower.charAt(1) === "x"
            ? parseInt(lower.slice(2), 16)
            : parseInt(lower.slice(1), 10);
        if (isFinite(code)) return String.fromCodePoint(code);
      }
      return m;
    });
  }

  function cleanBase64(value) {
    return String(value == null ? "" : value).replace(/[\s\r\n\t]/g, "");
  }

  function isData(value) {
    return !!value && typeof value === "object" && value.__plistType === "data";
  }

  function isDate(value) {
    return !!value && typeof value === "object" && value.__plistType === "date";
  }

  function data(value) {
    return { __plistType: "data", value: cleanBase64(value) };
  }

  function date(value) {
    var iso = value instanceof Date ? value.toISOString() : String(value);
    return { __plistType: "date", value: iso };
  }

  function bytesToBase64(bytes) {
    var binary = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    if (typeof btoa === "function") return btoa(binary);
    return Buffer.from(binary, "binary").toString("base64");
  }

  function base64ToBytes(value) {
    var b64 = cleanBase64(value);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
      throw new Error("Invalid base64 data");
    }
    var binary;
    if (typeof atob === "function") binary = atob(b64);
    else binary = Buffer.from(b64, "base64").toString("binary");
    var out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function indent(depth) {
    return new Array(depth + 1).join("  ");
  }

  function valueToXml(value, depth, options) {
    var pad = indent(depth);
    if (value === null || value === undefined) {
      throw new Error("Property lists cannot contain null values");
    }
    if (isData(value)) {
      var b64 = cleanBase64(value.value);
      if (options && options.wrapData === false) {
        return pad + "<data>" + b64 + "</data>";
      }
      var lines = b64.match(/.{1,64}/g) || [""];
      return (
        pad +
        "<data>\n" +
        lines.map(function (line) { return pad + line; }).join("\n") +
        "\n" +
        pad +
        "</data>"
      );
    }
    if (isDate(value)) {
      var iso = value.value instanceof Date ? value.value.toISOString() : String(value.value);
      return pad + "<date>" + escapeXml(iso) + "</date>";
    }
    if (value instanceof Date) {
      return pad + "<date>" + escapeXml(value.toISOString()) + "</date>";
    }
    if (typeof value === "boolean") {
      return pad + (value ? "<true/>" : "<false/>");
    }
    if (typeof value === "number") {
      if (!isFinite(value)) throw new Error("Invalid number in property list");
      return pad + (Number.isInteger(value)
        ? "<integer>" + value + "</integer>"
        : "<real>" + value + "</real>");
    }
    if (typeof value === "string") {
      return pad + "<string>" + escapeXml(value) + "</string>";
    }
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
      var bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      return valueToXml(data(bytesToBase64(bytes)), depth, options);
    }
    if (Array.isArray(value)) {
      if (!value.length) return pad + "<array/>";
      return (
        pad +
        "<array>\n" +
        value.map(function (item) { return valueToXml(item, depth + 1, options); }).join("\n") +
        "\n" +
        pad +
        "</array>"
      );
    }
    if (typeof value === "object") {
      var keys = Object.keys(value).filter(function (key) {
        return value[key] !== undefined && typeof value[key] !== "function";
      });
      if (!keys.length) return pad + "<dict/>";
      return (
        pad +
        "<dict>\n" +
        keys
          .map(function (key) {
            return (
              indent(depth + 1) +
              "<key>" +
              escapeXml(key) +
              "</key>\n" +
              valueToXml(value[key], depth + 1, options)
            );
          })
          .join("\n") +
        "\n" +
        pad +
        "</dict>"
      );
    }
    throw new Error("Unsupported value type: " + typeof value);
  }

  function serialize(value, options) {
    options = options || {};
    var body = valueToXml(value, 0, options);
    var suffix = options.trailingNewline === false ? "" : "\n";
    return XML_HEADER + "\n" + DOCTYPE + "\n<plist version=\"1.0\">\n" + body + "\n</plist>" + suffix;
  }

  /* ------------------------------ XML parser ------------------------------ */

  function tokenize(xml) {
    var tokens = [];
    var i = 0;
    var length = xml.length;
    while (i < length) {
      if (xml.charAt(i) === "<") {
        if (xml.substr(i, 4) === "<!--") {
          var endComment = xml.indexOf("-->", i + 4);
          if (endComment === -1) throw new Error("Unterminated XML comment");
          i = endComment + 3;
          continue;
        }
        if (xml.substr(i, 9) === "<![CDATA[") {
          var endCdata = xml.indexOf("]]>", i + 9);
          if (endCdata === -1) throw new Error("Unterminated CDATA block");
          tokens.push({ type: "text", value: xml.slice(i + 9, endCdata), raw: true });
          i = endCdata + 3;
          continue;
        }
        if (xml.substr(i, 2) === "<?") {
          var endPi = xml.indexOf("?>", i + 2);
          if (endPi === -1) throw new Error("Unterminated processing instruction");
          i = endPi + 2;
          continue;
        }
        if (xml.substr(i, 9).toUpperCase() === "<!DOCTYPE") {
          // The plist DOCTYPE has no internal subset; skip to the closing >.
          var endDoctype = xml.indexOf(">", i + 9);
          if (endDoctype === -1) throw new Error("Unterminated DOCTYPE");
          i = endDoctype + 1;
          continue;
        }
        var end = findTagEnd(xml, i + 1);
        if (end === -1) throw new Error("Unterminated XML tag near offset " + i);
        var raw = xml.slice(i + 1, end).trim();
        if (raw.charAt(0) === "/") {
          tokens.push({ type: "close", name: raw.slice(1).trim() });
        } else {
          var selfClosing = raw.charAt(raw.length - 1) === "/";
          if (selfClosing) raw = raw.slice(0, -1).trim();
          var space = raw.search(/\s/);
          var name = space === -1 ? raw : raw.slice(0, space);
          var attrText = space === -1 ? "" : raw.slice(space);
          var attrs = {};
          var attrRe = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
          var m;
          while ((m = attrRe.exec(attrText))) {
            attrs[m[1]] = decodeEntities(m[2] != null ? m[2] : m[3]);
          }
          tokens.push({ type: "open", name: name, attrs: attrs, selfClosing: selfClosing });
        }
        i = end + 1;
      } else {
        var next = xml.indexOf("<", i);
        if (next === -1) next = length;
        var text = xml.slice(i, next);
        if (text.trim()) tokens.push({ type: "text", value: text });
        i = next;
      }
    }
    return tokens;
  }

  function findTagEnd(xml, from) {
    var quote = null;
    for (var i = from; i < xml.length; i++) {
      var ch = xml.charAt(i);
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        return i;
      }
    }
    return -1;
  }

  function buildTree(tokens) {
    var root = { name: "#document", children: [], text: "" };
    var stack = [root];
    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i];
      var current = stack[stack.length - 1];
      if (token.type === "open") {
        var node = { name: token.name, attrs: token.attrs, children: [], text: "" };
        current.children.push(node);
        if (!token.selfClosing) stack.push(node);
      } else if (token.type === "close") {
        if (stack.length <= 1) throw new Error("Unexpected closing tag </" + token.name + ">");
        var open = stack[stack.length - 1];
        if (open.name !== token.name) {
          throw new Error("Mismatched XML tags: <" + open.name + "> and </" + token.name + ">");
        }
        stack.pop();
      } else if (token.type === "text") {
        current.text += token.raw ? token.value : decodeEntities(token.value);
      }
    }
    if (stack.length !== 1) {
      throw new Error("Unclosed XML element <" + stack[stack.length - 1].name + ">");
    }
    return root;
  }

  function elementChildren(node) {
    return node.children.filter(function (child) { return child.name.charAt(0) !== "#"; });
  }

  function parseValue(node) {
    switch (node.name) {
      case "dict": {
        var dict = {};
        var children = elementChildren(node);
        for (var i = 0; i < children.length; i += 2) {
          var keyNode = children[i];
          if (keyNode.name !== "key") {
            throw new Error("Expected <key> inside <dict>, got <" + keyNode.name + ">");
          }
          var valueNode = children[i + 1];
          if (!valueNode) throw new Error("Missing value for key \"" + keyNode.text + "\"");
          dict[keyNode.text.trim()] = parseValue(valueNode);
        }
        return dict;
      }
      case "array":
        return elementChildren(node).map(parseValue);
      case "string":
        return node.text;
      case "integer": {
        var integer = parseInt(node.text.trim(), 10);
        if (!isFinite(integer)) throw new Error("Invalid <integer> value: " + node.text);
        return integer;
      }
      case "real": {
        var real = parseFloat(node.text.trim());
        if (!isFinite(real)) throw new Error("Invalid <real> value: " + node.text);
        return real;
      }
      case "true":
        return true;
      case "false":
        return false;
      case "data":
        return data(node.text);
      case "date":
        return date(node.text.trim());
      default:
        throw new Error("Unsupported plist element <" + node.name + ">");
    }
  }

  function parse(xml) {
    if (typeof xml !== "string") throw new Error("Expected an XML string");
    var text = xml.replace(/^\uFEFF/, "").trim();
    if (!text) throw new Error("The file is empty");
    if (text.charAt(0) !== "<") {
      throw new Error(
        "This file is not XML. It may be a signed or binary profile; export the unsigned XML version first."
      );
    }
    var tree = buildTree(tokenize(text));
    var plist = findFirst(tree, "plist");
    if (!plist) throw new Error("No <plist> element found");
    var roots = elementChildren(plist);
    if (!roots.length) throw new Error("The plist contains no value");
    if (roots.length > 1) throw new Error("The plist contains more than one root value");
    return parseValue(roots[0]);
  }

  function findFirst(node, name) {
    for (var i = 0; i < node.children.length; i++) {
      var child = node.children[i];
      if (child.name === name) return child;
      var found = findFirst(child, name);
      if (found) return found;
    }
    return null;
  }

  function looksSigned(xml) {
    if (typeof xml !== "string") return false;
    var text = xml.replace(/^\uFEFF/, "").trimStart();
    return text.charAt(0) !== "<";
  }

  return {
    XML_HEADER: XML_HEADER,
    DOCTYPE: DOCTYPE,
    serialize: serialize,
    parse: parse,
    escapeXml: escapeXml,
    data: data,
    date: date,
    isData: isData,
    isDate: isDate,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    cleanBase64: cleanBase64,
    looksSigned: looksSigned,
    _tokenize: tokenize,
  };
});
