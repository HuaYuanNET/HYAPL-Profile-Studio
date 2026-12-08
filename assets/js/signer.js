/*
 * Signer — local CMS/PKCS#7 signatures for .mobileconfig files.
 *
 * This uses the vendored node-forge build and runs entirely in the browser.
 * Private keys and passwords never leave the device.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("../../vendor/forge.min.js"));
  } else {
    root.Signer = factory(root.forge);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (forge) {
  "use strict";

  function ensureForge() {
    if (!forge || !forge.pkcs7) {
      throw new Error("签名库未加载，请检查 vendor/forge.min.js");
    }
  }

  function binaryString(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var binary = "";
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return binary;
  }

  function toUint8Array(binary) {
    var out = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }

  function certSubject(cert) {
    if (!cert || !cert.subject) return "";
    var attrs = cert.subject.attributes || [];
    var cn = "";
    var o = "";
    attrs.forEach(function (a) {
      if (a.name === "commonName" || a.shortName === "CN") cn = a.value;
      if (a.name === "organizationName" || a.shortName === "O") o = a.value;
    });
    if (cn && o) return cn + " · " + o;
    return cn || o || cert.subject.getField("CN") && cert.subject.getField("CN").value || "未知证书";
  }

  function issuerSubject(cert) {
    if (!cert || !cert.issuer) return "";
    var cn = cert.issuer.getField("CN");
    var o = cert.issuer.getField("O");
    if (cn && o) return cn.value + " · " + o.value;
    return (cn && cn.value) || (o && o.value) || "未知颁发者";
  }

  function fingerprint(cert) {
    var der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
    var md = forge.md.sha256.create();
    md.update(der);
    return md.digest().toHex().toUpperCase().match(/.{2}/g).join(":");
  }

  function formatDate(date) {
    if (!date) return "";
    var y = date.getUTCFullYear();
    var m = String(date.getUTCMonth() + 1).padStart(2, "0");
    var d = String(date.getUTCDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function describe(cert, chain) {
    if (!cert) return null;
    var now = new Date();
    var expired = cert.validity.notAfter < now;
    var notYetValid = cert.validity.notBefore > now;
    return {
      subject: certSubject(cert),
      issuer: issuerSubject(cert),
      serial: cert.serialNumber,
      notBefore: formatDate(cert.validity.notBefore),
      notAfter: formatDate(cert.validity.notAfter),
      expired: expired,
      notYetValid: notYetValid,
      fingerprint: fingerprint(cert),
      chainLength: (chain || []).length,
      keyBits: cert.publicKey && cert.publicKey.n ? cert.publicKey.n.bitLength() : null,
    };
  }

  function findSignerCert(certs, key) {
    if (!key || !key.n) {
      throw new Error("只支持 RSA 私钥。请使用 RSA 证书（Apple 常用的签名身份通常是 RSA）。");
    }
    for (var i = 0; i < certs.length; i++) {
      var pub = certs[i].publicKey;
      if (pub && pub.n && pub.n.equals(key.n) && pub.e.equals(key.e)) return certs[i];
    }
    // Some PKCS#12 files store the certificate without an exact key match due
    // to malformed attributes; try a relaxed modulus-only comparison.
    for (var j = 0; j < certs.length; j++) {
      var p = certs[j].publicKey;
      if (p && p.n && p.n.equals(key.n)) return certs[j];
    }
    return null;
  }

  function loadP12(buffer, password) {
    ensureForge();
    var der;
    try {
      der = forge.asn1.fromDer(forge.util.createBuffer(binaryString(buffer)));
    } catch (e) {
      throw new Error("无法读取 PKCS#12 文件，请确认文件未损坏");
    }
    var p12;
    try {
      p12 = forge.pkcs12.pkcs12FromAsn1(der, password || "");
    } catch (e) {
      var msg = String(e && e.message || e);
      if (/mac could not be verified|invalid password|decrypt/i.test(msg)) {
        throw new Error("PKCS#12 密码错误，或文件已损坏");
      }
      throw new Error("无法解析 PKCS#12：" + msg);
    }
    var keyBags = [];
    [forge.pki.oids.pkcs8ShroudedKeyBag, forge.pki.oids.keyBag].forEach(function (bagType) {
      var bags = p12.getBags({ bagType: bagType })[bagType] || [];
      keyBags = keyBags.concat(bags);
    });
    var certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];
    var certs = certBags.map(function (b) { return b.cert; }).filter(Boolean);
    if (!keyBags.length) throw new Error("PKCS#12 中没有找到私钥");
    if (!certs.length) throw new Error("PKCS#12 中没有找到证书");
    var key = null;
    for (var i = 0; i < keyBags.length && !key; i++) {
      if (keyBags[i].key) key = keyBags[i].key;
    }
    if (!key) throw new Error("私钥无法解密，请检查密码或尝试重新导出");
    var signerCert = findSignerCert(certs, key);
    if (!signerCert) throw new Error("PKCS#12 中的证书与私钥不匹配");
    var chain = [signerCert].concat(certs.filter(function (c) { return c !== signerCert; }));
    return {
      key: key,
      certificate: signerCert,
      certificates: chain,
      info: describe(signerCert, chain),
      source: "pkcs12",
    };
  }

  function parseCertificates(certText, chainText) {
    ensureForge();
    var blocks = String(certText).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
    if (!blocks.length) {
      // Allow a single bare base64 certificate.
      var clean = String(certText || "").trim();
      if (/^[A-Za-z0-9+/=\s]+$/.test(clean) && clean.length > 100) {
        blocks = ["-----BEGIN CERTIFICATE-----\n" + clean.replace(/\s+/g, "") + "\n-----END CERTIFICATE-----"];
      }
    }
    if (!blocks.length) throw new Error("证书文件中没有找到 PEM 证书");
    var certs;
    try {
      certs = blocks.map(function (pem) { return forge.pki.certificateFromPem(pem); });
    } catch (e) {
      throw new Error("证书解析失败：" + e.message);
    }
    if (chainText) {
      var chainBlocks = String(chainText).match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) || [];
      chainBlocks.forEach(function (pem) {
        try {
          var c = forge.pki.certificateFromPem(pem);
          var exists = certs.some(function (x) {
            return forge.asn1.toDer(forge.pki.certificateToAsn1(x)).getBytes() ===
              forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes();
          });
          if (!exists) certs.push(c);
        } catch (e) { /* ignore malformed chain blocks */ }
      });
    }
    return certs;
  }

  function certificatesToPem(certs) {
    ensureForge();
    return (certs || []).map(function (cert) { return forge.pki.certificateToPem(cert); });
  }

  function privateKeyToPem(key) {
    ensureForge();
    if (!key) throw new Error("缺少私钥");
    return forge.pki.privateKeyToPem(key);
  }

  function loadPem(certText, keyText, password, chainText) {
    ensureForge();
    if (!certText || !keyText) throw new Error("请同时提供证书和私钥");
    var certs = parseCertificates(certText, chainText);
    var key;
    try {
      if (/BEGIN ENCRYPTED PRIVATE KEY|Proc-Type:\s*4,\s*ENCRYPTED/i.test(keyText)) {
        if (!password) throw new Error("私钥已加密，请输入私钥密码");
        key = forge.pki.decryptRsaPrivateKey(keyText, password);
        if (!key) throw new Error("私钥密码错误或私钥格式不受支持");
      } else {
        key = forge.pki.privateKeyFromPem(keyText);
      }
    } catch (e) {
      throw new Error("私钥解析失败：" + (e.message || e));
    }
    var signerCert = findSignerCert(certs, key);
    if (!signerCert) throw new Error("证书与私钥不匹配");
    var chain = [signerCert].concat(certs.filter(function (c) { return c !== signerCert; }));
    return {
      key: key,
      certificate: signerCert,
      certificates: chain,
      info: describe(signerCert, chain),
      source: "pem",
    };
  }

  function sign(xml, credentials) {
    ensureForge();
    if (!credentials || !credentials.key || !credentials.certificate) {
      throw new Error("缺少签名密钥或证书");
    }
    if (typeof xml !== "string" || !xml.trim()) throw new Error("没有可签名的描述文件内容");
    var p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(xml, "utf8");
    (credentials.certificates || [credentials.certificate]).forEach(function (cert) {
      p7.addCertificate(cert);
    });
    p7.addSigner({
      key: credentials.key,
      certificate: credentials.certificate,
      digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
        { type: forge.pki.oids.messageDigest },
        { type: forge.pki.oids.signingTime, value: new Date() },
      ],
    });
    p7.sign();
    var der = forge.asn1.toDer(p7.toAsn1()).getBytes();
    return toUint8Array(der);
  }

  function signAsync(xml, credentials) {
    return new Promise(function (resolve, reject) {
      // Let the UI paint a spinner before the synchronous RSA operation.
      setTimeout(function () {
        try {
          resolve(sign(xml, credentials));
        } catch (e) {
          reject(e);
        }
      }, 40);
    });
  }

  function pemToDer(certPem) {
    var blocks = String(certPem).match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g) || [];
    if (!blocks.length) return null;
    var body = blocks[0].replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
    return body;
  }

  function derToPem(base64) {
    var clean = String(base64 || "").replace(/\s+/g, "");
    var lines = clean.match(/.{1,64}/g) || [];
    return "-----BEGIN CERTIFICATE-----\n" + lines.join("\n") + "\n-----END CERTIFICATE-----\n";
  }

  return {
    loadP12: loadP12,
    loadPem: loadPem,
    parseCertificates: parseCertificates,
    certificatesToPem: certificatesToPem,
    privateKeyToPem: privateKeyToPem,
    describe: describe,
    sign: sign,
    signAsync: signAsync,
    pemToDer: pemToDer,
    derToPem: derToPem,
    binaryString: binaryString,
    toUint8Array: toUint8Array,
  };
});
