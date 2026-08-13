***English** · [Español](README.es.md)*

# FitBook AI engine (code showcase)

A slice of the AI layer behind [FitBook](https://fitbook.cl), a training and
nutrition PWA with a built-in AI coach called Wallace.

This is not the product. It is a curated extract, published so the engineering
can be read and the unit tests can actually be run. The full application stays
private.

```bash
npm install
npm test        # 20 tests, 2 suites
npm run typecheck
```

Code comments are in Spanish, the language the project was written in.

---

## Why this slice

Most AI code in a portfolio shows one thing: an API call that returns text.
That part is easy. What decides whether an LLM feature holds up once real people
use it is cost, failure handling, abuse and privacy. This extract is where
FitBook deals with those.

## What is here

### Retrieval: `src/lib/ai/wallaceKb.ts` (11 tests)

The knowledge base is 262 tagged articles, around 560 KB. Sending all of it on
every message is not affordable, so the relevant few articles are retrieved by
keyword and tag, and only those reach the prompt.

There are no embeddings and no vector store, on purpose. The articles were
already tagged carefully, so matching on tags and titles performs well enough.
The trade-off and the upgrade path are written into the file rather than left
for someone to guess. Scoring is weighted by field: tags count 5, title 3,
summary 2, body 1, and the body only scores if the summary did not already
match. Then a threshold and top-k.

The part worth reading is the English to Spanish glossary. The knowledge base is
written and tagged in Spanish, so a question in English matches nothing on its
own. The word "protein" never appears in a Spanish tag. Every recognised English
token gets expanded into the vocabulary the articles actually use, before
anything is scored.

The comments also record what cannot go in that table. "Lower back" and "upper
back" are looked up one token at a time, so the phrase arrives already split.
Mapping the bare words would do more harm than leaving them alone.

### Context routing: `src/lib/ai/wallaceRouter.ts`

Every message used to load all of the user's data, including routines, sessions
and personal records, even for a question like "what is RPE?". This module reads
the last few user messages and works out which sections are actually needed.
Only those get queried. A purely theoretical question never touches the
database.

It is pure, with no I/O, so it tests directly. The trigger lists carry the real
cases that got past an earlier version. Someone asking "how did my last leg
session go?" is asking about past sessions without ever using the word
"session".

### History: `src/lib/ai/wallaceHistory.ts` (9 tests)

Storing the exchange with retention, bounded so a conversation cannot grow
without limit.

### Orchestration: `reference/api-chat-route.ts`

Read only. It depends on application modules that are not extracted here, so it
does not compile in this repository. It is included because it is where the
pieces meet.

Each provider carries an ordered list of models rather than a single one. Google
and Groq retire models often, and their rate limits are per model, so a 404, a
429 or a dropped connection falls through to the next candidate inside the same
request instead of killing the chat.

If the full prompt fails, the second attempt drops the user's personal data
while keeping the exercise catalog and the knowledge base. That is the first
suspect when one account fails repeatedly and another does not. Only after that
does it fall back to a minimal prompt.

Quota is consumed before the provider call and refunded if every provider fails.
Consuming afterwards would let two concurrent requests both pass the gate. The
cost of consuming first is having to give it back, which the refund path does.

There are two separate timers. The connection timeout is disarmed once headers
arrive, because a plain `AbortSignal.timeout()` would stay armed for the whole
stream and cut the response mid-sentence. The second one watches for silence: if
the provider stops sending bytes for 25 seconds partway through, the stream
closes cleanly with whatever arrived rather than hanging.

Input validation runs before the quota gate, with bounded roles, sizes and
message counts, so nobody injects a `system` turn or burns the quota with a
malformed request. Two different SSE shapes are parsed behind one interface,
Gemini's native `streamGenerateContent` and Groq's OpenAI-compatible format.

## What is deliberately not here

The 262 articles are not included. They are the curated content and the actual
asset. Neither is the system prompt, nor the builder that assembles a user's
data into context. Everything else in the product stays out too: workout
tracking, the routine builder, nutrition logging, coach accounts, the admin
panel.

`src/lib/search.ts` holds only the text normalisation the router needs, not
FitBook's full exercise search.

## Testing

The two suites here run standalone. The full private application has 121 test
files, and the approach behind them matters more than the count.

A green test is not evidence on its own. Rules get broken on purpose to check
the test goes red before the green is trusted. A test that derives its expected
value from the same function it is testing will pass while both halves break
together; that happened, it was caught, and the fix was to have the test work
out its reference independently.

Where behaviour is visual or physical, such as animation timing, pixel overflow
or clipping, it gets verified by measuring in a real browser. Asserting that a
CSS class is present proves nothing, because a mistyped animation name leaves
the class in place and does nothing at all.

---

## About

Built by Gustavo Farias, full-stack developer and AI application engineer in
Cambridge, Waikato, New Zealand.

- Live product: [fitbook.cl](https://fitbook.cl)
- GitHub: [github.com/tavooooo](https://github.com/tavooooo)
- LinkedIn: [gustavo-farias-dev](https://linkedin.com/in/gustavo-farias-dev)

Stack: Next.js 16, React 19, TypeScript, Supabase (Postgres with RLS), Prisma,
Gemini, Groq, Vitest.

## License

All rights reserved. See [LICENSE](LICENSE). Published for evaluation and
reading, not licensed for reuse.
