/** Browser half: the settings section plus the single inline ghost prediction. */
import type { Context } from '@deepseek-ai/cordis'
import { AutoPredictionClient } from './auto-client'
import { GhostOverlay } from './GhostOverlay'
import { dictionaries, settingsLocaleNamespace } from './locales'
import { SettingsSection } from './SettingsSection'

/** Core services used during activation; slot props arrive through the standard seat. */
export const inject = ['slots', 'connection', 'configForms', 'locale']

/** Host entry id / configForms namespace of the `next-prompt` row. */
const CONFIG_NAMESPACE = 'next-prompt'

/**
 * Register the overlay and the Settings section. The settings form follows the
 * Host namespace, so a deployment where the row/key is not served shows no
 * dead page. The overlay follows the declaring conversation slot.
 */
export function apply(ctx: Context): void {
  ctx.effect(
    () => ctx.locale.register(settingsLocaleNamespace, dictionaries),
    'next-prompt: settings labels',
  )
  const translate = ctx.locale.bind(settingsLocaleNamespace)

  const auto = new AutoPredictionClient(ctx.connection)
  ctx.effect(() => () => auto.dispose(), 'next-prompt: dispose prediction polling')

  ctx.effect(
    () => ctx.configForms.whileServed([CONFIG_NAMESPACE], () => {
      const scope = ctx.configForms.get(CONFIG_NAMESPACE)
      return ctx.slots.inject('settings.section', () =>
        ctx.slots.register(
          {
            name: 'settings.section',
            id: 'next-prompt',
            order: 45,
            label: () => translate('title'),
            locale: settingsLocaleNamespace,
            inject: () => ({ scope, connection: ctx.connection, auto }),
          },
          SettingsSection,
        ),
      )
    }),
    'next-prompt: settings section',
  )

  ctx.slots.inject('conversation.input.overlay', () =>
    ctx.slots.register(
      {
        name: 'conversation.input.overlay',
        id: 'next-prompt-ghost',
        order: 40,
        inject: () => ({ auto, translate }),
      },
      GhostOverlay,
    ),
  )
}
