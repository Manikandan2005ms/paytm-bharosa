# Paytm Bharosa (भरोसा)

**"Your kirana already trusts you. Now Paytm can too."**
AI that turns kirana *udhaar* (informal shop credit) into verified credit history, and then into formal credit.

Team **Dooms** · Paytm Build for India AI Hackathon, Mumbai (20 Dec 2026) · Theme 3: *Credit: grow the book and the segments*

> Hackathon prototype. Not an official Paytm product. All shops, customers, UPI IDs and the lender integration are fictional or simulated.

![Demo – shopkeeper Soundbox, customer phone, lender & risk console](docs/screenshot.jpg)

📄 One-page pitch: [`docs/Bharosa_Pitch_Team_Dooms.pdf`](docs/Bharosa_Pitch_Team_Dooms.pdf)

---

## The problem
The neighbourhood kirana is India's largest informal "buy now, pay later" lender. It is also the one lender first-time digital users trust. Shopkeepers track udhaar on paper, chase dues awkwardly and carry 100% of the risk. Their customers repay reliably for years, yet stay invisible to credit bureaus. Paytm sees each shop's **payment inflows** (QR/Soundbox) but not its **udhaar outflows**, so this trust never becomes credit.

## The product loop
```
Shopkeeper speaks to the AI Soundbox ("Sunita tai che 320 udhaar, doodh ani atta")
  → AI turns speech into a structured entry          (customer, ₹, items, language)
  → customer confirms on their phone, one tap        (two-sided verified data + DPDP consent)
  → later UPI payment auto-matched to open dues      (only Paytm sees the inflow)
  → explainable Bharosa Score                        (reasons in the customer's language)
  → Paytm Postpaid offer, Key Fact Statement shown   (lender = regulated bank; Paytm = LSP)
  → next udhaar is paid by Postpaid                  (shop settled instantly; customer starts a bureau record)
  → graph AI blocks fake-udhaar fraud rings; the shop gets a receivables-based working-capital offer
```

## Where AI does the core job
| Step | AI | Without it |
|---|---|---|
| Voice → ledger entry | Claude structured output over code-mixed Hindi/Marathi/English (Latin or Devanagari) | Shopkeepers go back to paper; typed khata apps plateau |
| Old bahi-khata import | Claude vision reads handwritten ledger pages and backfills months of history | Cold start: no history, no score |
| UPI reconciliation | Fuzzy name/UPI ID/amount matching + Claude tie-break | Ledgers go stale; dues never auto-close |
| Bharosa Score | Explainable logistic model on 10 behavioural ledger features | No underwriting for new-to-credit users |
| Fraud and over-borrowing | Graph rules: shared devices, burst onboarding, round amounts, instant credit-seeking, cross-shop debt | Merchant–customer collusion farms credit lines |
| Collections | Claude writes polite, rule-bound vernacular reminders with part-payment options | Awkward, unscalable chasing |

## Run it
```bash
npm install
npm start            # → http://localhost:3000
npm test             # 8 unit tests: parsing, reconciliation, scoring, fraud rules
```
**Live AI (optional):** set `ANTHROPIC_API_KEY` (or sign in with `ant auth login`) before `npm start` to use Claude (`claude-opus-5-5`; override with `BHAROSA_MODEL`). Without credentials, or with `BHAROSA_OFFLINE=1`, the app uses a built-in offline rules engine, so the stage demo works even without Wi-Fi. The header badge shows which engine is active, and the console's "AI calls" panel logs every call.

**Voice:** the mic uses the browser's Web Speech API (Chrome/Edge; Marathi `mr-IN`, Hindi `hi-IN`, English `en-IN`). The Soundbox speaks confirmations with speech synthesis. Typing or the sample chips work everywhere.

## 3-minute demo script (buttons in the app header)
1. **Voice udhaar:** Marathi entry for Sunita → Soundbox confirms aloud; her phone gets a Confirm/Dispute request.
2. **Customer confirms:** the entry turns verified; a consent record appears in the DPDP log.
3. **UPI auto-match:** "SUNITA SANJAY PATIL" pays ₹200 → matched to her khata, oldest dues first; the Soundbox announces it.
4. **Import old bahi-khata:** a handwritten page for Imran (only 1.6 months on Paytm, not eligible) → 28 rows read → Imran confirms the history on his phone.
5. **Score → Postpaid:** Imran's history now qualifies → Hindi offer with reasons → Key Fact Statement → accept.
6. **Udhaar paid by Postpaid:** Imran's next purchase is paid via Postpaid → shop paid instantly, bureau reference created.
7. **Fraud ring:** 5 fake "customers" with round-number udhaar, confirmed from one phone → flagged red and blocked.

Also try: "Walk-in stranger ₹150" (correctly **not** matched to any khata), "Send polite reminder" for Raju (owes 3 shops), "Revoke data consent" on a phone.

## Architecture
```
public/               vanilla-JS three-pane demo (Soundbox · customer phone · lender/risk console)
server.js             Express API + Server-Sent Events for live updates across panes
lib/ai.js             Claude calls (structured JSON output, refusal fallback) + offline engine
lib/score.js          behavioural simulator, logistic regression, AUC & fairness, explanations
lib/reconcile.js      payment → customer matching and FIFO settlement
lib/fraud.js          graph fraud and over-borrowing rules
lib/credit.js         lender policy, Postpaid decision, Key Fact Statement, merchant loan sizing
lib/store.js          in-memory ledger, consents, credit lines; seed data; feature engineering
test/core.test.js     unit tests
```

## Responsible-AI and regulatory notes
- **Lending route:** Paytm acts as Lending Service Provider under the RBI (Digital Lending) Directions, 2025. A regulated lender (e.g. Postpaid partner Suryoday SFB) owns the credit policy, funds the loan and reports to bureaus. A KFS is shown before acceptance, with a cooling-off period.
- **DPDP Act 2023 / Rules 2025:** every customer confirmation is a logged, purpose-specific, revocable consent. Revoking it removes the data from scoring immediately. Other shops only ever see an aggregate signal.
- **Explainability and fairness (RBI FREE-AI aligned):** every score carries reasons; the model card reports AUC and approval rates by gender and language, which are deliberately **not** model inputs.
- **Honesty:** the score model is trained on a **synthetic** behavioural simulator (AUC ≈ 0.74 on holdout), because no public kirana-udhaar dataset exists. The 45-day pilot retrains it on consented real data before any lending decision.

## Pilot (45 days)
300 Soundbox kiranas in one Tier-3 district. **One metric that proves or kills it:** on-time first-cycle repayment of Bharosa-approved new-to-credit customers ≥ 95% (and ≥ Paytm's Postpaid baseline).

## License
MIT © 2026 Team Dooms
