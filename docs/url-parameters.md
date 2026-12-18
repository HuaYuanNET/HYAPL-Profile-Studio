# 分享链接参数

页面只支持一种 URL 参数：`config`。

点击顶栏「分享」生成链接，格式为：

```text
https://example.com/?config=<base64url>
```

`config` 是 base64url 编码后的 JSON。

## 配置结构

```json
{
  "profile": {
    "schemaVersion": 1,
    "meta": {
      "name": "Office DNS",
      "identifier": "com.acme.dns",
      "organization": "Acme",
      "description": "Office DNS"
    },
    "payloads": []
  },
  "download": true,
  "sign": true,
  "certificate": "default"
}
```

- `profile`：完整描述文件草稿，包含基础信息、载荷顺序、启用状态和字段值
- `download`：可选布尔值；只有 `true` 会在打开链接后自动下载未签名版本
- `sign`：可选布尔值；只有 `true` 会启用签名
- `certificate`：`default` 或 `custom`，仅在 `sign: true` 时有效
- `certificatePem`：可选字符串；自定义证书的 PEM 内容，仅在 `certificate: "custom"` 时使用
- `certificateChain`：可选字符串；中间 CA / 根 CA 的 PEM 链，仅在 `certificate: "custom"` 时使用
- `privateKeyPem`：可选字符串；自定义证书对应的未加密私钥 PEM，仅在分享时显式开启「携带私钥」后写入
- `download` / `sign` 不接受 `1`、`"true"` 等非布尔值
- `certificate` 不接受其他值
- `certificatePem` / `certificateChain` / `privateKeyPem` 不接受非字符串值
- 不需要 `template`、`name`、`org` 等其他查询参数

## 行为

- 打开带 `config` 的链接后载入配置
- `sign: true` + `certificate: "default"`：自动用默认证书签名并下载签名版
- `sign: true` + `certificate: "custom"` + `certificatePem`：打开签名弹窗，预填证书和证书链，只要求提供私钥
- `sign: true` + `certificate: "custom"` + `certificatePem` + `privateKeyPem`：打开签名弹窗，预填证书、证书链和私钥，并自动读取签名身份，由用户确认后签名
- `sign: true` + `certificate: "custom"` 且没有 `certificatePem`：打开签名弹窗，由用户选择自己的证书
- `sign` 未设置或为 `false` 且 `download: true`：下载未签名版本
- 应用后清除查询参数，刷新不会覆盖后续编辑
- 自动下载可能被浏览器拦截，可手动点击「导出」

## 证书内容

分享链接可以携带自定义证书的 PEM 内容和证书链，方便接收方直接使用同一签名身份。默认不包含私钥；只有显式开启「携带私钥」后，私钥才会写入链接。

证书和私钥会显著增加链接长度。链接过长时，部分聊天工具可能截断，建议复制完整文本或通过受控渠道传递。

包含私钥的链接等同于签名凭据：任何获得链接的人都可以完成签名。只应通过受控渠道传递，并在使用后视为已暴露。

## 限制

- 仅支持完整分享配置，不支持模板 ID 或其他快捷参数
- URL 过长时可能被聊天工具截断
- 链接会进入浏览器历史记录，可能包含配置中的敏感字段，请使用受控渠道
- 证书内容是公开信息，但链接整体仍可能包含密码、Token 等敏感字段，不要公开分享
- 包含私钥的链接不能再视为普通分享链接，应按签名凭据管理
