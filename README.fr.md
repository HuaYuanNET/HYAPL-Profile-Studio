# HYAPL Profile Studio · Éditeur de profils de configuration Apple

[中文](README.md) | [English](README.en.md) | **Français** | [Русский](README.ru.md) | [Español](README.es.md) | [العربية](README.ar.md)

GitHub : [HuaYuanNET/HYAPL-Profile-Studio](https://github.com/HuaYuanNET/HYAPL-Profile-Studio)

Un éditeur en ligne de profils de configuration Apple `.mobileconfig`, **entièrement front-end**. Aucun back-end, aucune installation : ouvrez la page web pour modifier, valider et exporter vos profils, puis les signer en **CMS/PKCS#7** avec votre propre certificat, directement dans le navigateur.

![Aperçu de l'éditeur](docs/editor.png)

## Fonctionnalités

- **Bibliothèque de charges utiles intégrée** : 114 charges utiles officielles Apple et 1 955 champs, tous issus de la documentation Apple Device Management.
- **Efficacité d'édition** : chaque charge utile peut être désactivée individuellement (elle n'est alors pas écrite dans le fichier exporté) ; le formulaire propose l'option « Afficher uniquement les champs remplis », la copie du nom de champ ou du JSON de la charge utile, ainsi que l'effacement des champs.
- **Suppression interdite** : une fois l'option activée, `PayloadRemovalDisallowed` est écrit et une charge utile « Mot de passe de suppression du profil » est ajoutée automatiquement ; un mot de passe est alors requis et demandé lors de la suppression du profil. Ce mécanisme n'est fiable que pour les profils signés installés manuellement ; sur les appareils gérés par MDM, c'est le MDM qui décide.
- **Bibliothèque de préréglages de charges utiles** : préréglages Wi-Fi, Mail, Exchange, CalDAV, CardDAV, Passcode, restrictions, VPN, SCEP, Web Clip, DNS, proxy, pare-feu, etc.
- **Filtres** : la bibliothèque de charges utiles se filtre par catégorie, plateforme et caractéristique, en combinaison avec la recherche par mot-clé.

![Étiquettes de filtre](docs/library-filters.png)
- **Modèles de fonctions courantes** : DNS chiffré, Wi-Fi d'entreprise, messagerie d'entreprise, portail web interne, AirPrint, VPN IKEv2, proxy HTTP, politique de mots de passe, NTP d'entreprise, inscription de certificat SCEP.
- **Origine des modèles** : les modèles sont définis dans `assets/js/templates.js` et ont été rédigés à la main par le projet à partir de scénarios de déploiement courants ; ils ne proviennent pas d'une bibliothèque de modèles tierce. Les champs et les préréglages de charges utiles s'appuient toujours sur le schéma intégré d'Apple. Un modèle n'est qu'un point de départ : le nom de l'organisation, le domaine, les serveurs et les identifiants doivent être remplacés.
- **Édition par formulaire** : commutateurs booléens, listes déroulantes, plages numériques, affichage/masquage des mots de passe, listes de tableaux, dictionnaires imbriqués, import de fichiers Base64, édition avancée du JSON, recherche de champs.
- **Validation en temps réel** : champs obligatoires, plages d'entiers, valeurs autorisées, Base64, JSON, références d'UUID de certificat, UUID en double, identifiants manquants pour un Wi-Fi chiffré, etc.
- **Alerte sur les champs sensibles** : avant l'export ou la signature, les champs sensibles (mots de passe, jetons, etc.) sont signalés, avec la précision que la signature ne chiffre pas les valeurs des champs.
- **Génération de `.mobileconfig`** : plist XML standard, téléchargeable ou copiable directement ; un `.mobileconfig` existant non signé peut être importé pour poursuivre l'édition.
- **Commentaire de build** : le XML exporté et signé commence par le commentaire `Créé avec HYAPL Profile Studio (https://github.com/HuaYuanNET/HYAPL-Profile-Studio)`.
- **Signature CMS locale** : prise en charge des fichiers `.p12/.pfx`, ou d'un certificat PEM + clé privée RSA importé ou collé directement, avec génération d'un CMS SignedData en SHA-256 ; la clé privée n'est ni envoyée ni écrite dans localStorage.
- **Brouillon local** : enregistrement automatique dans le localStorage du navigateur, conservé après un rafraîchissement ; thèmes clair/sombre et mise en page mobile.
- **Multilingue** : 中文, English, Français, Русский, Español, العربية ; l'interface, les champs de la bibliothèque de charges utiles, les modèles, les messages de validation, les notifications et le commentaire de build suivent la langue choisie, l'arabe utilisant une mise en page RTL.
- **Partage de configuration** : le bouton « Partager » de la barre supérieure génère une URL paramétrée ; elle permet de charger une configuration complète, avec signature par certificat par défaut ou personnalisé et téléchargement automatique en option. Le PEM et la chaîne de certificats d'un certificat personnalisé peuvent être transportés dans le lien ; la clé privée n'y est pas incluse par défaut et nécessite l'activation explicite de l'option « Inclure la clé privée ».

## Démarrage rapide

### Ouverture directe

Double-cliquez sur `index.html`, ou :

```bash
cd hyapl-profile-studio
python3 -m http.server 8000
# Ouvrir http://localhost:8000
```

> Il est conseillé d'utiliser un service HTTP local plutôt que `file://`, afin que le navigateur gère correctement la sélection de fichiers et les téléchargements ; l'application elle-même n'effectue aucune requête vers un back-end.

### Édition et export

0. Il est également possible de charger une configuration complète depuis un lien de partage, voir [docs/url-parameters.md](docs/url-parameters.md).
1. Cliquez sur « Ajouter une charge utile » ou partez de la « Bibliothèque de modèles ».
2. Renseignez les informations de base et les champs ; la description de chaque champ est disponible dans `ⓘ`.
3. Cliquez sur « Vérifier / Aperçu » pour consulter le résultat de la validation et le XML final.
4. Cliquez sur « Télécharger le .mobileconfig » pour exporter un profil non signé.

Le fichier téléchargé est nommé d'après `PayloadIdentifier`, par exemple `com.example.profile.mobileconfig` ; la version signée est `com.example.profile-signed.mobileconfig`. Si l'identifiant est vide, le nom revient à `profile.mobileconfig`.
5. Pour signer, cliquez sur « Export signé », puis choisissez un fichier ou collez directement le contenu du certificat.

## Signature

La signature est effectuée localement dans le navigateur, avec [node-forge](https://github.com/digitalbazaar/forge) (fourni avec le projet dans `vendor/forge.min.js`).

- Format de sortie : **CMS/PKCS#7 SignedData encodé en DER, SHA-256**, avec une structure identique à celle produite par `security cms -S -N` d'Apple.
- Pris en charge : PKCS#12 (`.p12/.pfx`) ou certificat PEM + clé privée RSA ; chaîne de certificats CA intermédiaires / racine facultative.
- Non pris en charge : clés privées ECDSA/Ed25519 (la version actuelle de node-forge ne gère que RSA).
- **Signer ne signifie pas être approuvé** : l'appareil qui installe le profil doit faire confiance à la chaîne de certificats de signature. Un certificat auto-signé nécessite généralement l'installation et l'approbation préalables du certificat racine.
- **Règle de remplacement** : pour remplacer un profil déjà signé, il faut utiliser **exactement** la même identité de signature, sinon l'appareil refuse le profil ; cette restriction ne s'applique pas aux profils distribués via MDM.
- La clé privée ne participe à la signature que dans la mémoire de la page courante ; la référence est effacée à la fermeture de la fenêtre de signature. N'utilisez pas de clé privée de production sur un appareil partagé.

Identité de signature par défaut : CN du certificat de signature `HYAPL Profile Studio`, Issuer `HYAPL CA` ; O `HuaYuanNET`, OU `HYAPL`, C `HK`, validité `1999-12-31T23:59:59Z → 2099-12-31T23:59:59Z`, avec la chaîne de certificats CA jointe. La clé privée étant publiée avec le front-end, les appareils ne lui accordent pas automatiquement leur confiance : elle ne peut pas servir d'identité de production. Voir [docs/default-signing.md](docs/default-signing.md).

![Signature par défaut](docs/default-signing.png)

![Signature par collage de certificat](docs/signing-paste.png)

Documentation officielle Apple : [Configuring multiple devices using profiles](https://developer.apple.com/documentation/devicemanagement/configuring-multiple-devices-using-profiles).

## Sources des données

Le fichier intégré `assets/js/data.js` contient 114 charges utiles officielles Apple et 1 955 champs ; les noms, descriptions, valeurs par défaut, valeurs autorisées et disponibilités par plateforme proviennent de la documentation Apple Device Management. Les données sont livrées avec le paquet de distribution ; à l'exécution, l'application n'accède ni à la documentation Apple ni à un service back-end.

Le format des liens de partage est décrit dans [docs/url-parameters.md](docs/url-parameters.md).

![Partage de configuration](docs/share.png)

L'origine et les limites des modèles intégrés sont décrites dans [docs/templates.md](docs/templates.md).

![Modèles de fonctions courantes](docs/templates.png)

## Structure du projet

```
hyapl-profile-studio/
├── index.html                 # Point d'entrée de l'application monopage
├── assets/
│   ├── css/app.css            # Système de design et thème visuel
│   └── js/
│       ├── app.js             # Interface, événements, modèles, flux d'import/export
│       ├── data.js            # Bibliothèque intégrée de charges utiles officielles Apple
│       ├── icons.js           # Icônes SVG en ligne
│       ├── plist.js           # Sérialisation / analyse du plist XML
│       ├── profile.js         # Construction, validation et import du profil de configuration
│       ├── signer.js          # Signature CMS locale
│       ├── default-signing.js # Identité de signature par défaut
│       ├── i18n.js            # Changement de langue et localisation du DOM
│       ├── i18n-data.js       # Tables de traduction en six langues
│       └── templates.js       # Modèles de fonctions courantes
├── vendor/
│   ├── forge.min.js           # node-forge (copie locale)
│   └── LICENSE
├── docs/
│   ├── editor.png             # Capture d'écran de l'interface
│   ├── library-filters.png    # Interface de filtrage
│   ├── signing-paste.png      # Signature par collage de certificat
│   ├── default-signing.png    # Signature par défaut
│   ├── templates.png          # Liste des modèles
│   ├── share.png              # Partage de configuration
│   ├── templates.md           # Origine et description des modèles intégrés
│   ├── default-signing.md     # Description de l'identité de signature par défaut
│   └── url-parameters.md      # Paramètres d'URL
├── NOTICE.md                  # Sources des données et licences
├── LICENSE                    # MIT
├── README.md                  # 中文
├── README.en.md               # English
├── README.fr.md               # Français
├── README.ru.md               # Русский
├── README.es.md               # Español
└── README.ar.md               # العربية
```

Le paquet de distribution ne contient que les fichiers nécessaires à l'exécution : ni certificats de test, ni scripts de build, ni caches de développement.

## Limites connues

- Seul le plist XML est édité ; le déballage direct des plists binaires Apple ou des fichiers CMS déjà signés n'est pas pris en charge.
- Le chiffrement CMS (`EncryptedPayloadContent`) n'est pas pris en charge.
- La signature ne prend en charge que RSA ; elle ne remplace ni les certificats de signature MDM d'Apple Developer, ni les processus d'autorité de certification (CA) d'entreprise.
- Les descriptions de champs intégrées proviennent de la documentation officielle Apple en anglais ; Apple peut faire évoluer les champs selon les versions du système. Vérifiez le profil sur un appareil de test avant toute utilisation en production.
- Les charges utiles personnalisées ne font l'objet d'aucune validation au niveau des champs.

## Avertissement

Ce projet n'est pas un produit officiel d'Apple et n'est pas affilié à Apple Inc. Apple, iOS, iPadOS, macOS, tvOS, visionOS et watchOS sont des marques d'Apple Inc. Le contenu de la documentation officielle Apple est protégé par le droit d'auteur d'Apple Inc. Ce projet organise la structure des champs d'après les sources et en indique l'origine. La licence MIT du code ne couvre ni le texte de la documentation Apple ni les marques d'Apple ; vérifiez les conditions applicables avant de distribuer publiquement des profils Apple intégrés.

Le code est publié sous MIT License ; `vendor/forge.min.js` et le contenu de la documentation Apple relèvent de leurs licences respectives.

> Remarque sur la confidentialité : le brouillon automatique est conservé dans le localStorage du navigateur et contient les valeurs saisies dans le formulaire (mots de passe Wi-Fi, mots de passe de comptes, etc.). Après utilisation sur un appareil partagé, effacez les données de site du navigateur. Les clés privées et les mots de passe de signature ne sont jamais écrits dans localStorage.
