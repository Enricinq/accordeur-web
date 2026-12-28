# Accordeur web

Accordeur pour guitare classique (Mi La Ré Sol Si Mi) et banjo ténor irlandais (Sol Ré La Mi, GDAE).
Application web sans dépendance ni étape de compilation, installable sur l'écran d'accueil et utilisable hors ligne.

- Sélection de la corde sur le manche ; cadran de ±50 cents : trop bas à gauche, juste à midi, trop haut à droite.
- Diapason de 432 à 446 Hz, zone verte de ±2, 3, 5 ou 10 cents, écart en cents ou en Hz, écran maintenu allumé.
- **Confidentialité** : le son est analysé sur l'appareil, sans enregistrement ni envoi. La politique de sécurité
  de la page (CSP) interdit toute connexion vers un autre serveur. Le micro est libéré quand la page n'est plus à l'écran.

## Organisation

| Chemin | Rôle |
|---|---|
| `docs/` | Le site publié tel quel par GitHub Pages |
| `docs/tuner-core.js` | Calcul : cordes, YIN, gardes d'octave et de sous-harmonique, secteurs, libellés |
| `docs/audio-input.js`, `docs/capture-worklet.js` | Capture du micro |
| `docs/app.js` | Interface et réglages |
| `docs/sw.js` | Fonctionnement hors ligne |
| `tests/` | Tests du calcul sur signaux de synthèse |

## Développer

```sh
node --test tests/*.test.mjs
python3 -m http.server -d docs 8000   # http://localhost:8000 ; le micro exige https ou localhost
```

À chaque publication, changer `VERSION` dans `docs/sw.js` et `docs/app.js` : sinon les appareils
gardent la version en cache.

## Crédits

Algorithme YIN : A. de Cheveigné et H. Kawahara, *YIN, a fundamental frequency estimator for speech and music*,
JASA, 2002. Icône générée avec Gemini.
