# Provider fixtures

Provider answers replayed in tests by `src/test/provider-replay.ts` (how it works: `docs/product/agent-host.md#tests`).
Each folder is one Code turn against one provider; each file is the body of one answer, in the order the turn asks for
them.

| File | Means |
| --- | --- |
| `<n>.sse` | a 200 event stream |
| `<n>.cut.sse` | the same, then the connection breaks |
| `<n>.hang.sse` | the same, then nothing more until the request is stopped |
| `<n>.<status>.json` | an error answer with that HTTP status |

The current fixtures were written by hand to each provider's documented stream format (OpenAI Chat Completions
chunks, OpenAI Responses API events (`openai-responses-*`), OpenRouter's `reasoning` field, llama-server's `reasoning_content`), with
the details that break parsers: tool-call arguments split mid-string, interleaved parallel calls, usage-only chunks,
`ping` events, thinking blocks with signatures. To add a real recording, run `scripts/record-provider.mts` with your
own key and prompts written for the purpose (it saves only the answer body), read the file, then add the test.

No real user data, keys or account ids belong here.
