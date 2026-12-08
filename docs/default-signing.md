# 默认签名身份

编辑器内置一个默认签名身份，用于在未提供自己的证书时直接签名。

## 签名证书

- Subject CN：`HYAPL Profile Studio`
- Issuer CN：`HYAPL CA`
- O：`HuaYuanNET`
- OU：`HYAPL`
- C：`HK`
- 有效期：`1999-12-31T23:59:59Z` → `2099-12-31T23:59:59Z`
- 公钥：RSA 2048 bit
- 摘要：SHA-256
- CA：`FALSE`
- KeyUsage：`digitalSignature`
- ExtendedKeyUsage：`codeSigning`

## 随附 CA

- Subject / Issuer CN：`HYAPL CA`
- O：`HuaYuanNET`
- OU：`HYAPL`
- C：`HK`
- 有效期：`1999-12-31T23:59:59Z` → `2099-12-31T23:59:59Z`
- 公钥：RSA 2048 bit
- CA：`TRUE`
- KeyUsage：`keyCertSign`、`cRLSign`

签名证书的 Issuer 是 CA，签名证书的 Subject 与 CA 不同。CA 证书会随签名身份一起加载，并写入 CMS 证书链。

## 使用方式

![默认签名](default-signing.png)

签名弹窗默认选中「默认签名」，打开后即读取该身份，不需要额外确认。也可以切换到 PKCS#12、上传 PEM 或粘贴证书模式。

## 安全说明

- 私钥随前端代码公开，不是秘密，不能作为可信生产身份
- 设备不会自动信任该 CA 或签名证书
- 生产环境应使用自己的证书
- 默认身份只用于让签名流程开箱可用

## 技术说明

- 时间按 UTC 显示，避免本地时区把 `1999-12-31` 显示成 `2000-01-01`
- 2099 年使用 GeneralizedTime 编码
- 证书序列号为正的 128-bit 随机值
- 签名证书的 Authority Key Identifier 指向随附 CA，可用 `openssl verify` 校验
