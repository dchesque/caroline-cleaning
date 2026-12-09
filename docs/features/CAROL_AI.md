# Carol AI

Carol answers visitors on the public site and books, moves or cancels visits. She runs when `CHAT_MODE=full` (the default). In `lead` mode a shorter lead-capture chat runs instead (`lib/ai/lead-chat-agent.ts`, `/api/lead-chat`).

## How it works

The model does not decide anything about the business. A state machine does; the model only reads what the customer wrote (extracts data) and words the reply.

- `app/api/chat/route.ts` receives the message, checks rate limits, calls `CarolAgent.chat()` (`lib/ai/carol-agent.ts`), logs the turn.
- `lib/ai/state-machine/engine.ts` keeps the session state and runs one handler per state. States are in `types.ts` (`CarolState`); handlers are in `handlers/` (greeting, phone, verify, customer, booking, cancel, reschedule, callback, faq, guardrail).
- `lib/ai/llm.ts` and `lib/ai/openrouter.ts` call the model through OpenRouter. Model: `CAROL_DEFAULT_MODEL` (default `anthropic/claude-3.5-sonnet`).
- `lib/services/carol-services.ts` is the one place that reads and writes the database (customers, visits, slots, prices, ZIP check).
- `hooks/use-carol-chat.ts` holds the chat state in the browser. The customer never sees a parser or network error, only a fixed sentence.

## Flow

1. Phone: asked, repeated back, confirmed.
2. Known number: a code is texted to that phone (Twilio) and must be typed before anything of the account is read (`VERIFY_PHONE`). Three codes per phone per hour, 30 per hour for the whole site.
3. New customer: name, first-visit explanation, address, ZIP check, then a lead is created. The visit the customer asks for is booked from there.
4. Returning customer: intent is detected (book, move, cancel, question, call back).
5. Booking: address, service, add-ons, date, time, summary, "yes" books. Slots come from the SQL function `get_available_slots`; the price from the stored prices and the service length stored by the owner.
6. Cancel and move: only visits that are still ahead; a visit of today whose start has passed is not offered.
7. Questions (FAQ) pass a guard: an answer that names a city or a "yes" the stored data does not support is not sent.
8. Three failed tries on one step: Carol offers a call back and stores the request with the customer's own words.

## Side effects

- Owner alerts by WhatsApp (`notifyAdmins`): new lead, new booking, move, cancel, call back.
- Conversion events (`Lead`, `Schedule`, `Contact`) to Meta CAPI and the browser pixels (`lib/tracking/server.ts`).
- Every turn is logged for `/admin/chat-logs` (`lib/services/chat-logger.ts`).
- n8n can call `/api/carol/actions` and `/api/carol/query` (see [API.md](../API.md)); the same alerts go out on that path.

## Limits

Per IP, in `lib/rate-limit.ts`: 20 chat requests a minute, 3 visits created an hour. Per session: 100 messages. A visit can only be booked on a weekday the settings keep open.

## Tests

`lib/ai/state-machine/__tests__/` (flows) and `lib/ai/__tests__/`. The tests mock the model. `lib/ai/__tests__/carol-live.eval.test.ts` runs against the real model and spends tokens: only with `CAROL_LIVE_EVAL=1`, and after a model change (the example env file says how).
