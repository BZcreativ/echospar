🇫🇷 **Français** | 🇬🇧 [English](README.md)

# EchoSpar

**Les conversations les plus exigeantes au monde, à portée d'un appel téléphonique.**

Un simulateur d'entraînement contradictoire, conçu **Twilio-first** pour le **Twilio Voice AI Hackathon** (Track 2 — *The Voice-First NPC*).

Les appelants composent un vrai numéro **britannique (`+44`)** ou **français (`+33`)** — ou cliquent sur **Call Now** depuis le navigateur via le **Twilio Voice JS SDK** — passent par un standard IA d'inspiration vintage (*The Switchboard*), puis défendent une idée, une thèse ou un pitch startup face à **Professor Curie**, **Socrates** ou **The Investor**. Pendant l'appel, un **Shadow Evaluator** asynchrone diffuse en direct un score sur 4 dimensions (*Clarté, Preuves, Logique, Résilience*) vers un tableau de bord **Twilio Sync**. Après l'appel, EchoSpar envoie un **débrief SMS** (avec opt-in explicite) et mémorise le point faible de l'appelant pour la prochaine revanche.

---

## Construit avec Twilio (Architecture Twilio-First)

| Ressource Twilio | Rôle dans EchoSpar |
| :--- | :--- |
| **Twilio Agent Connect (`2.8.0`)** | Socle serveur Voix & SMS (`relay-only` dès J1 → **Conversation Orchestrator + Conversation Memory** en Semaine 2), annulation d'interruptions éprouvée (`handleInterruptMessage()`), `SMSChannel`. |
| **ConversationRelay** | STT/TTS temps réel, voix natives **Google TTS** (`Journey`/`Neural2` + SSML, alternative `Amazon` Polly ou bascule multilingue `fr-FR` — **aucun besoin d'ElevenLabs**), changement de voix à chaud (`config` via `cr-config.ts`), gestion des interruptions (`interrupt`). |
| **Twilio Conversation Memory** | Continuité narrative entre appels (`memoryMode: 'once'` en Voix pour éviter tout surcoût de latence par tour ; `'always'` en SMS pour `"REMATCH"`). |
| **Twilio Sync** | `Document` temps réel (`session:{callSid}`) pour la jauge *Case Strength Meter* + `Map` persistante (`echospar:callers`, limitée aux 5 dernières sessions), remplaçant Supabase et le SSE maison. |
| **Twilio Programmable Messaging** | Débrief SMS opt-in post-appel et suite `"REMATCH"` par SMS sur numéros longs UK/FR (sans blocage A2P 10DLC US). |
| **Twilio Voice JS SDK** | Bouton **Call Now** gratuit dans le navigateur pour les juges internationaux (coût inférieur aux appels PSTN). |
| **Twilio Conversational Intelligence** | QA post-appel optionnel (flag `CI_ENABLED=1` pour l'enregistrement démo). |

```mermaid
flowchart LR
  Caller["Appelant (Tél. UK/FR ou Voice SDK navigateur)"] -->|PSTN / WebRTC| Twilio["Twilio Programmable Voice + ConversationRelay"]
  Twilio <-->|"WSS JSON (jeton HMAC) + config voix"| Server["apps/server (Fastify + TAC 2.8.0 sur Fly.io/Railway)"]
  Server <-->|"Streaming tokens"| LLM["LLMProvider (mock | openai | gemini)"]
  Server -.->|"Async (cap=1, ne bloque jamais la voix)"| Eval["Shadow Evaluator"]
  Server <-->|"memoryMode: once (Voix) / always (SMS)"| Mem["Twilio Conversation Memory"]
  Eval -->|"Case Strength (EMA)"| Sync["Twilio Sync (Doc + Map)"]
  Sync <-->|"Jeton 15 min (Zero-PII)"| Web["apps/web (Dashboard Next.js + /live)"]
  Server -->|"Débrief opt-in"| SMS["Twilio Messaging (SMSChannel)"]
```

---

## Démarrage rapide (0 € de crédit Twilio)

Prérequis : **Node.js `>=22.13.0`** et **pnpm `>=12`**.

```bash
git clone https://github.com/BZcreativ/echospar.git
cd echospar
pnpm install
cp .env.example .env
pnpm typecheck
pnpm test
pnpm sim -- --demo          # Lance 2 appels simulés : Curie + interruption + verdict + revanche (0 $)
pnpm dev:web                # Dashboard sur http://localhost:3000 (données fixture hors ligne)
```

---

## Structure du monorepo

```text
echospar/
├─ packages/shared/       # Contrats J1 gelés (schémas Zod, personas, état, verdict, interface LLM)
├─ apps/server/           # Fastify + twilio-agent-connect@2.8.0 (conteneur permanent Fly.io/Railway)
├─ apps/web/              # Dashboard Next.js App Router + Twilio Sync + bouton Voice JS SDK
├─ scripts/               # Simulateur CLI gratuit + scripts de vérification [SPIKE-1..3]
└─ docs/                  # Architecture, journal de décisions et répartition E1/E2/E3
```

---

## Répartition d'équipe (E1 / E2 / E3) & Règles

> **Dates clés :** demande du **code promo Twilio de 25 $** dès maintenant (**pause des fêtes du 23 déc au 4 jan** — les comptes d'essai gratuits n'incluent *pas* ConversationRelay ni Agent Connect). **Expiration des codes promo : 25 jan 2027 à 17h00 PT.** Date limite de soumission : **25 jan 2027 à 17h00 PT** (objectif interne : **24 jan, 20h00 GMT**). Jugement : **4 – 16 fév 2027** (prévoir ~25–40 $ de solde réel pour garder la démo active).

### Règles de collaboration
- **`packages/shared/` est GELÉ** — toute modification de contrat/schéma nécessite l'accord des 3 membres.
- Branches de travail : `feat/e1-...`, `feat/e2-...`, `feat/e3-...` → PR vers `main`.
- **Ne jamais commiter `.env`** ni aucune clé Twilio/LLM (dépôt **public**).
- **TTS :** voix natives Twilio **Google TTS** (`en-GB-Neural2-B`, `en-GB-Journey-F`, `en-GB-Journey-D`, `en-US-Journey-D`) — aucun compte ElevenLabs requis.
- **Pause des fêtes (23 déc – 4 jan) :** itérer sur les prompts, la machine d'état et l'UI via `pnpm sim` + fixtures Sync (0 $ de crédit Twilio consommé).

### Voies de travail (voir aussi [docs/workstreams.md](docs/workstreams.md))
- **E1 — Voix & Plateforme TAC** (`apps/server/src/{voice,state,security,messaging}/`, `index.ts`, `scripts/spike-*.ts`) : configuration console Twilio UK/FR + geo-permissions + alerte budget 5 $, `[SPIKE-1]` changement de voix à chaud via `cr-config.ts` (`ngrok`), `[SPIKE-2]` test SMS UK/FR, signatures `X-Twilio-Signature`, authentification WS HMAC, déploiement Fly.io/Railway, `[SPIKE-3]` WebRTC Voice JS SDK.
- **E2 — IA, Personas, Mémoire & Évaluateur** (`apps/server/src/{ai,store}/`, `scripts/cli-sim.ts`) : réglage des 4 prompts (< 45 mots/tour, zéro markdown), adaptateur LLM (`openai` / `gemini`), calibration du Shadow Evaluator (tolérant aux fautes STT/accents), câblage **Conversation Orchestrator + Conversation Memory** (`once` Voix / `always` SMS) et commande `"forget me"`.
- **E3 — Web, Twilio Sync, Voice SDK & Démo** (`apps/web/**`, `README*.md`, `docs/architecture.md`) : page d'accueil UK/FR + instructions juges, dashboard temps réel `/live/[sessionId]` + nettoyage `doc.close()`, intégration `CallButton.tsx` (`@twilio/voice-sdk`), vidéo YouTube publique **< 3 min** (cible 2:30–2:45) et soumission Devpost.

---

## Coût estimé pour un appel de 3 minutes

| Poste | Estimation |
| :--- | :--- |
| ConversationRelay (3 min × ~0,07 $) | ~0,210 $ |
| Minutes opérateur (voix) | ~0,026 $ |
| Conversation Memory (génération + 1 rappel) | ~0,010 $ |
| LLM (PNJ + Shadow Evaluator asynchrone) | ~0,020 $ |
| Débrief SMS (opt-in) | ~0,008 $ |
| **Total par appel de 3 min** | **~0,274 $** |

Protections actives : durée max 5 min (recommandé 3 min pendant le jugement), max 5 appels simultanés, limite horaire par appelant, et mode dégradé `SAFE_MODE=1`.

---

## Confidentialité & Sécurité
* L'annonce d'ouverture signale que les voix sont générées par IA **et** qu'une note du dernier appel est conservée (*« say 'forget me' anytime »*).
* La Map Twilio Sync stocke uniquement un hash **HMAC-SHA256 à clé** (`ECHO_HASH_SALT` côté serveur), les scores structurés et un court `weakest_objection` — aucun numéro brut, nom ou audio enregistré.
* Les jetons navigateur Twilio Sync ont un TTL de 15 min, générés uniquement par `apps/server` avec des clés `session:{id}` opaques (`SyncGrant` couvre le Service Sync entier, pas une clé unique).
* Validation `X-Twilio-Signature` active sur `/status-callback` et `/twiml/voice-sdk` (+ jeton HMAC sur la connexion WS ConversationRelay).
* Les débriefs SMS requièrent un opt-in verbal explicite dans l'état `VERDICT_WRAPUP`.

* **Bilingue EN / FR (`+44` → EN, `+33` → FR) :** bascule de langue à chaud via `language` + `config` ConversationRelay (`fr-FR-Journey-F` / `fr-FR-Journey-D`). Le débrief SMS suit la langue de l'appel ; le Shadow Evaluator et le dashboard restent unifiés en anglais pour les juges.
* **Stratégie 3 comptes (3 × 25 $) :** Twilio interdit le cumul de codes promo dans un seul Billing Group — **Compte A** (spikes E1), **Compte B** (Memory/Orchestrator E2), **Compte C** (Prod/Démo propre, Auto-Recharge OFF, ~25–30 $ de solde backup pour le jugement **4–16 fév**, cap 3 min).
* **Démo YouTube (≤ 2:35) :** Appel 1 `+44` EN (Switchboard → Curie, interruption, jauge Sync, SMS) → Appel 2 `+33` **FR** (même numéro appelant → Curie rappelle le point faible en `fr-FR-Journey-F` → *Convaincant*) → 30s d'architecture Twilio.

## Licence
[MIT](LICENSE)
