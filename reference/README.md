# reference/

Read-only extracts. These files depend on application modules that are not part
of this showcase, so they are excluded from `tsconfig.json` and from the test
run. They will not compile here. They are included because the code itself is
the point.

`api-chat-route.ts` is the chat endpoint: multi-provider failover, prompt
degradation, quota consume and refund, SSE parsing and the idle watchdog.

`wallaceRouter.test.ts` is the router's own suite. It imports the user-data
context renderer, which is not extracted here.

`complete.ts` is a small non-streaming completion helper.
