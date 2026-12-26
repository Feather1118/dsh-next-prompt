# Next-step suggestions

English | [中文](README.zh.md)

## Overview

**Next-step suggestions** automatically predicts the single message you are most likely to send next and shows it as light ghost text directly inside the chat composer. Press **Tab** to accept the prediction as an editable draft, then **Enter** to send.

Only that one light-colored prediction in the composer remains: there is no candidate strip, no candidate buttons, no label and no keyboard hint. By default, automatic prediction applies to every session while its composer is on screen; after each completed assistant reply the plugin generates one prediction.

![Next-step suggestions](icon.svg)

## Install

1. Clone this repository locally.
2. In DeepSeek Harness, open **Plugins** and choose **Add plugin**, then select the repository directory (the folder containing `package.json` and `cordis.patch.yml`).
3. After installation, make sure the `next-prompt` row is enabled in the plugin list. Enable it manually if it is not enabled automatically.

Requires DeepSeek Harness `0.3.0-rc.5` (or a compatible `0.3.x`). The repository includes the built `lib/client.js`, so installing the plugin does not require Node.js or a build step.

This is a community plugin and is not affiliated with DeepSeek. It is released under the MIT License.

## Use it

- **Empty composer**: the single prediction appears in full as light ghost text whether or not the editor is focused. When focused, the caret must be at the end of the draft; unfocused has no such restriction.
- **Draft matching the start of the prediction**: only the remaining suffix is previewed. For example, with “下一步是否要我继续检查文档？” typed as “下一步”, only “是否要我继续检查文档？” appears in light text.
- **Tab** completes the current prefix into the full predicted message as one undoable edit. Tab is taken over only while the ghost is actually visible; otherwise it keeps its normal behavior (for example selecting an item in a `/` or `@` trigger menu).
- **Esc** dismisses a visible suggestion in the focused editor without changing the draft. It stays dismissed for this cursor in the current client until a new turn or a manual request. In manual mode, **Ctrl + Alt + Space** requests the suggestion or recalls a dismissed result.
- **Enter** is sent through the normal composer flow. The plugin never sends automatically.
- As soon as the draft no longer matches the prediction, the light text hides; otherwise it stays.
- Pure acknowledgement, thanks, greeting or praise replies (such as `ok`, `好的`, `谢谢`, `收到`, `嗯`, `辛苦了`, `sure`, `thanks`, and combinations like `好的，谢谢！`) are discarded and never shown as a prediction. If the model returns only one of these, the turn shows no prediction. Short replies with actionable content (for example `先跑测试`, `用方案二`, `继续`) are kept.
- Each session keeps the one prediction for the current turn. The model is not asked again while nothing changed; a new turn invalidates the old prediction immediately. Nothing stale is shown while the new prediction is generated, which usually takes a few seconds.

## When it stays hidden or does not run

- The session is running; only normally completed turns (`completed`) trigger prediction.
- While a session's composer is not mounted, no prediction is generated; opening the session lazily computes one for its current history.
- The composer has attachments, reference chips, or a claimed command chip.
- An unfocused editor still shows the light prediction as long as the draft matches. It hides when the editor is focused with the caret away from the end of the draft, or while an input-method composition is active.
- A `/` or `@` trigger menu is open; Tab keeps going to the menu.
- If the model returns no usable single prediction, or the request fails or times out, that turn shows no prediction; the next turn tries again.

## Configuration

**Privacy and cost.** Each prediction sends up to eight recent visible user/assistant messages (up to 700 characters each, keeping the beginning and end) to the selected model. Text can contain secrets or personal data. A pinned model may use a different provider. This extra call may be billed. Use manual mode or disable predictions for sensitive conversations.

**Saved settings apply to the next prediction. Reload the plugin row after editing `cordis.patch.yml` directly.** Opening Settings reads the latest Host outcome across all sessions once. It distinguishes success, unusable output, timeout, model failure and unavailable context/model. No message text is included in the status.

Open **Settings → Next-step suggestions** in DSH to edit the global options below directly. Change values and click **Save settings**; the values are stored in the current DSH profile and take effect for the next prediction immediately. **Restore defaults** clears the overrides. No manual edit of `cordis.patch.yml` or DSH restart is needed. The **Prediction model** dropdown follows the current session's model by default, or you can pin any currently configured model. After pinning a model, a **Reasoning effort** dropdown shows the efforts that model supports; **Auto** uses its lowest available effort. Providers supplied by the Our Free Model plugin (`our-free-model`, `our-free-model-region`) are marked `provided by our-free-model` in their group heading, their models get a `[our-free-model]` prefix, and a note below the dropdown explains the marker.

| Option | Default | Meaning |
| --- | --- | --- |
| `autoPredict` | `true` | Master switch, including manual requests. |
| `autoPredictSessions` | `mounted` | `mounted` starts automatically for mounted composers. `active-only` starts only with both the window and editor focused. `manual` requires Ctrl + Alt + Space in the editor. Existing results are reused for the same cursor. |
| `maxReplyLength` | `160` | Maximum characters in the single predicted reply (Settings range 40–240); longer text ends with an ellipsis. |
| `maxPredictionTokens` | `700` | Maximum output tokens, including reasoning, for one prediction request (Settings range 200–2000). |
| `predictionTimeoutMs` | `20000` | Timeout for one prediction request (edited as 2–120 seconds in Settings). |
| `predictProvider` | `''` | Optional provider route for a fixed prediction model; when both model fields are empty, prediction follows the session's current model. |
| `predictModel` | `''` | Optional model id for a fixed prediction model; must be set together with `predictProvider`. |
| `predictReasoningEffort` | `''` | Optional reasoning effort id for the fixed model; empty (“Auto”) uses the model's lowest available effort. |

Changes saved in Settings apply immediately; edits made directly to `cordis.patch.yml` take effect when the plugin row is reloaded. Disabling or uninstalling the plugin removes its prediction RPC, inline ghost and Settings section; no background call remains.

## How it works

- The Client registers only the `conversation.input.overlay` slot; it no longer registers `conversation.composer.dock`. The light text is drawn by the editor's own `::after` pseudo-element and inherits the editor typography. It still shows when the editor is unfocused if the draft matches the prediction; when focused it requires the caret at the end of the draft (and avoids IME composition). A trigger menu keeps Tab for itself, and Tab insertion still uses `captureInsertion` + `insertText`. When Lexical leaves a placeholder `<br>` in an empty paragraph, that break is hidden only while a prediction is visibly shown for an empty draft, so the ghost stays on the caret's line.
- The Client also registers `settings.section` (id `next-prompt`, order 45) with controls for automatic prediction, prediction model, reasoning effort, maximum prediction length, maximum output tokens and prediction timeout. The form reads and writes the current DSH profile through `configForms.get('next-prompt')` and follows the Host namespace with `whileServed`, so it shows no dead page when that namespace is absent. Every Host `Config` field is marked `.volatile()` and the predictor reads them through live getters, so a saved change affects the next prediction without a restart or plugin reload. The model list and the selected model's reasoning efforts come from read-only owner-only RPCs backed by the running `llm` adapters; if they cannot be read, the page reports that and keeps the current choice.
- On demand the Host reads the session's passive state and latest history page (without resuming or modifying the session, and without writing anything to the session log), checks that the newest turn completed normally, and sends one tool-free auxiliary request to the session's currently selected model asking for a single `{"reply":"..."}`. The request contains only bounded recent user/assistant visible text, with no tool calls, reasoning or system context. The prompt asks for a substantive next step and forbids bare acknowledgements such as `ok`, `好的`, `谢谢` or `收到`; the parser additionally strips punctuation and whitespace and rejects acknowledgement, thanks, greeting, praise and filler combinations (for example `好的，谢谢！`). If more than one is returned, only the first is used; unusable output is dropped for that turn.
- When a fixed prediction model is configured, the request uses that `provider/model` instead of reading the session's model selection; otherwise it follows the session's current model. The reasoning effort uses the selected supported effort, falling back to the lowest available effort when empty or unsupported. A change to the model, effort, length, token limit or timeout immediately drops all cached predictions and aborts in-flight requests; the next prediction uses the new settings.
- Predictions live only in Host memory, cached per session and latest event cursor. Reloading the page or restarting the Host regenerates one on demand. Plugin disposal or a new turn aborts any in-flight prediction.
- The plugin registers no tools and changes no system prompt, so the model-visible tools and instructions in conversations are unchanged.

## Known limitations

- **Additional model calls**: by default, every opened session whose turn completes makes one extra prediction request. By default it uses that session's current model; if another prediction model is pinned, it is billed to and consumes tokens from that model, which may incur extra cost. It is on by default and can be disabled with `autoPredict`, or bounded with `maxPredictionTokens` and `predictionTimeoutMs`. Higher reasoning efforts are slower and use more tokens; prediction quality still depends on the chosen model and the conversation.
- Predictions are generated only while the session's composer is mounted and the Client is polling; sessions that are never opened are not precomputed. The first prediction after opening an old session or finishing a turn needs an extra model round trip.
- Only plain-text drafts are predicted; a draft with reference chips or attachments does not show the ghost. Composer takeovers by other plugins hide it.
- A separate polite live region announces the full suggestion while the editor is focused. Matching a longer prefix does not change the announcement.
- The model's guess from recent history may be inaccurate or off-topic; review accepted text before sending.
- Inline ghost rendering relies on modern CSS (`:has()` and custom properties), supported by the current Electron and current mainstream browsers.

## Development

Use Node.js 24 for tests. The suite covers parsing, clipping, model routing, timeouts, cancellation, session isolation, policy gating, RPC ownership, volatile config, packaging and polling races. Verify IME, menus, keyboard shortcuts and screen readers in DSH manually. Pending reads poll every 350 ms. Stable ready and idle reads back off from 3 to 24 s and 1.5 to 12 s respectively. A completed turn wakes the store immediately.

```sh
npm install
npm run build:client   # emits lib/client.js in the DSH Web module-loader factory format
npm run test:unit     # shared parsing/matching, Host predictor and RPC, manifest/asset/style checks
```

The package entry points are `index.js` (Host) and `lib/client.js` (browser). `src/shared.mjs` holds the shared parsing and matching logic; `src/auto-predictor.mjs` owns transcript extraction, prompt composition, the model request and the per-session cache; `src/client/auto-client.ts` is the browser-side polling store.
