# HYAPL Profile Studio · Apple Configuration Profile Editor

[中文](README.md) | **English** | [Français](README.fr.md) | [Русский](README.ru.md) | [Español](README.es.md) | [العربية](README.ar.md)

GitHub: [HuaYuanNET/HYAPL-Profile-Studio](https://github.com/HuaYuanNET/HYAPL-Profile-Studio)

A **pure front-end** online editor for Apple `.mobileconfig` configuration profiles. No backend and no installation—just open the page to edit, validate, and export, and to sign with **CMS/PKCS#7** locally in the browser using your own certificate.

![Editor preview](docs/editor.png)

## Features

- **Built-in payload library**: 114 official Apple payloads and 1,955 fields, all taken from Apple's Device Management documentation.
- **Editing efficiency**: Payloads can be disabled individually (they are then left out of the exported file); forms support "show only filled fields"; field names and payload JSON can be copied, and fields can be cleared.
- **Prevent removal**: When enabled, this writes `PayloadRemovalDisallowed` and automatically adds a "Profile Removal Password" payload; the password must be supplied before removal is prompted for. This is only reliable for signed, manually installed profiles; MDM-managed devices are controlled by the MDM.
- **Payload preset library**: Presets for Wi-Fi, Mail, Exchange, CalDAV, CardDAV, Passcode, Restrictions, VPN, SCEP, Web Clip, DNS, Proxy, Firewall, and more.
- **Filtering**: The payload library can be filtered by category, platform, and features, and filtering works together with keyword search.

![Filter tags](docs/library-filters.png)
- **Common feature templates**: Encrypted DNS, enterprise Wi-Fi, enterprise email, internal web portal, AirPrint, IKEv2 VPN, HTTP proxy, password policy, enterprise NTP, SCEP certificate enrollment.
- **Template sources**: Templates are defined in `assets/js/templates.js` and curated by the project for common deployment scenarios; they do not come from a third-party template library. Payload fields and presets still reference Apple's built-in schema. Templates are only a starting point—organization name, domain, servers, and credentials all need to be replaced.
- **Form editing**: Boolean switches, dropdown options, numeric ranges, password show/hide, array lists, nested dictionaries, Base64 file upload, advanced JSON editing, and field search.
- **Real-time validation**: Required fields, integer ranges, allowed values, Base64, JSON, certificate UUID references, duplicate UUIDs, encrypted Wi-Fi without credentials, and more.
- **Sensitive field warnings**: Before exporting or signing, the app warns about sensitive fields such as passwords and tokens, and notes that signing does not encrypt field values.
- **Generating `.mobileconfig`**: Standard XML plist that can be downloaded or copied directly; existing unsigned `.mobileconfig` files can be imported to continue editing.
- **Build comment**: The XML produced by export and signing begins with the comment `Built with HYAPL Profile Studio (https://github.com/HuaYuanNET/HYAPL-Profile-Studio)`.
- **Local CMS signing**: Supports `.p12/.pfx`, or uploading/pasting a PEM certificate + RSA private key, and produces CMS SignedData with SHA-256; the private key is never uploaded and is never written to localStorage.
- **Local drafts**: Saved automatically to browser localStorage and preserved across refreshes; light/dark mode and mobile layouts are supported.
- **Multilingual**: 中文, English, Français, Русский, Español, العربية; the interface, payload library fields, templates, validation messages, hint messages, and build comment all switch with the language, and Arabic uses an RTL layout.
- **Configuration sharing**: The "Share" button in the top bar generates a URL with parameters; it can load a complete configuration, and can optionally sign with the default or a custom certificate and download automatically. A custom certificate's PEM and certificate chain can travel with the link; the private key is not written into the link by default and requires explicitly enabling "include private key".

## Quick start

### Open directly

Double-click `index.html`, or:

```bash
cd hyapl-profile-studio
python3 -m http.server 8000
# open http://localhost:8000
```

> Using a local HTTP server rather than `file://` is recommended so the browser can handle file selection and downloads properly; the app itself makes no backend requests.

### Editing and exporting

0. A complete configuration can also be loaded from a share link; see [docs/url-parameters.md](docs/url-parameters.md).
1. Click "Add Payload" or start from the "Template Library".
2. Fill in the basic information and fields; every field description is available under `ⓘ`.
3. Click "Check / Preview" to see the validation results and the final XML.
4. Click "Download .mobileconfig" to export the unsigned profile.

Downloaded files are named after `PayloadIdentifier`, for example `com.example.profile.mobileconfig`; the signed version is `com.example.profile-signed.mobileconfig`. When the identifier is empty, it falls back to `profile.mobileconfig`.
5. To sign, click "Sign and Export" and select a file or paste the certificate contents directly.

## Signing

Signing happens locally in the browser, using [node-forge](https://github.com/digitalbazaar/forge) (bundled with the project at `vendor/forge.min.js`).

- Output format: **DER-encoded CMS/PKCS#7 SignedData, SHA-256**, matching the product structure of Apple's `security cms -S -N`.
- Supported: PKCS#12 (`.p12/.pfx`), or a PEM certificate + RSA private key; intermediate CA / root CA certificate chains can be attached.
- Not supported: ECDSA/Ed25519 private keys (the current node-forge version supports RSA only).
- **Signing is not the same as being trusted**: The installing device must trust the signing certificate chain. Self-signed certificates usually have to be installed and trusted first.
- **Replacement rules**: To replace a signed profile, the **exact same** signing identity must be used, otherwise the device will reject it; this restriction does not apply when distributing through MDM.
- The private key takes part in signing only in the memory of the current page; the reference is cleared when the signing dialog is closed. Do not handle production private keys on shared devices.

Default signing identity: signing certificate CN `HYAPL Profile Studio`, Issuer `HYAPL CA`; O `HuaYuanNET`, OU `HYAPL`, C `HK`, validity `1999-12-31T23:59:59Z → 2099-12-31T23:59:59Z`, with the CA certificate chain attached. The private key is shipped publicly with the front end, so devices will not trust it automatically, and it must not be used as a production identity. See [docs/default-signing.md](docs/default-signing.md) for details.

![Default signing](docs/default-signing.png)

![Paste certificate signing](docs/signing-paste.png)

Apple's official documentation: [Configuring multiple devices using profiles](https://developer.apple.com/documentation/devicemanagement/configuring-multiple-devices-using-profiles).

## Data sources

The built-in `assets/js/data.js` contains 114 official Apple payloads and 1,955 fields; field names, descriptions, default values, allowed values, and platform availability come from Apple's Device Management documentation. The data ships with the release package, and nothing accesses Apple's documentation or any backend service at runtime.

The share link format is described in [docs/url-parameters.md](docs/url-parameters.md).

![Sharing a configuration](docs/share.png)

For the sources and limits of the built-in templates, see [docs/templates.md](docs/templates.md).

![Common feature templates](docs/templates.png)

## Project structure

```
hyapl-profile-studio/
├── index.html                 # Single-page application entry
├── assets/
│   ├── css/app.css            # Design system and visual theme
│   └── js/
│       ├── app.js             # UI, events, templates, import/export flows
│       ├── data.js            # Built-in official Apple payload library
│       ├── icons.js           # Inline SVG icons
│       ├── plist.js           # XML plist serialization / parsing
│       ├── profile.js         # Profile construction, validation, import
│       ├── signer.js          # Local CMS signing
│       ├── default-signing.js # Default signing identity
│       ├── i18n.js            # Language switching and DOM localization
│       ├── i18n-data.js       # Six-language translation tables
│       └── templates.js       # Common feature templates
├── vendor/
│   ├── forge.min.js           # node-forge (bundled locally)
│   └── LICENSE
├── docs/
│   ├── editor.png             # Interface screenshot
│   ├── library-filters.png    # Filter interface
│   ├── signing-paste.png      # Paste certificate signing
│   ├── default-signing.png    # Default signing
│   ├── templates.png          # Template list
│   ├── share.png              # Configuration sharing
│   ├── templates.md           # Sources and notes for the built-in templates
│   ├── default-signing.md     # Default signing identity notes
│   └── url-parameters.md      # URL parameters
├── NOTICE.md                  # Data sources and licensing notes
├── LICENSE                    # MIT
├── README.md                  # 中文
├── README.en.md               # English
├── README.fr.md               # Français
├── README.ru.md               # Русский
├── README.es.md               # Español
└── README.ar.md               # العربية
```

The release package contains only the files needed to run; it does not include test certificates, build scripts, or development caches.

## Known limitations

- Only XML plists can be edited; directly unpacking Apple binary plists or already-signed CMS files is not supported.
- CMS encryption (`EncryptedPayloadContent`) is not supported.
- Signing supports RSA only; it does not replace an Apple Developer MDM signing certificate or an enterprise CA process.
- The built-in field descriptions come from Apple's official English documentation; Apple may change fields between OS versions, so verify on test devices before production use.
- Custom payloads are not validated at the field level.

## Disclaimer

This project is not an official Apple product and is not affiliated with Apple Inc. Apple, iOS, iPadOS, macOS, tvOS, visionOS, and watchOS are trademarks of Apple Inc. Copyright in Apple's official documentation content belongs to Apple Inc. This project organizes field structures from those sources and credits them. The MIT license for the code does not cover the body of Apple's documentation or Apple's trademarks; confirm the applicable terms before publicly distributing the built-in Apple profiles.

The code is released under the MIT License; `vendor/forge.min.js` and Apple documentation content follow their respective licenses.

> Privacy note: Automatic drafts are saved in browser localStorage and contain the field values you enter in the form (which may include Wi-Fi passwords, account passwords, and so on). After using the app on a shared device, clear the browser's site data. Private keys and signing passwords are never written to localStorage.
