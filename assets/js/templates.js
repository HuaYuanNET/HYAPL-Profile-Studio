/*
 * Curated starter profiles. Each template is a single common function and
 * references an Apple schema plus its built-in preset.
 */
(function (root) {
  "use strict";

  root.PROFILE_TEMPLATES = [
    {
      id: "dns-doh",
      name: "加密 DNS（DoH）",
      description: "配置 DNS over HTTPS 解析器。",
      icon: "network",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "加密 DNS",
        identifier: "com.example.dns-doh",
        organization: "Example Inc.",
        description: "配置 DNS over HTTPS 解析器。",
      },
      payloads: [{ schemaId: "dnssettings", presetId: "doh" }],
    },
    {
      id: "wifi-corp",
      name: "企业 Wi-Fi",
      description: "预置 SSID、WPA2 与自动加入。",
      icon: "wifi",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "企业 Wi-Fi",
        identifier: "com.example.wifi",
        organization: "Example Inc.",
        description: "为员工设备配置企业 Wi-Fi。",
      },
      payloads: [{ schemaId: "wifi", presetId: "corp-wpa2" }],
    },
    {
      id: "mail-imap",
      name: "企业邮箱",
      description: "预置 IMAP/SMTP，替换域名和账号。",
      icon: "mail",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "企业邮箱",
        identifier: "com.example.mail",
        organization: "Example Inc.",
        description: "配置 IMAP 邮箱账户。",
      },
      payloads: [{ schemaId: "mail", presetId: "imap-mail" }],
    },
    {
      id: "web-portal",
      name: "内部 Web 入口",
      description: "添加内部系统 Web Clip。",
      icon: "globe",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "内部 Web 入口",
        identifier: "com.example.portal",
        organization: "Example Inc.",
        description: "添加内部系统 Web Clip。",
      },
      payloads: [{ schemaId: "webclip", presetId: "intranet-portal" }],
    },
    {
      id: "airprint-office",
      name: "办公打印机",
      description: "添加网络 AirPrint 打印机。",
      icon: "printer",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "办公打印机",
        identifier: "com.example.airprint",
        organization: "Example Inc.",
        description: "配置办公网络 AirPrint 打印机。",
      },
      payloads: [{ schemaId: "airprint", presetId: "office-printer" }],
    },
    {
      id: "vpn-ikev2",
      name: "IKEv2 VPN",
      description: "配置 IKEv2 远程访问。",
      icon: "vpn",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "IKEv2 VPN",
        identifier: "com.example.vpn",
        organization: "Example Inc.",
        description: "配置 IKEv2 远程访问 VPN。",
      },
      payloads: [{ schemaId: "vpn", presetId: "ikev2" }],
    },
    {
      id: "proxy-http",
      name: "全局 HTTP 代理",
      description: "配置手动 HTTP 代理。",
      icon: "network",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "全局 HTTP 代理",
        identifier: "com.example.proxy",
        organization: "Example Inc.",
        description: "配置全局 HTTP 代理。",
      },
      payloads: [{ schemaId: "globalhttpproxy", presetId: "http-proxy" }],
    },
    {
      id: "passcode-baseline",
      name: "密码策略",
      description: "6 位以上密码、自动锁定和失败次数限制。",
      icon: "lock",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "密码策略",
        identifier: "com.example.passcode",
        organization: "Example Inc.",
        description: "配置设备密码复杂度与锁定策略。",
      },
      payloads: [{ schemaId: "passcode", presetId: "baseline" }],
    },
    {
      id: "ntp-corp",
      name: "企业时间服务器",
      description: "配置内部 NTP 服务器。",
      icon: "clock",
      platforms: ["macOS"],
      meta: {
        name: "企业时间服务器",
        identifier: "com.example.ntp",
        organization: "Example Inc.",
        description: "配置内部 NTP 时间服务器。",
      },
      payloads: [{ schemaId: "timeserver", presetId: "corp-ntp" }],
    },
    {
      id: "scep",
      name: "SCEP 证书注册",
      description: "配置 SCEP 证书注册。",
      icon: "certificate",
      platforms: ["iOS", "iPadOS", "macOS"],
      meta: {
        name: "SCEP 证书注册",
        identifier: "com.example.scep",
        organization: "Example Inc.",
        description: "配置 SCEP 证书注册。",
      },
      payloads: [{ schemaId: "scep", presetId: "corp-scep" }],
    },
  ];
})(typeof window !== "undefined" ? window : this);
