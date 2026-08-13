***English** · [Español](README.es.md)*

# FitBook — AI engine (code showcase)

Extract from the AI layer of **[FitBook](https://fitbook.cl)**, a production
training & nutrition PWA with a built-in AI coach ("Wallace").

This repository is **not the product**. It is a curated slice of the AI code,
published so the engineering can be read and the unit tests actually run. The
full application is private.

```bash
npm install
npm test        # 20 tests, 2 suites
npm run typecheck
```

> Code comments are in Spanish, the language the project was written in.

---

## Why this slice

Most AI portfolio code shows one thing: an API call that returns text. The
problems that decide whether an LLM feature survives contact with real users
are elsewhere — **cost, failure modes, abuse and privacy**. This extract is the
part of FitBook where those four are handled.

## What is here

### `src/lib/ai/wallaceKb.ts` — retrieval (11 tests)

The knowledge base is 262 tagged articles, ~560 KB. Sending it whole on every
message is not viable, so the relevant few are retrieved by keyword and tag and
only those reach the prompt.

Deliberately **no embeddings and no vector store**. The KB is already well
tagged, so tag/title matching performs well; the trade-off and the upgrade path
are written into the file rather than left implicit. Scoring is weighted by
field (tags 5, title 3, summary 2, body 1 — body only scores if the summary did
not already match), then thresholded and top-k'd.

The part worth reading is the **EN→ES glossary**. The KB is written and tagged
in Spanish, so an English question matches nothing on its own: `protein` never
appears in a Spanish tag. Each recognised English token is expanded to the KB's
real vocabulary *before* scoring. The comments also record what **cannot** go in
that table and why — `lower back` and `upper back` are looked up token by token,
so the phrase arrives already split and mapping the bare words would be worse
than not mapping them.

### `src/lib/ai/wallaceRouter.ts` — lazy context loading

Every message used to load all of the user's data — routines, sessions,
records — even for "what is RPE?". This module reads the last few user messages
and decides which sections are actually needed; only those are queried. A purely
theoretical question never touches the database.

Pure, no I/O, so it tests directly. The trigger lists carry the real cases that
escaped an earlier version: *"how did my last leg session go?"* talks about past
sessions without ever using the word "session".

### `src/lib/ai/wallaceHistory.ts` — conversation persistence (9 tests)

Storing the exchange with retention, bounded so a conversation cannot grow
without limit.

### `reference/api-chat-route.ts` — the orchestration

Read-only: it depends on application modules not extracted here, so it does not
compile in this repository. It is included because it is where the pieces meet:

- **Ranked multi-provider failover.** Each provider carries an ordered *list of
  models*. Google and Groq decommission models often, and their rate limits are
  per model — so a 404, a 429 or a network error falls through to the next
  candidate within the same request, instead of killing the chat.
- **Three-level prompt degradation.** If the full prompt fails, retry without
  the user's personal data (the prime suspect when one account fails and another
  does not) while keeping the exercise catalog and the knowledge base; only then
  fall back to a minimal prompt.
- **Quota consumed before the provider call, refunded if every provider fails.**
  Consuming afterwards would let two concurrent requests both pass the gate. The
  price of consuming first is having to give it back, which the refund path does.
- **Connection timeout that is disarmed once headers arrive.** A bare
  `AbortSignal.timeout()` would stay armed for the whole stream and cut the
  response mid-flight.
- **Idle watchdog.** If the provider stops sending bytes for 25s mid-stream, the
  stream closes cleanly with whatever arrived rather than hanging forever.
- **Strict input validation before the quota gate** — bounded roles, sizes and
  message counts, so nobody injects a `system` turn or burns the quota with a
  malformed request.
- Two SSE shapes parsed behind one interface (Gemini's native
  `streamGenerateContent` and Groq's OpenAI-compatible format).

## What is deliberately not here

- **The 262-article knowledge base.** It is the curated content, and it is the
  actual asset.
- **The system prompt** and the user-data context builder.
- Everything else in the product: workout tracking, routine builder, nutrition
  logging, coach accounts, admin panel.

`src/lib/search.ts` holds only the text-normalisation helper the router needs,
not FitBook's full exercise search.

## Testing

The two suites here run standalone. Across the full private application there
are **117 test files**, and the approach is worth stating because it is the
point of them:

- A green test is not evidence. Rules are broken on purpose to confirm the test
  goes red before the green is trusted.
- A test that derives its expected value from the same function it is testing
  passes while both halves break together. This happened, was caught, and the
  fix was to have the test compute its reference independently.
- Where behaviour is visual or physical (animation timing, pixel overflow,
  clipping), it is verified by *measuring* in a real browser, not by asserting
  that a CSS class is present — a mistyped animation name leaves the class in
  place and does nothing.

---

## About

Built by **Gustavo Farias** — Full-Stack Developer & AI Application Engineer,
Cambridge, Waikato, New Zealand.

- Live product: **[fitbook.cl](https://fitbook.cl)**
- GitHub: [github.com/tavooooo](https://github.com/tavooooo)
- LinkedIn: [gustavo-farias-dev](https://linkedin.com/in/gustavo-farias-dev)

Stack: Next.js 16 · React 19 · TypeScript · Supabase (Postgres + RLS) · Prisma ·
Gemini · Groq · Vitest

## License

All rights reserved — see [LICENSE](LICENSE). Published for evaluation and
reading. Not licensed for reuse.
