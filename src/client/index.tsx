/** Browser half: mount the single inline ghost through the conversation input overlay slot. */
import type { Context } from '@deepseek-ai/cordis'
import { AutoPredictionClient } from './auto-client'
import { GhostOverlay } from './GhostOverlay'

/** Core services used during activation; slot props arrive through the standard seat. */
export const inject = ['slots', 'connection']

/**
 * Register the overlay. Its slot injection follows the declaring conversation
 * slot, so it collapses and reinstalls with the composer instead of outliving it.
 */
export function apply(ctx: Context): void {
  const auto = new AutoPredictionClient(ctx.connection)
  ctx.effect(() => () => auto.dispose(), 'next-prompt: dispose prediction polling')

  ctx.slots.inject('conversation.input.overlay', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.overlay',
        id: 'next-prompt-ghost',
        order: 40,
        inject: () => ({ auto }),
      },
      GhostOverlay,
    ),
  )
}
