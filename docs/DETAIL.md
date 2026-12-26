**Next-step suggestions** appear after each completed assistant reply: a light line inside the composer guesses the message you are most likely to send next.

- Press **Tab** to accept the prediction as an editable draft; nothing is sent automatically. With the composer focused and a prediction visible, press **Esc** to dismiss it without changing your draft.
- Just start typing: when your text matches the start of the prediction, only the remaining part stays visible as light ghost text.
- By default, predictions run automatically for every mounted composer; in **Settings → Next-step suggestions** you can switch when predictions run: focused-only (`active-only`), or manual (`manual`, where **Ctrl + Alt + Space** in the composer requests a prediction or recalls a dismissed result).
- A new assistant reply clears the previous turn's prediction.

Predictions are guessed by a model from recent conversation and can be wrong — check the accepted text before sending. Each prediction is an extra model call: by default it sends up to eight recent visible user and assistant messages (up to 700 characters each) to the selected model, so the text may contain secrets or personal data, and a pinned prediction model may be billed separately. In **Settings → Next-step suggestions** you can turn prediction off (this also disables manual requests), pin a prediction model and reasoning effort, or tune the reply length, output token limit and timeout. Settings also shows the outcome of the most recent prediction across sessions (success, no usable suggestion, timeout, request failed, and so on). Reload the plugin row after editing `cordis.patch.yml` directly.

Full details and known limitations: [README](https://github.com/Feather1118/dsh-next-prompt/blob/main/README.md).
