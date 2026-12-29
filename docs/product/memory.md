# Memory

The model remembers lasting facts about the user across chats, keeps them current, and uses the ones
that matter in each reply. It can also look up an earlier chat when the user refers to one. It
lives in the browser (`localStorage`, key `neuralgtr.memory.v1`), like chats and settings; for a
signed-in person it also syncs to their account, encrypted, unless they choose **Settings → Memory → Keep memories →
Only on each device** ([sync.md](sync.md#memories)). Code: `web/src/lib/chat/memory.ts`, `web/src/app/api/memory/route.ts`,
`web/src/hooks/use-chat.ts`, Settings UI in `web/src/components/chat/memory-settings.tsx`.

Private chats and shared (group) chats neither use memory nor add to it: memory is one person's,
and the other people in a group chat would see it.

## Contents

- [What a memory is](#what-a-memory-is)
- [Writing: the model proposes, the app applies](#writing-the-model-proposes-the-app-applies)
- [Reading: the memories that matter, within a budget](#reading-the-memories-that-matter-within-a-budget)
- [Forgetting when full](#forgetting-when-full)
- [Recalling earlier chats](#recalling-earlier-chats)
- [Settings → Memory](#settings--memory)
- [Memory tools](#memory-tools)
- [Why this design](#why-this-design)
- [Not yet](#not-yet)

## What a memory is

```ts
interface Memory {
  id: string;
  text: string;            // "The user works as a nurse on night shifts."
  createdAt: number;
  updatedAt?: number;
  category?: "identity" | "preference" | "work" | "project" | "relationship" | "other";
  pinned?: boolean;        // always used; the model never changes or forgets it; never evicted
  source?: "auto" | "manual";  // the model picked it up, or you added/edited it
  projectId?: string;      // only in that project's chats; unset = every chat
  lastUsedAt?: number;     // last time it was given to the model
  uses?: number;           // how many replies it was given to
}
```

The fields after `createdAt` are optional, so memories saved before they existed load unchanged
(`normalizeMemories` guesses a category and marks them `auto`). Up to 200 are kept (`MAX_MEMORIES`).

## Writing: the model proposes, the app applies

1. After a reply, if the user's message looks like it says something lasting about them
   (`MEMORY_HINT`: "I'm a nurse", "call me Sam", "I moved to Berlin", "forget that…", and the same in Spanish,
   Portuguese, French, German and Italian, [web.md](web.md#rules-in-other-languages)), the browser
   sends it to `POST /api/memory` with the reply (for context) and the **30 memories most related
   to the message** (BM25), numbered. Most messages match nothing and cost no extra model call.
2. The model answers with JSON changes. The request carries a JSON schema (`MEMORY_SCHEMA`, OpenAI
   `response_format`), which llama-server enforces as a grammar, so the answer always parses and
   has at most four changes, even from a model that otherwise drifts into long lists. The prompt gives
   today's date, so a time said relative to today is kept as a date ("moved to Lisbon last month" →
   "The user moved to Lisbon in 2026-11.") and doesn't go stale:

   ```json
   {"changes": [
     {"op": "update", "n": 1, "category": "identity", "fact": "The user lives in Berlin."},
     {"op": "add", "n": 0, "category": "relationship", "fact": "The user has a cat named Miso."}
   ]}
   ```

   A server that rejects `response_format` is asked again without it; `parseMemoryOps` also reads
   line answers (`ADD work: ...`, `UPDATE 2: ...`, `DELETE 3`, bare "- The user ..." facts). A reasoning
   model that thinks anyway (gpt-oss ignores `enable_thinking: false`) and spends the whole budget before
   answering is asked once more, with room to think and at its lowest reasoning effort (`askModel`), so
   its changes aren't lost.
3. `applyMemoryOps` applies them with guards, because a model will sometimes invent a fact or point
   at the wrong memory (every case below happened with a real model and is a unit test):
   - **Only what the user said.** More than half of a fact's content words must appear in the
     message (or, for an update, in the memory it replaces), allowing word endings and one-letter
     typos; a date the model worked out from "last month" doesn't count against it. "The user is a
     nurse." from "My name is Sam and I'm learning Japanese" is dropped.
   - **Updates instead of duplicates.** A changed fact replaces the old one ("lives in Paris" →
     "lives in Berlin"). An update aimed at an unrelated memory goes to the related one or becomes
     an addition; an addition that nearly repeats a memory (word overlap >= 0.75) merges into it.
   - **Forgetting needs the user.** A delete is applied only when the message asks to forget or
     says something stopped being true (`FORGET_HINT`) and mentions the memory. A delete the model names
     by text goes to the memory that text matches, whatever number it gave. A refused delete paired
     with a related addition (delete "lives in Paris" + add "lives in Berlin") becomes an update.
   - **Pinned memories are yours.** The model never updates or deletes them.
   - **Names as the user wrote them.** A capitalized word one letter off from one in the message
     is re-spelled ("Misso" → "Miso").
   - **Project facts stay in the project.** A `project` fact said in a project chat is kept for
     that project only.
4. What changed shows under the reply as **Memory updated** (expand to see Saved / Updated /
   Forgot), so the user always sees what the model wrote down.

## Reading: the memories that matter, within a budget

Each reply's system prompt gets a memory block of about 8% of the model's context (600 to 3,000
characters). When every memory that applies fits, all of them go. Otherwise `selectMemories` picks:

1. pinned memories, then identity memories (name, location, language: almost always relevant);
2. the memories that best match the latest three user messages: BM25, fused by reciprocal rank
   with embedding similarity when the embedding server runs (`scripts/serve/embed.sh`, the same
   one document search uses); an embedding-only match needs a cosine of at least 0.45.

When someone is signed in, the block starts with their account's name ("The user's name is Samira (the name on their
account; if a memory below says what they like to be called, use that)."), so the model knows it without a saved
memory. It is worded like a memory on purpose: phrased as account data, a model said it had no record of the name, or
saved it again. It goes under the same **Remember things about me** switch, and never into private or shared chats.

The chosen memories get `uses` and `lastUsedAt` updated. Those two stay on the device: account sync
leaves them out ([sync.md](sync.md#what-syncs)), so a reply that uses a memory doesn't send it again, and
can't undo an edit or a forget made meanwhile on another device. The block tells the model to use them only when
relevant, not to recite them, and to believe the user over a memory that contradicts what they say.

## Forgetting when full

Over 200, `pruneMemories` drops the memory with the lowest retention score: pinned ones are never
dropped, yours (`manual`) outrank the model's, identity facts get a bonus, and use counts against idle
time (`log(1 + uses) - 0.5 * log(1 + days idle)`).

## Recalling earlier chats

With **Reference earlier chats** on (default), a message that refers to an earlier conversation
(`CHAT_RECALL_HINT`: "like we discussed last time", "you told me", "remember when", "yesterday")
gets up to three passages from other saved chats, at most one per chat, about 10% of the context.
`recallChats` scores each message together with the one after it (so a question keeps its answer)
with BM25 against the message minus the recall phrase itself, and skips private chats, shared chats
and the open chat. The model is told to say it can't find the conversation when none of them fits.

## Settings → Memory

- **Remember things about me** (on/off) and **Reference earlier chats** (on/off).
- Every memory, grouped by category, with who saved it (you or the model), its project scope and use
  count. **Pin**, **edit** (text, category, project), and **forget** each one; **add** your own;
  **search** when there are many; **export** as JSON; **forget everything** (asks to confirm).

## Memory tools

Besides the operations above, a chat that uses memory offers the model three tools
(`lib/tools/memory-tools.ts`), so it can act when the user asks it directly, with any model that does
tool calling:

| Tool | What it does |
| --- | --- |
| `remember` `{fact, category, replaces}` | Saves a fact (category guessed when missing). With `replaces` (the memory it makes untrue, in a few words: "lives in Lisbon"), that memory gets the new text instead of a second, contradicting one beside it. A near copy of an existing memory (the same similarity test as the operations) updates it only when the new text says more; a pinned memory is never changed. A new fact's result lists the other memories of its category, so a model that didn't say what it replaces can still `forget` the one that's no longer true. The list is pruned as usual when full. |
| `forget` `{fact}` | Removes the best match (BM25 plus word similarity). A pinned memory is refused: only you can change it, in Settings. |
| `recall` `{query}` | Returns up to 8 matching memories; changes nothing. Offered only when some memories were left out of the prompt: when they all fit, there is nothing for it to find, and a model asked "what's my name" would write the fact out and then look it up again. |

They are not offered in private or shared chats, and project memories stay in their project. When a chat
is shared, a memory call keeps its summary but not its output.

## Why this design

See decisions.md, "Memory: operations, guards and retrieval". In short: it is how current
assistant products do memory (a curated fact list the model maintains, visible and editable by the
user, plus chat-history lookup), kept in the browser so it works without accounts, and synced
encrypted for people who sign in.

## Not yet

- Memory in `ngtr chat` (the account's memories in the terminal;
  [#104](https://github.com/NeuralGTR/NeuralGTR/issues/104)). Code turns already get the memories of the project their
  folder is linked to ([web.md](web.md#projects)).
