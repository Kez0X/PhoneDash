# PhoneDash — améliorations à faire

Liste établie le 19 décembre 2026, pour la session de l'après-midi.

## Avant tout (5 min, côté Luka)
- [ ] **Réduire les droits de l'app PhoneDash sur la Freebox** : Freebox OS → Paramètres de la Freebox → Gestion des accès → onglet Applications → PhoneDash → tout décocher (TV, enregistrements, fichiers, contacts, appels, VM, téléchargements). Le tableau de bord n'en a pas besoin.
- [x] Fermer et rouvrir l'app « Dashboard » sur le téléphone du bureau pour prendre la dernière version, et vérifier l'affichage en plein écran.
- [ ] Renommer dans Freebox OS les deux « Fire TV Stick » (salon / chambre).

## Tableau de bord
- [x] Écran selon la présence (Pixel de Luka ou iPhone d'Alexandrine sur le Wi-Fi) + MacroDroid : Matin 7 h, Nuit 22 h à 1 %, Passage la nuit (100 % 5 min), Retour maison. Verrouillage retiré, apps sensibles désinstallées.
- [x] Défilement automatique : sauter la page Trafic quand il n'y a aucune alerte.
- [x] Agenda : trait de l'heure actuelle + « Prochain » rendez-vous sur l'Accueil.
- [x] Défilement toutes les 30 s.
- [x] Mode nuit 22 h → 7 h (écran noir, heure en gris ; aperçu avec #nuit).
- [ ] Sport : se remplira quand les séances seront saisies dans Pingo.
- [ ] Consommation d'électricité (Linky / compte Enedis, solution gratuite à choisir).
- [ ] Déployer le relais Supabase depuis le dépôt (connexion de la CLI Supabase) au lieu de l'éditeur web.

## Réseau / Freebox
- [ ] Bloqueur de pub pour toute la maison :
  - A. AdGuard DNS (94.140.14.14 / 94.140.15.15) dans le DHCP de la box : simple, sans statistiques ;
  - B. AdGuard Home sur le ThinkPad sans écran, avec le nombre de pubs bloquées sur le tableau de bord.
- [ ] VPN WireGuard de la Freebox (Freebox OS → Serveur VPN → WireGuard) + app WireGuard sur le téléphone perso.
- [ ] Basculer les visiteurs sur le Wi-Fi invité : changer le mot de passe principal, puis reconnecter nos appareils.

## Téléphone perso et maison
- [ ] 2-3 widgets Android sur le téléphone perso (le brancher au PC en USB).
- [ ] Assistant vocal relié au téléphone : choisir lequel.

## PrepMyMeal
- [ ] Choisir le menu de la semaine prochaine → liste de courses partagée.
- [ ] Ajouter de nouvelles recettes au catalogue.

## À faire le 22/12
- [ ] Chat ntfy : mot de passe obligatoire pour les actions (agenda, lancer sur le PC, musique) ; les questions restent libres.
- [ ] Chat ntfy : Alfred doit toujours tutoyer (il a écrit « Souhaitez-vous »).
- [ ] Caler les seuils chuchoté / fort sur les relevés « [style …] » des journaux.
- [ ] PC fixe (Windows) : lui apprendre à ouvrir les films (commande « ouvrir »).
- [ ] Plus tard : envoyer des fichiers des PC via ntfy (dossiers autorisés, pièce jointe ≤ 15 Mo ou lien temporaire).
- [ ] Relier Alfred aux PC pour des tâches plus larges (avec la sécurité à 3 niveaux décidée le 20/12).
- [ ] Sécuriser les communications (chat ntfy, commandes vers les PC, relais).
- [ ] Disque dur des films branché sur la Freebox + plateforme pour les regarder sur tous les appareils.
- [ ] Ouvrir films / séries / plateformes sur la télé du salon (Fire TV Stick salon).
- [ ] Choisir l'appareil où démarrer (PC portable, PC fixe, télé du salon) depuis le tableau de bord ET depuis ntfy (mot de passe).
- [ ] Revue de la solution par un agent extérieur : est-ce la bonne, limites actuelles, améliorations, comparaison avec « skydive » (à préciser).
- [ ] Affiner les réglages des discussions avec Alfred.

## À faire le 23/12 (noté le 22/12 au soir)
- [x] Vérifier les affiches dans l'appli « Nos films » sur le Pixel (correctif v118) ; sinon déboguer avec window.__posterErr.
- [x] Secret Supabase PC_TOPIC (ajouté par Luka ?) → tester « PC portable » depuis l'appli des téléphones.
- [ ] Installer l'appli sur le Pixel d'Alexandrine (lien, Installer l'application, VLC, identifiants freebox).
- [x] (écrit OK, voix à tester) Tester Alfred à la voix / par écrit avec un film du disque (film_disque).
- [ ] Choisir les dossiers à copier sur le portable (137 Go libres ; Maman + Film Luka + Divers ≈ 51 Go).
- [ ] Télé du salon : modèle de la Fire TV (Paramètres → Ma Fire TV → À propos) ; PC fixe : lecture des films du disque.
- [ ] Reprise des séries partagée entre les appareils.
- [x] Commandes PC signées (agent Windows à mettre à jour). - [ ] Suite de la revue : un seul appel Gemini (rapidité), tâches larges sur les PC.


## Fait le 23/12 (fin de matinée)
- [x] Alfred rapide (un seul appel son → Gemini) + secours ancien chemin
- [x] Films du disque sur le PC portable (lecture SMB directe)
- [x] Recherche unifiée disque + Arte / france.tv / TF1+ / M6+ / Netflix
- [x] Télé du salon : Termux sur le Poco (hub/salon.py) → Fire TV (ADB) → VLC. Testé : Fairy Tail lancé depuis le Pixel
- [ ] Termux:Boot (relancer le relais de salon après un redémarrage du Poco)
- [ ] Pause / volume de la télé dans l'appli
- [ ] PC fixe (agent Windows : lecture disque + signature)
- [ ] Appli sur le Pixel d'Alexandrine
