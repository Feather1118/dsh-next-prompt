/**
 * Inline prediction for the resident composer.
 *
 * The only supported place for this text is the editor's own line flow. DSH
 * exposes the borderless Lexical editor through `inputActions`, not its DOM,
 * so this entry marks the current contenteditable with a transient data
 * attribute; a scoped CSS rule renders that attribute as `p:last-child::after`.
 * The attribute is removed on unmount, session change and whenever the ghost
 * is hidden. Tab completion still goes through the public input actions.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { matchCompletion, NEXT_PROMPT_GHOST_ATTRIBUTE } from '../shared.mjs'
import { useAutoSuggestion } from './use-auto-suggestion'
import { NEXT_PROMPT_CSS } from './styles'
import type { NextPromptSlotProps } from './types'

export function GhostOverlay(props: NextPromptSlotProps): ReactNode {
  const { useSession, useInput, inputActions, sessionId, auto } = props
  const input = useInput(state => state)
  const running = useSession(state => state.running)
  const removed = useSession(state => state.removed)
  const predicted = useAutoSuggestion(auto, sessionId, running)

  const store = auto.store(sessionId)
  const [focused, setFocused] = useState(false)
  const draft = input?.draft ?? ''
  const draftRev = input?.draftRev ?? -1
  const eligible =
    !removed &&
    !running &&
    input?.phase === 'plain' &&
    input.occurrences.length === 0 &&
    input.attachmentIds.length === 0
  const match = eligible ? matchCompletion(predicted, draft) : null
  const suffix = match?.suffix ?? ''

  const anchorRef = useRef<HTMLSpanElement>(null)
  const [caretAtEnd, setCaretAtEnd] = useState(false)
  const latest = useRef({
    ready: false,
    reply: null as string | null,
    suffix: '',
    draft: '',
    draftRev: -1,
    inputActions,
  })
  latest.current = {
    ready: eligible && match !== null,
    reply: match?.reply ?? null,
    suffix,
    draft,
    draftRev,
    inputActions,
  }

  const refreshCaret = useCallback((): void => {
    const anchor = anchorRef.current
    const card = anchor?.closest('[data-composer-card]') ?? null
    const editor = card?.querySelector<HTMLElement>('[data-composer-input]') ?? null
    const live = latest.current
    const active = editor !== null && document.activeElement === editor && document.hasFocus()
    setFocused(active)
    store.setFocused(active)
    let next = false
    if (editor !== null && live.ready) {
      if (document.activeElement !== editor) {
        // Preview stays visible while focus is elsewhere; there is no caret in
        // the editor to constrain it. Tab still only completes while focused.
        next = true
      } else if (!editor.hasAttribute('data-composer-composing')) {
        try {
          const span = live.inputActions.captureInsertion()
          next = span.start === span.end && span.draftRev === live.draftRev && span.end === live.draft.length
        } catch {
          next = false
        }
      }
    }
    setCaretAtEnd(previous => (previous === next ? previous : next))
  }, [store])

  // Recompute after every commit so a changed draft, turn state or prediction is
  // reflected before paint. Selection-only changes arrive through the listeners below.
  useLayoutEffect(() => {
    refreshCaret()
  })

  useEffect(() => {
    let frame = 0
    const schedule = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(refreshCaret)
    }
    document.addEventListener('selectionchange', schedule)
    document.addEventListener('focusin', refreshCaret)
    document.addEventListener('focusout', refreshCaret)
    window.addEventListener('resize', schedule)
    window.addEventListener('focus', refreshCaret)
    window.addEventListener('blur', refreshCaret)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', schedule)
      document.removeEventListener('focusin', refreshCaret)
      document.removeEventListener('focusout', refreshCaret)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('focus', refreshCaret)
      window.removeEventListener('blur', refreshCaret)
      store.setFocused(false)
    }
  }, [refreshCaret, store])

  const showGhost = eligible && match !== null && caretAtEnd
  const reply = match?.reply ?? null

  useLayoutEffect(() => {
    const card = anchorRef.current?.closest('[data-composer-card]') ?? null
    const editor = card?.querySelector<HTMLElement>('[data-composer-input]') ?? null
    if (editor === null) return
    if (showGhost && reply !== null) {
      editor.setAttribute(NEXT_PROMPT_GHOST_ATTRIBUTE, suffix)
      editor.toggleAttribute('data-dsh-next-prompt-empty', draft === '')
      // CSS custom properties inherit into the paragraph's ::after, unlike attr().
      editor.style.setProperty('--dsh-next-prompt-ghost', JSON.stringify(suffix))
    } else {
      editor.removeAttribute(NEXT_PROMPT_GHOST_ATTRIBUTE)
      editor.removeAttribute('data-dsh-next-prompt-empty')
      editor.style.removeProperty('--dsh-next-prompt-ghost')
    }
    return () => {
      editor.removeAttribute(NEXT_PROMPT_GHOST_ATTRIBUTE)
      editor.removeAttribute('data-dsh-next-prompt-empty')
      editor.style.removeProperty('--dsh-next-prompt-ghost')
    }
  }, [showGhost, suffix, reply, draftRev, draft])

  // Bubble-phase listener on document runs after Lexical's own key handler.
  // A trigger menu consumes Tab first and marks the event defaultPrevented.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const manual = event.code === 'Space' && event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey
      if (!manual && ((event.key !== 'Tab' && event.key !== 'Escape') ||
          event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)) return
      if (event.defaultPrevented || event.isComposing) return

      const anchor = anchorRef.current
      const card = anchor?.closest('[data-composer-card]') ?? null
      if (card === null) return
      const target = event.target
      if (!(target instanceof Node) || !card.contains(target)) return

      const live = latest.current
      if (card.querySelector('[data-trigger-menu]') !== null) return

      const editor = card.querySelector<HTMLElement>('[data-composer-input]')
      if (editor === null || document.activeElement !== editor) return
      if (editor.hasAttribute('data-composer-composing')) return
      if (manual) {
        if (!event.repeat && eligible && store.request()) {
          event.preventDefault()
          event.stopPropagation()
        }
        return
      }
      if (!live.ready || live.reply === null || live.suffix === '') return
      if (editor.getAttribute(NEXT_PROMPT_GHOST_ATTRIBUTE) !== live.suffix) return

      let span
      try {
        span = live.inputActions.captureInsertion()
      } catch {
        return
      }
      if (
        span === null ||
        span.start !== span.end ||
        span.draftRev !== live.draftRev ||
        span.end !== live.draft.length
      ) return

      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        store.dismiss()
        return
      }
      live.inputActions.insertText(live.suffix, span)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [store, eligible])

  return (
    <>
      <style>{NEXT_PROMPT_CSS}</style>
      <span aria-live="polite" aria-atomic="true" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>
        {focused && showGhost && reply ? props.translate('announcement') + reply : ''}
      </span>
      <span ref={anchorRef} hidden aria-hidden="true" data-dsh-next-prompt-anchor="" data-session-id={sessionId} />
    </>
  )
}
