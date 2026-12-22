# ⚠️ SPOILERS — Challenge solutions

> [!CAUTION]
> **Stop here if you want to solve the challenges yourself.**
> Every file in this folder is a complete, step-by-step solution. Reading one ruins the challenge.
> Use the hints on the in-app **Score Board** first; they get more specific each time you open one.

This folder holds one writeup per challenge, named `<challenge-id>.md`. Each writeup explains the goal, a full walkthrough, why the vulnerability works (pointing to the `// VULN(<id>)` code), how to fix it, and references.

The app never links to these files, and the scoreboard API never sends their paths to the browser.

Contributors: use the writeup template in [CONTRIBUTING.md](../../CONTRIBUTING.md#writeup-template-docsspoilersidmd) and add a row below when your challenge lands.

## Index

| Difficulty | ID | Title | Category | Writeup |
|---|---|---|---|---|
| 1★ | `hidden-admin-route` | Behind the tunnel | broken-access-control | [read](hidden-admin-route.md) |
| 1★ | `idor-scouting-notes` | Peeking at the dugout | broken-access-control | [read](idor-scouting-notes.md) |
| 1★ | `user-enumeration-login` | Who's on the team sheet? | authentication | [read](user-enumeration-login.md) |
| 1★ | `verbose-error-stack-trace` | Post-match interview | error-handling | [read](verbose-error-stack-trace.md) |
| 2★ | `ai-system-prompt-leak` | Overheard team talk | llm-system-prompt-leakage | [read](ai-system-prompt-leak.md) (needs a real LLM) |
| 2★ | `mass-assignment-player-ratings` | Self-scouted wonderkid | mass-assignment | [read](mass-assignment-player-ratings.md) |
| 2★ | `negative-bid` | Paid to take him | business-logic | [read](negative-bid.md) |
| 2★ | `open-redirect-share-link` | Long ball over the top | broken-access-control | [read](open-redirect-share-link.md) |
| 2★ | `sqli-player-search` | Offside trap | injection | [read](sqli-player-search.md) |
| 2★ | `stored-xss-player-bio` | Diving in the box | xss | [read](stored-xss-player-bio.md) |
| 3★ | `ai-poisoned-bio` | The poisoned bio | llm-prompt-injection | [read](ai-poisoned-bio.md) (needs a real LLM) |
| 3★ | `ai-scout-data-disclosure` | Loose lips in the press room | llm-sensitive-disclosure | [read](ai-scout-data-disclosure.md) (needs a real LLM) |
| 3★ | `csrf-accept-offer` | Signed without reading | csrf | [read](csrf-accept-offer.md) |
| 3★ | `jwt-weak-secret` | Forged captain's armband | authentication | [read](jwt-weak-secret.md) |
| 3★ | `mass-assignment-budget` | Bottomless transfer kitty | mass-assignment | [read](mass-assignment-budget.md) |
| 3★ | `weak-password-hashing` | Cracked shin pads | cryptographic-failures | [read](weak-password-hashing.md) |
| 4★ | `fixtures-lock-bypass` | Late run in behind | business-logic | [read](fixtures-lock-bypass.md) |
| 4★ | `leaderboard-tampering` | Fixing the table | business-logic | [read](leaderboard-tampering.md) |
| 4★ | `race-bid-budget` | Deadline-day double deal | race-condition | [read](race-bid-budget.md) |

When a writeup is added, replace "writeup pending" with a link, for example `[read](idor-scouting-notes.md)`.
