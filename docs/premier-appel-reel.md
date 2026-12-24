# Premier appel réel : la liste d'essais

But : confirmer sur un vrai téléphone ce qui n'a été vérifié que contre le faux Twilio, avec le moins de crédit possible. Compter 6 appels, environ 12 minutes de ligne, soit autour de 1,10 $ d'après les tarifs du README (hors location du numéro).

## 1. Avant d'appeler (0 $)

- [ ] Node 22.13 ou plus récent est installé (nodejs.org), puis `npm i -g pnpm@12.6.0` et `pnpm install`.
- [ ] `pnpm typecheck` et `pnpm test` passent.
- [ ] Le compte Twilio a été passé en payant avec le code promo : ConversationRelay n'est pas disponible sur un compte d'essai.
- [ ] La recharge automatique est désactivée dans la console Twilio.
- [ ] Un numéro +44 est actif. Vérifier dans la console s'il faut des justificatifs, pour le +44 comme pour le +33.
- [ ] Une limite de dépense est fixée côté Gemini.
- [ ] Un tunnel est ouvert vers le port 8000, par exemple `ngrok http 8000`.

Dans `.env` (jamais dans git, jamais dans une conversation) :

- [ ] `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_API_KEY`, `TWILIO_API_SECRET` : les vraies valeurs.
- [ ] `TWILIO_PHONE_NUMBERS` : les vrais numéros.
- [ ] `TWILIO_VOICE_PUBLIC_DOMAIN` : le domaine du tunnel, sans `https://`.
- [ ] `TWILIO_SYNC_SERVICE_SID` : vide pour ces essais. La valeur d'exemple activerait Sync avec un service inexistant.
- [ ] `TWILIO_VALIDATE_SIGNATURE=1`, `SMS_ENABLED=0`, `RELAY_DEBUG=1`, `MAX_CALL_DURATION_SECONDS=180`.
- [ ] `LLM_PROVIDER=mock` pour les appels 1 à 4, `gemini` pour les appels 5 et 6.

Dans la console Twilio, sur le numéro :

- [ ] **A call comes in** : `https://<domaine>/twiml` (POST)
- [ ] **Call status changes** : `https://<domaine>/status-callback` (POST)

Démarrer avec `pnpm --filter @echospar/server start`, et non `dev:server` : le mode `dev` redémarre à chaque fichier enregistré et coupe l'appel. Vérifier que `https://<domaine>/health` répond.

**Si un appel échoue deux fois de suite, arrêter et lire le journal.** Ne pas rappeler en boucle.

## 2. Les appels

Garder le même serveur allumé du début à la fin : sans Sync, la mémoire des appels disparaît quand il s'arrête.

### Appel 1 : la voix change-t-elle ? (`[SPIKE-1]`, 1 min)

Dire : *« I want to defend my quantum thesis »*, écouter la réponse, raccrocher.

- [ ] L'accueil est complet et audible.
- [ ] La voix change entre le standard et Professor Curie.
- [ ] Journal : `voice change confirmed`.
- [ ] Journal : des lignes `[Relay]` avec `agentSpeaking` et `clientSpeaking`. **Recopier leur format exact.** Le code attend `"value":"on"` ou `"off"`.

Si la voix ne change pas, s'arrêter là : c'est le seul point qui remet l'architecture en cause (solution de repli L2, `docs/architecture.md`).

### Appel 2 : couper la parole (2 min)

Même phrase d'entrée. Pendant que Curie parle, l'interrompre avec une vraie phrase. Plus tard, dire seulement « mm-hm » pendant qu'elle parle.

- [ ] Elle se tait vite quand on l'interrompt.
- [ ] Sa réponse suivante tient compte de ce qui a été dit.
- [ ] « mm-hm » ne la coupe pas.

### Appel 3 : les silences (2 min)

Même phrase d'entrée, puis se taire. Après la relance, parler pendant 20 secondes sans s'arrêter. Puis se taire jusqu'au bout.

- [ ] La relance arrive environ 8 s après la fin de sa phrase, pas pendant.
- [ ] Aucune relance pendant la longue réponse.
- [ ] L'au revoir est entendu en entier avant la coupure.

### Appel 4 : ne rien dire du tout (1 min)

- [ ] Une relance, un au revoir, puis la ligne se coupe toute seule.
- [ ] La console Twilio montre l'appel terminé, et `/health` indique `activeCalls: 0`.

### Appel 5 : une vraie conversation (3 min, `LLM_PROVIDER=gemini`)

Passer `LLM_PROVIDER` à `gemini` et redémarrer. Défendre un vrai sujet sur 4 ou 5 échanges, puis dire *« I am done »*.

- [ ] Les réponses sont courtes, dans le personnage et sans symbole lu à voix haute.
- [ ] Noter `latency` dans `/health` (p50 et p95).
- [ ] Noter aussi le ressenti : le vrai délai comprend en plus la reconnaissance et la synthèse vocales.
- [ ] La phrase de fin est entendue en entier.

### Appel 6 : la revanche (3 min)

Rappeler du même téléphone, sans redémarrer le serveur. En cours d'appel, dire *« Can we switch to French »*, continuer en français, puis finir par *« oublie-moi »*.

- [ ] L'accueil dit « Welcome back » et Curie revient sur le point faible.
- [ ] La voix et la compréhension passent en français.
- [ ] La suppression de l'historique est confirmée à voix haute.

## 3. Relevé

| Appel | Date | Durée | Coût | Résultat | À corriger |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |
| 4 | | | | | |
| 5 | | | | | |
| 6 | | | | | |

Format exact des signaux `[Relay]` :

Latence p50 / p95 :

Ne rien coller ici qui contienne un numéro de téléphone ou une clé : ce dépôt est public. Reporter ensuite le résultat de `[SPIKE-1]` dans `docs/decision-log.md`.

## 4. Après

- [ ] Remettre `RELAY_DEBUG=0`, arrêter le serveur et le tunnel.
- [ ] Relever le crédit restant dans la console.
- [ ] Prochains essais : le SMS (`pnpm spike:sms`) et l'appel depuis le navigateur (`pnpm spike:webrtc`).
