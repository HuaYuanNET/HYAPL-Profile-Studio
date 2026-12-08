# HYAPL Profile Studio · Editor de perfiles de configuración de Apple

[中文](README.md) | [English](README.en.md) | [Français](README.fr.md) | [Русский](README.ru.md) | **Español** | [العربية](README.ar.md)

GitHub: [HuaYuanNET/HYAPL-Profile-Studio](https://github.com/HuaYuanNET/HYAPL-Profile-Studio)

Un editor en línea de perfiles de configuración `.mobileconfig` de Apple **totalmente en el front-end**. No necesita backend ni instalación: abre la página web para editar, validar y exportar, y realiza la **firma CMS/PKCS#7** localmente en el navegador con tu propio certificado.

![Vista previa del editor](docs/editor.png)

## Funciones

- **Biblioteca de payloads integrada**: 114 payloads oficiales de Apple y 1.955 campos, todos ellos procedentes de la documentación de Apple Device Management.
- **Eficiencia de edición**: los payloads se pueden desactivar por separado (no se escriben en el archivo exportado); el formulario admite «mostrar solo los campos rellenados», copiar el nombre de un campo o el JSON del payload y vaciar campos.
- **Prohibir la eliminación**: al activarlo se escribe `PayloadRemovalDisallowed` y se añade automáticamente el payload «Contraseña de eliminación del perfil»; será necesario introducir la contraseña para que se solicite al eliminar. Solo es fiable en perfiles firmados e instalados manualmente; en los dispositivos gestionados por MDM, el control corresponde al MDM.
- **Biblioteca de payloads predefinidos**: Wi-Fi, correo, Exchange, CalDAV, CardDAV, Passcode, restricciones de acceso, VPN, SCEP, Web Clip, DNS, proxy, firewall, etc.
- **Filtrado**: la biblioteca de payloads se filtra por categoría, plataforma y característica, y se combina con la búsqueda por palabras clave.

![Etiquetas de filtrado](docs/library-filters.png)
- **Plantillas de funciones habituales**: DNS cifrado, Wi-Fi corporativo, correo corporativo, portal web interno, AirPrint, VPN IKEv2, proxy HTTP, política de contraseñas, NTP corporativo, alta de certificados SCEP.
- **Origen de las plantillas**: las plantillas se definen en `assets/js/templates.js` y el proyecto las ha elaborado manualmente a partir de escenarios de despliegue habituales; no proceden de una biblioteca de plantillas de terceros. Los campos de payload y los ajustes predefinidos siguen haciendo referencia al esquema integrado de Apple. Las plantillas son solo un punto de partida: el nombre de la organización, el dominio, los servidores y las credenciales deben sustituirse.
- **Edición mediante formulario**: interruptores booleanos, opciones desplegables, rangos numéricos, mostrar/ocultar contraseñas, listas de arrays, diccionarios anidados, carga de archivos Base64, edición avanzada de JSON y búsqueda de campos.
- **Validación en tiempo real**: campos obligatorios, rangos de enteros, valores permitidos, Base64, JSON, referencias a UUID de certificados, UUID duplicados, Wi-Fi cifrado sin credenciales, etc.
- **Avisos de campos sensibles**: antes de exportar o firmar se avisa de los campos sensibles, como contraseñas o Tokens, y se indica que la firma no cifra los valores de los campos.
- **Generación de `.mobileconfig`**: plist XML estándar que se puede descargar o copiar directamente; permite importar un `.mobileconfig` sin firmar existente para seguir editándolo.
- **Comentario de compilación**: la parte superior del XML exportado y firmado incluye el comentario `Creado con HYAPL Profile Studio (https://github.com/HuaYuanNET/HYAPL-Profile-Studio)`.
- **Firma CMS local**: admite `.p12/.pfx`, o bien cargar o pegar directamente un certificado PEM + una clave privada RSA, y usa SHA-256 para generar un CMS SignedData; la clave privada no se sube ni se escribe en localStorage.
- **Borrador local**: se guarda automáticamente en el localStorage del navegador y no se pierde al actualizar la página; incluye modo claro/oscuro y diseño adaptado a dispositivos móviles.
- **Multiidioma**: 中文, English, Français, Русский, Español y العربية; la interfaz, los campos de la biblioteca de payloads, las plantillas, los avisos de validación, los mensajes de aviso y el comentario de compilación cambian según el idioma, y el árabe usa un diseño RTL.
- **Compartir configuración**: el botón «Compartir» de la barra superior genera una URL con parámetros; permite cargar la configuración completa y elegir la firma con un certificado predeterminado o personalizado, además de la descarga automática. El PEM y la cadena de certificados del certificado personalizado pueden viajar en el enlace; la clave privada no se escribe en el enlace de forma predeterminada y hay que activar explícitamente «incluir clave privada».

## Inicio rápido

### Abrir directamente

Haz doble clic en `index.html`, o ejecuta:

```bash
cd hyapl-profile-studio
python3 -m http.server 8000
# Abrir http://localhost:8000
```

> Se recomienda usar un servidor HTTP local en lugar de `file://` para que el navegador gestione correctamente la selección y la descarga de archivos; la aplicación no realiza ninguna petición al backend.

### Edición y exportación

0. También puedes cargar la configuración completa mediante un enlace para compartir; consulta [docs/url-parameters.md](docs/url-parameters.md).
1. Pulsa «Añadir payload» o empieza desde la «Biblioteca de plantillas».
2. Rellena la información básica y los campos; la descripción de todos los campos está disponible en `ⓘ`.
3. Pulsa «Comprobar / Vista previa» para ver el resultado de la validación y el XML final.
4. Pulsa «Descargar .mobileconfig» para exportar el perfil sin firmar.

El archivo descargado se nombra según `PayloadIdentifier`, por ejemplo `com.example.profile.mobileconfig`; la versión firmada es `com.example.profile-signed.mobileconfig`. Si el identificador está vacío, se usa `profile.mobileconfig`.
5. Si necesitas firmar, pulsa «Firmar y exportar» y selecciona un archivo o pega directamente el contenido del certificado.

## Firma

La firma se realiza localmente en el navegador con [node-forge](https://github.com/digitalbazaar/forge) (incluido en el proyecto en `vendor/forge.min.js`).

- Formato de salida: **CMS/PKCS#7 SignedData con codificación DER y SHA-256**, con la misma estructura de producto que `security cms -S -N` de Apple.
- Compatible con: PKCS#12 (`.p12/.pfx`) o certificado PEM + clave privada RSA; se puede adjuntar la cadena de certificados de CA intermedia / CA raíz.
- No compatible con: claves privadas ECDSA/Ed25519 (la versión actual de node-forge solo admite RSA).
- **Firmar no significa que sea de confianza**: el dispositivo que instala el perfil debe confiar en la cadena de certificados de firma. Normalmente, los certificados autofirmados requieren instalar y confiar primero en el certificado raíz.
- **Regla de sustitución**: al sustituir un perfil ya firmado se debe usar **exactamente la misma** identidad de firma; de lo contrario, el dispositivo lo rechazará. Esta restricción no se aplica a la distribución mediante MDM.
- La clave privada solo interviene en la firma en la memoria de la página actual; al cerrar el diálogo de firma se borra la referencia. No gestiones claves privadas de producción en dispositivos compartidos.

Identidad de firma predeterminada: CN del certificado de firma `HYAPL Profile Studio`, Issuer `HYAPL CA`; O `HuaYuanNET`, OU `HYAPL`, C `HK`, validez `1999-12-31T23:59:59Z → 2099-12-31T23:59:59Z`, con la cadena de certificados de CA adjunta. La clave privada se distribuye públicamente con el front-end, los dispositivos no confiarán en ella automáticamente y no puede usarse como identidad de producción. Consulta [docs/default-signing.md](docs/default-signing.md).

![Firma predeterminada](docs/default-signing.png)

![Firma pegando el certificado](docs/signing-paste.png)

Documentación oficial de Apple: [Configuring multiple devices using profiles](https://developer.apple.com/documentation/devicemanagement/configuring-multiple-devices-using-profiles).

## Origen de los datos

El archivo integrado `assets/js/data.js` contiene 114 payloads oficiales de Apple y 1.955 campos; los nombres de los campos, las descripciones, los valores predeterminados, los valores permitidos y la disponibilidad por plataforma proceden de la documentación de Apple Device Management. Los datos se incluyen en el paquete de distribución y, en tiempo de ejecución, no se accede a la documentación de Apple ni a ningún servicio de backend.

El formato de los enlaces para compartir se describe en [docs/url-parameters.md](docs/url-parameters.md).

![Compartir configuración](docs/share.png)

El origen y los límites de las plantillas integradas se explican en [docs/templates.md](docs/templates.md).

![Plantillas de funciones habituales](docs/templates.png)

## Estructura del proyecto

```
hyapl-profile-studio/
├── index.html                 # Punto de entrada de la aplicación de una página
├── assets/
│   ├── css/app.css            # Sistema de diseño y tema visual
│   └── js/
│       ├── app.js             # UI, eventos, plantillas, flujos de importación/exportación
│       ├── data.js            # Biblioteca integrada de cargas útiles oficiales de Apple
│       ├── icons.js           # Iconos SVG en línea
│       ├── plist.js           # Serialización / análisis de XML plist
│       ├── profile.js         # Creación, validación e importación de perfiles
│       ├── signer.js          # Firma CMS local
│       ├── default-signing.js # Identidad de firma predeterminada
│       ├── i18n.js            # Cambio de idioma y localización del DOM
│       ├── i18n-data.js       # Tablas de traducción en seis idiomas
│       └── templates.js       # Plantillas de funciones comunes
├── vendor/
│   ├── forge.min.js           # node-forge (incluido localmente)
│   └── LICENSE
├── docs/
│   ├── editor.png             # Captura de la interfaz
│   ├── library-filters.png    # Interfaz de filtros
│   ├── signing-paste.png      # Firma pegando el certificado
│   ├── default-signing.png    # Firma predeterminada
│   ├── templates.png          # Lista de plantillas
│   ├── share.png              # Compartir configuración
│   ├── templates.md           # Origen y notas de las plantillas integradas
│   ├── default-signing.md     # Notas sobre la identidad de firma predeterminada
│   └── url-parameters.md      # Parámetros de URL
├── NOTICE.md                  # Fuentes de datos y notas de licencia
├── LICENSE                    # MIT
├── README.md                  # 中文
├── README.en.md               # English
├── README.fr.md               # Français
├── README.ru.md               # Русский
├── README.es.md               # Español
└── README.ar.md               # العربية
```

El paquete de distribución solo incluye los archivos necesarios para ejecutarse, sin certificados de prueba, scripts de compilación ni cachés de desarrollo.

## Limitaciones conocidas

- Solo se edita plist XML; no se admite el desensamblado directo de plist binario de Apple ni de archivos CMS ya firmados.
- No se admite el cifrado CMS (`EncryptedPayloadContent`).
- La firma solo admite RSA; no sustituye al certificado de firma MDM de Apple Developer ni a los procesos de CA empresarial.
- Las descripciones de campos integradas proceden de la documentación oficial de Apple en inglés; Apple puede modificar los campos según la versión del sistema, por lo que conviene verificarlos en dispositivos de prueba antes de usarlos en producción.
- Los payloads personalizados no se validan a nivel de campo.

## Aviso legal

Este proyecto no es un producto oficial de Apple y no tiene relación de afiliación con Apple Inc. Apple, iOS, iPadOS, macOS, tvOS, visionOS y watchOS son marcas registradas de Apple Inc. Los derechos de autor del contenido de la documentación oficial de Apple pertenecen a Apple Inc. Este proyecto organiza la estructura de campos a partir de las fuentes y cita su procedencia. La licencia MIT del código no cubre el texto de la documentación de Apple ni las marcas de Apple; antes de distribuir públicamente perfiles de Apple incluidos, confirma las condiciones aplicables.

El código se publica bajo la licencia MIT License; `vendor/forge.min.js` y el contenido de la documentación de Apple se rigen por sus respectivas licencias.

> Aviso de privacidad: el borrador automático se guarda en el localStorage del navegador e incluye los valores de los campos que rellenas en el formulario (pueden contener contraseñas de Wi-Fi, contraseñas de cuentas, etc.). Si lo usas en un dispositivo compartido, borra los datos de sitio del navegador después. La clave privada y la contraseña de firma no se escriben en localStorage.
