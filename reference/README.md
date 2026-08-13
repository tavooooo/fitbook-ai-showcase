# reference/

Read-only extracts. These files depend on application modules that are not part
of this showcase, so they are excluded from `tsconfig.json` and from the test
run — they will not compile here. They are included because the code itself is
the point.

- **`api-chat-route.ts`** — the chat endpoint: multi-provider failover, prompt
  degradation, quota consume/refund, SSE parsing and the idle watchdog.
- **`wallaceRouter.test.ts`** — the router's own suite. It imports the user-data
  context renderer, which is not extracted here.
- **`complete.ts`** — small non-streaming completion helper.
