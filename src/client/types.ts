/** Structural view of the standard slot seat used by the inline ghost. */
import type { AutoPredictionClient } from './auto-client'

export interface PromptInputState {
  draft: string
  draftRev: number
  phase: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending'
  occurrences: readonly unknown[]
  attachmentIds: readonly unknown[]
}

export interface PromptSessionSnapshot {
  running: boolean
  removed: boolean
}

export interface PromptInsertionSpan {
  start: number
  end: number
  draftRev: number
}

export interface PromptInputActions {
  captureInsertion(): PromptInsertionSpan
  insertText(text: string, span: PromptInsertionSpan): boolean
  setDraft(text: string): void
}

export interface PromptUseInput {
  <S>(selector: (input: PromptInputState) => S): S
  (): PromptInputState
}

export interface PromptUseSession {
  <S>(selector: (session: PromptSessionSnapshot) => S): S
}

/** Standard session-scoped slot props plus the injected prediction store. */
export interface NextPromptSlotProps {
  sessionId: string
  useSession: PromptUseSession
  useInput: PromptUseInput
  inputActions: PromptInputActions
  auto: AutoPredictionClient
  translate: (key: string) => string
}
