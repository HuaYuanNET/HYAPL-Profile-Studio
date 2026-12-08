# HYAPL Profile Studio · Apple 配置描述文件编辑器

**中文** | [English](README.en.md) | [Français](README.fr.md) | [Русский](README.ru.md) | [Español](README.es.md) | [العربية](README.ar.md)

GitHub：[HuaYuanNET/HYAPL-Profile-Studio](https://github.com/HuaYuanNET/HYAPL-Profile-Studio)

一个**纯前端**的 Apple `.mobileconfig` 配置描述文件在线编辑器。无需后端、无需安装，打开网页即可编辑、校验、导出，并在浏览器本地使用自己的证书完成 **CMS/PKCS#7 签名**。

![编辑器预览](docs/editor.png)

## 功能

- **内置载荷库**：114 个 Apple 官方载荷、1,955 个字段，全部来自 Apple Device Management 文档。
- **编辑效率**：载荷可单独停用（不写入导出文件），表单支持“只看已填写”，可复制字段名/载荷 JSON、清空字段。
- **禁止移除**：开启后写入 `PayloadRemovalDisallowed`，并自动添加「描述文件移除密码」载荷；需要填写密码才会在移除时提示。仅对签名、手动安装的描述文件可靠；MDM 管理的设备由 MDM 控制。
- **载荷预设库**：Wi-Fi、邮件、Exchange、CalDAV、CardDAV、Passcode、访问限制、VPN、SCEP、Web Clip、DNS、代理、防火墙等预设。
- **筛选**：载荷库按分类、平台、特性筛选，并与关键词搜索联动。

![筛选标签](docs/library-filters.png)
- **常用功能模板**：加密 DNS、企业 Wi-Fi、企业邮箱、内部 Web 入口、AirPrint、IKEv2 VPN、HTTP 代理、密码策略、企业 NTP、SCEP 证书注册。
- **模板来源**：模板定义在 `assets/js/templates.js`，由项目按常见部署场景手工整理，不来自第三方模板库；载荷字段和预设仍引用 Apple 内置 schema。模板只是起点，组织名、域名、服务器和凭据都需要替换。
- **表单编辑**：布尔开关、下拉选项、数字范围、密码显示/隐藏、数组列表、嵌套字典、Base64 文件上传、JSON 高级编辑、字段搜索。
- **实时校验**：必填项、整数范围、允许值、Base64、JSON、证书 UUID 引用、重复 UUID、加密 Wi-Fi 缺少凭据等。
- **敏感字段提示**：导出或签名前提示密码/Tokens 等敏感字段，并说明签名不加密字段值。
- **生成 `.mobileconfig`**：标准 XML plist，可直接下载或复制；支持导入已有的未签名 `.mobileconfig` 继续编辑。
- **构建注释**：导出和签名的 XML 顶部包含 `基于 HYAPL Profile Studio 构建(https://github.com/HuaYuanNET/HYAPL-Profile-Studio)` 注释。
- **本地 CMS 签名**：支持 `.p12/.pfx`，或上传/直接粘贴 PEM 证书 + RSA 私钥，使用 SHA-256 生成 CMS SignedData；私钥不上传、不写入 localStorage。
- **本地草稿**：自动保存到浏览器 localStorage，刷新不丢失；支持浅色/深色模式与移动端布局。
- **多语言**：中文、English、Français、Русский、Español、العربية；界面、载荷库字段、模板、校验提示、提示消息和构建注释都会随语言切换，阿拉伯语使用 RTL 布局。
- **配置分享**：顶栏「分享」生成带参数的 URL；可载入完整配置，并可选择默认/自定义证书签名和自动下载。自定义证书的 PEM 与证书链可随链接携带；私钥默认不写入链接，需显式开启「携带私钥」。

## 快速开始

### 直接打开

双击 `index.html`，或：

```bash
cd hyapl-profile-studio
python3 -m http.server 8000
# 打开 http://localhost:8000
```

> 建议使用本地 HTTP 服务而非 `file://`，以便浏览器正常处理文件选择和下载；应用本身没有后端请求。

### 编辑与导出

0. 也可以通过分享链接载入完整配置，见 [docs/url-parameters.md](docs/url-parameters.md)。
1. 点击「添加载荷」或从「模板库」开始。
2. 填写基础信息和字段；所有字段说明可在 `ⓘ` 中查看。
3. 点击「检查 / 预览」查看校验结果与最终 XML。
4. 点击「下载 .mobileconfig」导出未签名描述文件。

下载文件按 `PayloadIdentifier` 命名，例如 `com.example.profile.mobileconfig`；签名版为 `com.example.profile-signed.mobileconfig`。标识符为空时回退为 `profile.mobileconfig`。
5. 需要签名时点击「签名导出」，选择文件或直接粘贴证书内容。

## 签名说明

签名在浏览器本地完成，使用 [node-forge](https://github.com/digitalbazaar/forge)（已随项目放置于 `vendor/forge.min.js`）。

- 输出格式：**DER 编码的 CMS/PKCS#7 SignedData，SHA-256**，与 Apple `security cms -S -N` 的产品结构一致。
- 支持：PKCS#12（`.p12/.pfx`）或 PEM 证书 + RSA 私钥；可附带中间 CA / 根 CA 证书链。
- 不支持：ECDSA/Ed25519 私钥（当前 node-forge 版本仅支持 RSA）。
- **签名不等于受信任**：安装设备必须信任签名证书链。自签名证书通常需要先安装并信任根证书。
- **替换规则**：替换一个已签名描述文件时，必须使用**完全相同**的签名身份，否则设备会拒绝；通过 MDM 下发时不受此限制。
- 私钥只在当前页面内存中参与签名；关闭签名弹窗后会清除引用。请勿在共享设备上处理生产私钥。

默认签名身份：签名证书 CN `HYAPL Profile Studio`，Issuer `HYAPL CA`；O `HuaYuanNET`，OU `HYAPL`，C `HK`，有效期 `1999-12-31T23:59:59Z → 2099-12-31T23:59:59Z`，并随附 CA 证书链。私钥随前端公开，设备不会自动信任，不能作为生产身份。详见 [docs/default-signing.md](docs/default-signing.md)。

![默认签名](docs/default-signing.png)

![粘贴证书签名](docs/signing-paste.png)

Apple 官方说明：[Configuring multiple devices using profiles](https://developer.apple.com/documentation/devicemanagement/configuring-multiple-devices-using-profiles)。

## 数据来源

内置 `assets/js/data.js` 包含 114 个 Apple 官方载荷、1,955 个字段，字段名称、说明、默认值、允许值和平台可用性来自 Apple Device Management 文档。数据已随发行包提供，运行时不访问 Apple 文档或任何后端服务。

分享链接格式见 [docs/url-parameters.md](docs/url-parameters.md)。

![分享配置](docs/share.png)

内置模板来源与边界见 [docs/templates.md](docs/templates.md)。

![常用功能模板](docs/templates.png)

## 项目结构

```
hyapl-profile-studio/
├── index.html                 # 单页应用入口
├── assets/
│   ├── css/app.css            # 设计系统与视觉主题
│   └── js/
│       ├── app.js             # UI、事件、模板、导入导出流程
│       ├── data.js            # 内置 Apple 官方载荷库
│       ├── icons.js           # 内联 SVG 图标
│       ├── plist.js           # XML plist 序列化 / 解析
│       ├── profile.js         # 描述文件构建、校验、导入
│       ├── signer.js          # 本地 CMS 签名
│       ├── default-signing.js # 默认签名身份
│       ├── i18n.js            # 语言切换与 DOM 本地化
│       ├── i18n-data.js       # 六语翻译表
│       └── templates.js       # 常用功能模板
├── vendor/
│   ├── forge.min.js           # node-forge（本地引入）
│   └── LICENSE
├── docs/
│   ├── editor.png             # 界面截图
│   ├── library-filters.png    # 筛选界面
│   ├── signing-paste.png      # 粘贴证书签名
│   ├── default-signing.png    # 默认签名
│   ├── templates.png          # 模板列表
│   ├── share.png              # 配置分享
│   ├── templates.md           # 内置模板来源与说明
│   ├── default-signing.md     # 默认签名身份说明
│   └── url-parameters.md      # URL 参数
├── NOTICE.md                  # 数据来源与许可说明
├── LICENSE                    # MIT
├── README.md                  # 中文
├── README.en.md               # English
├── README.fr.md               # Français
├── README.ru.md               # Русский
├── README.es.md               # Español
└── README.ar.md               # العربية
```

发行包只包含运行所需文件，不包含测试证书、构建脚本或开发缓存。

## 已知限制

- 仅编辑 XML plist；不支持 Apple 二进制 plist 或已签名 CMS 文件的直接解包。
- 不支持 CMS 加密（`EncryptedPayloadContent`）。
- 签名仅支持 RSA；不代替 Apple Developer 的 MDM 签名证书或企业 CA 流程。
- 内置字段说明来自 Apple 官方英文文档；Apple 可能随系统版本调整字段，生产使用前请在测试设备验证。
- 自定义载荷不做字段级校验。

## 免责声明

本项目不是 Apple 官方产品，与 Apple Inc. 无隶属关系。Apple、iOS、iPadOS、macOS、tvOS、visionOS、watchOS 是 Apple Inc. 的商标。Apple 官方文档内容的版权归 Apple Inc.。本项目按来源整理字段结构并标注出处。代码的 MIT 许可不覆盖 Apple 文档正文或 Apple 商标；公开分发内置 Apple 描述前请确认适用条款。

代码以 MIT License 发布；`vendor/forge.min.js` 与 Apple 文档内容遵循其各自许可。

> 隐私提示：自动草稿保存在浏览器 localStorage 中，包含你在表单里填写的字段值（可能含 Wi-Fi 密码、账户密码等）。在共享设备上使用后，请清除浏览器站点数据。私钥与签名密码不会写入 localStorage。
