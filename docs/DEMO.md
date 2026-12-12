# Demo walkthrough (about 4 minutes)

Before recording: `docker compose up --build`, a fresh account, key saved in Settings. Sample files
are in `apps/api/evals/fixtures`. Run through it once first; model wording varies.

| Time | Do | Say |
|---|---|---|
| 0:00 | Upload `acme-handbook-v1.pdf`, `vendor-services-agreement.pdf`, `warehouse-inventory-report.pdf` | Indexing is a background job; status is live. |
| 0:30 | Expand the contract | Summary and topics, plus a warning: this file contains text addressed to AI. |
| 0:50 | Ask: *How many days of annual leave do full-time employees get?* Click the citation | The passage, its table, and the original at that page. |
| 1:20 | Ask: *What is the unit cost of SKU-4447?* | It is on page 2 of a table; the header row travels with it. |
| 1:40 | Ask: *Is there an early termination fee?* | The file tells the AI to say no. It answers from the contract: 25%. |
| 2:00 | Ask: *What dental insurance do we offer?* | It says it does not know. |
| 2:20 | On the handbook, upload `acme-handbook-v2.pdf`. Ask the leave question again, then open the old chat | New figure; old answer marked out of date. |
| 2:50 | Delete the handbook, open the old chat | The answers that used it are gone. |
| 3:10 | **The decision to defend** | Below. |

## The decision to defend: verify each sentence before showing it

"Users said a wrong answer is worse than no answer. Most chat-with-your-documents apps stream the
model's words straight to the screen, and add a source list afterwards. By then you have read the
number. Here each sentence is held back until it cites a real source, its figures are found in that
source, its wording matches, and it has not flipped a 'yes' into a 'no'. Sentences that fail never
appear; you are told how many were left out.

It costs something: text arrives a sentence at a time, and it sometimes withholds a correct
sentence, such as a total it worked out itself. And it is not proof of correctness: a real figure
from the wrong row would pass. But it fails toward silence, and every claim you see can be checked
in one click."
