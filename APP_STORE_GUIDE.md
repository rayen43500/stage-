# Publier Solid'Aid sur l'App Store

Ce guide liste ce qui est déjà en place dans le code, puis ce qu'il reste à faire dans App Store Connect.

## Déjà en place dans le code

| Règle Apple | Ce qui est fait |
|---|---|
| 2.3.10 – pas de mention d'autres plateformes | Plus aucune mention de « Google Play » dans l'app. |
| 5.1.1 – textes de permission précis | Localisation, appareil photo et photos ont un texte en français avec un exemple. Les textes génériques en anglais (Face ID, micro, localisation « toujours », mouvement) sont retirés de l'`Info.plist`. |
| 5.1.1(v) – suppression du compte | Profil → « RGPD & Compte » → « Supprimer mon compte et mes données ». |
| 5.1.1 – politique de confidentialité | Dans l'app (accueil, inscription, profil) et en ligne : https://solidaid.fr/privacy.html (mentionne iOS, Plans d'Apple, App Store, IDFA). |
| 1.2 – contenu généré par les utilisateurs | Conditions d'utilisation avec tolérance zéro, acceptées à l'inscription et avant chaque signalement. Filtre automatique des insultes (serveur). Bouton « Signaler un contenu abusif » (associations). Blocage d'un compte par l'admin (statut « Bloqué » : accès coupé). Contact visible dans l'app. |
| Manifeste de confidentialité | `ios.privacyManifests` dans `app.json` (UserDefaults, FileTimestamp, DiskSpace, SystemBootTime). Pas de pistage. |
| Chiffrement à l'export | `ITSAppUsesNonExemptEncryption = false` (HTTPS uniquement) : plus de question à chaque envoi. |
| Icône | `assets/icon-ios.png`, 1024×1024, sans transparence. |
| 2.1 – stabilité | Délai réseau porté à 70 s et réveil du serveur au lancement (le serveur Render gratuit se met en veille). |

## Avant le build

1. **Serveur** : déployer la dernière version sur Render (blocage des comptes, filtre des textes, index géographiques).
2. **Recommandé pendant la revue** : passer Render en offre payante (Starter). L'offre gratuite met jusqu'à une minute à se réveiller : un testeur Apple qui attend sur l'écran de connexion peut refuser l'app (règle 2.1).
3. **Modération** : la règle 1.2 impose de traiter les signalements d'abus sous 24 h. Quelqu'un doit consulter l'espace admin chaque jour.

## Build et envoi

```bash
cd client
eas build --platform ios --profile production
eas submit --platform ios
```

Le numéro de build iOS part de `1` (`ios.buildNumber`) et s'incrémente automatiquement en production.

## App Store Connect

### Informations de l'app
- **URL de confidentialité** : https://solidaid.fr/privacy.html
- **URL d'assistance** : https://solidaid.fr
- **Catégorie** : Style de vie (ou Social).
- **Captures d'écran** : iPhone 6,9" obligatoires. Pas de captures iPad (`supportsTablet: false`).

### Confidentialité de l'app (« App Privacy »)
Pistage : **Non**. Pour chaque donnée ci-dessous : liée à l'utilisateur, finalité « Fonctionnalité de l'app » :

| Catégorie Apple | Données |
|---|---|
| Coordonnées | Nom, adresse e-mail, numéro de téléphone, adresse postale (structures) |
| Localisation | Localisation précise (point choisi sur la carte) |
| Contenu utilisateur | Photos, autre contenu (description des signalements et des dons) |
| Identifiants | Identifiant utilisateur |

### Classification par âge
- Contenu généré par les utilisateurs : **Oui** (modéré).
- Le reste : **Aucun**.

### Informations pour la revue (à coller en anglais)
Créer deux comptes de démonstration **déjà validés** par l'admin (un citoyen, une association), puis coller :

```
Solid'Aid lets people in Paris report a person in difficulty (e.g. a homeless person)
so that the nearest non-profit association can help. Shops can also donate unsold food.

Demo accounts:
- Citizen:     <email> / <password>
- Association: <email> / <password>

How to test:
- Without an account: home screen > "Signaler" > place the pin on the map > send.
- Association account: "Carte" tab shows reports on Apple Maps; tap a pin for details.

User-generated content (Guideline 1.2):
- Users accept the Terms of Use (zero tolerance) at sign-up and before each report.
- Offensive words are filtered automatically on the server.
- Associations can flag abusive content ("Signaler un contenu abusif").
- Admins review flags within 24 hours and can block accounts.
- Reports are never public: only the assigned association and admins see them.

Location is only used while the app is open, to place a report on the map.
The app does not replace emergency services; emergency numbers are shown in the app.
Account deletion: Profile > "RGPD & Compte" > "Supprimer mon compte et mes données".
```
