/** Inline ghost styles, rendered with the overlay entry so they disappear with the plugin. */
export const NEXT_PROMPT_CSS = String.raw`
/* Show the prediction inline after the last Lexical paragraph, inheriting the editor's font metrics. */
[data-composer-card] [data-composer-input][data-dsh-next-prompt-ghost] p:last-child::after,
[data-composer-card] [data-composer-input][data-dsh-next-prompt-ghost]:not(:has(p)):not([data-composer-composing])::after {
  content: var(--dsh-next-prompt-ghost);
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
  pointer-events: none;
  font-weight: inherit;
}
[data-composer-card] [data-composer-input][data-dsh-next-prompt-ghost][data-composer-composing] p:last-child::after {
  content: none;
}
/* A cleared Lexical paragraph keeps a trailing <br>; it would push the inline
   ghost onto a second line. Hide that placeholder break only while the draft
   is genuinely empty and the ghost is active. */
[data-composer-card] [data-composer-input][data-dsh-next-prompt-ghost][data-dsh-next-prompt-empty] p:last-child > br {
  display: none;
}
/* The prediction replaces the empty-state hint only while the editor itself shows it. */
[data-composer-card]:has([data-composer-input][data-dsh-next-prompt-ghost]) [data-composer-placeholder] {
  visibility: hidden;
}
`
