/**
 * Settings section for the plugin's four volatile Config fields. The Host
 * projects those fields through configForms; saving writes the current DSH
 * profile and the Host settings view reads the updated values immediately.
 */
import { useCallback, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode } from 'react'

interface ConfigValue {
  autoPredict?: boolean
  maxReplyLength?: number
  maxPredictionTokens?: number
  predictionTimeoutMs?: number
}

interface ConfigSnapshot {
  status?: 'loading' | 'ready' | 'unavailable'
  value?: ConfigValue
  writable?: boolean
}

interface ConfigFormScope {
  getSnapshot(): ConfigSnapshot
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
  unset(field: string): Promise<boolean>
}

export interface SettingsSectionProps {
  scope: ConfigFormScope
  t?: (key: string) => string
}

type NumericKey = 'maxReplyLength' | 'maxPredictionTokens' | 'timeoutSeconds'

interface Draft {
  autoPredict: boolean
  maxReplyLength: string
  maxPredictionTokens: string
  timeoutSeconds: string
}

type Notice = { ok: boolean; text: string } | null

const DEFAULT_TIMEOUT_SECONDS = 20
const DEFAULT_REPLY_LENGTH = 160
const DEFAULT_MAX_TOKENS = 700
const FIELDS = ['autoPredict', 'maxReplyLength', 'maxPredictionTokens', 'predictionTimeoutMs'] as const

const COLOR_PRIMARY = 'var(--dsw-alias-label-primary)'
const COLOR_SECONDARY = 'var(--dsw-alias-label-secondary)'
const COLOR_BORDER = 'var(--dsw-alias-border-l2)'
const COLOR_SURFACE = 'var(--dsw-specific-input-major)'
const COLOR_ACCENT = 'var(--dsw-alias-state-business-primary)'
const RADIUS = 'var(--dsw-radius-md)'

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

function toDraft(value: ConfigValue | undefined): Draft {
  return {
    autoPredict: value?.autoPredict !== false,
    maxReplyLength: String(numberOr(value?.maxReplyLength, DEFAULT_REPLY_LENGTH)),
    maxPredictionTokens: String(numberOr(value?.maxPredictionTokens, DEFAULT_MAX_TOKENS)),
    timeoutSeconds: String(numberOr(value?.predictionTimeoutMs, DEFAULT_TIMEOUT_SECONDS * 1000) / 1000),
  }
}

const styles: Record<string, CSSProperties> = {
  section: { display: 'grid', gap: '14px', maxWidth: '680px', padding: '16px 0 32px', color: COLOR_PRIMARY },
  heading: { margin: 0, fontSize: '18px', fontWeight: 650, lineHeight: 1.4, color: COLOR_PRIMARY },
  intro: { margin: 0, fontSize: '13px', lineHeight: 1.7, color: COLOR_SECONDARY },
  panel: { display: 'grid', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, overflow: 'hidden' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '18px', padding: '14px 16px', flexWrap: 'wrap' },
  copy: { display: 'grid', gap: '4px', flex: '1 1 320px', minWidth: 0 },
  label: { fontSize: '13.5px', fontWeight: 600, lineHeight: 1.45, color: COLOR_PRIMARY },
  hint: { fontSize: '12.5px', lineHeight: 1.65, color: COLOR_SECONDARY },
  control: { display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '7px', flex: 'none' },
  input: { width: '104px', height: '34px', boxSizing: 'border-box', padding: '0 9px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, background: COLOR_SURFACE, color: COLOR_PRIMARY, fontSize: '13px', fontFamily: 'inherit', textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  unit: { minWidth: '44px', fontSize: '12.5px', color: COLOR_SECONDARY },
  checkbox: { width: '17px', height: '17px', margin: 0, accentColor: COLOR_ACCENT, cursor: 'pointer' },
  actions: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' },
  button: { padding: '7px 14px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, background: 'transparent', color: COLOR_PRIMARY, fontFamily: 'inherit', fontSize: '13px', fontWeight: 600, lineHeight: 1.4, cursor: 'pointer' },
  saveButton: { borderColor: COLOR_ACCENT, color: COLOR_ACCENT },
  resetButton: { borderColor: 'transparent', color: COLOR_SECONDARY },
  status: { margin: 0, fontSize: '12.5px', lineHeight: 1.6, color: COLOR_SECONDARY },
  footer: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: COLOR_SECONDARY },
}

export function SettingsSection({ scope, t }: SettingsSectionProps): ReactNode {
  const subscribe = useCallback((listener: () => void) => scope.subscribe(listener), [scope])
  const getSnapshot = useCallback(() => scope.getSnapshot(), [scope])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)

  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [notice, setNotice] = useState<Notice>(null)

  const label = (key: string): string => (typeof t === 'function' ? t(key) : key)
  const current = toDraft(snapshot?.value)
  const shown = draft ?? current
  const loading = snapshot?.status === 'loading'
  const writable = snapshot?.writable === true && !loading
  const disabled = !writable || busy !== null

  const edit = (patch: Partial<Draft>): void => {
    setDraft(previous => ({ ...(previous ?? current), ...patch }))
    setNotice(null)
  }

  const save = async (): Promise<void> => {
    const maxReplyLength = Number(shown.maxReplyLength)
    if (!Number.isInteger(maxReplyLength) || maxReplyLength < 40 || maxReplyLength > 240) {
      setNotice({ ok: false, text: label('invalidLength') })
      return
    }
    const maxPredictionTokens = Number(shown.maxPredictionTokens)
    if (!Number.isInteger(maxPredictionTokens) || maxPredictionTokens < 200 || maxPredictionTokens > 2000) {
      setNotice({ ok: false, text: label('invalidTokens') })
      return
    }
    const timeoutSeconds = Number(shown.timeoutSeconds)
    const timeoutMs = Math.round(timeoutSeconds * 1000)
    if (!Number.isFinite(timeoutSeconds) || timeoutMs < 2000 || timeoutMs > 120000) {
      setNotice({ ok: false, text: label('invalidTimeout') })
      return
    }

    setBusy('save')
    setNotice(null)
    try {
      const writes: [string, unknown][] = [
        ['autoPredict', shown.autoPredict],
        ['maxReplyLength', maxReplyLength],
        ['maxPredictionTokens', maxPredictionTokens],
        ['predictionTimeoutMs', timeoutMs],
      ]
      for (const [field, value] of writes) {
        const accepted = await scope.set(field, value)
        if (!accepted) throw new Error('config write rejected')
      }
      setDraft(null)
      setNotice({ ok: true, text: label('saved') })
    } catch {
      setNotice({ ok: false, text: label('saveFailed') })
    } finally {
      setBusy(null)
    }
  }

  const restoreDefaults = async (): Promise<void> => {
    setBusy('reset')
    setNotice(null)
    try {
      for (const field of FIELDS) {
        const accepted = await scope.unset(field)
        if (!accepted) throw new Error('config clear rejected')
      }
      setDraft(null)
      setNotice({ ok: true, text: label('resetDone') })
    } catch {
      setNotice({ ok: false, text: label('resetFailed') })
    } finally {
      setBusy(null)
    }
  }

  const numberRows: {
    field: NumericKey
    htmlId: string
    labelKey: string
    hintKey: string
    unitKey: string
    min: number
    max: number
    step: number
  }[] = [
    { field: 'maxReplyLength', htmlId: 'dsh-next-prompt-max-reply-length', labelKey: 'maxReplyLengthLabel', hintKey: 'maxReplyLengthHint', unitKey: 'unitChars', min: 40, max: 240, step: 1 },
    { field: 'maxPredictionTokens', htmlId: 'dsh-next-prompt-max-prediction-tokens', labelKey: 'maxPredictionTokensLabel', hintKey: 'maxPredictionTokensHint', unitKey: 'unitTokens', min: 200, max: 2000, step: 50 },
    { field: 'timeoutSeconds', htmlId: 'dsh-next-prompt-timeout', labelKey: 'timeoutLabel', hintKey: 'timeoutHint', unitKey: 'unitSeconds', min: 2, max: 120, step: 0.5 },
  ]

  return (
    <section style={styles.section} aria-labelledby="dsh-next-prompt-settings-title">
      <h2 id="dsh-next-prompt-settings-title" style={styles.heading}>{label('title')}</h2>
      <p style={styles.intro}>{label('intro')}</p>
      <div style={styles.panel}>
        <div style={{ ...styles.row, borderTop: 'none' }}>
          <div style={styles.copy}>
            <label htmlFor="dsh-next-prompt-auto-predict" style={styles.label}>{label('autoPredictLabel')}</label>
            <span id="dsh-next-prompt-auto-predict-hint" style={styles.hint}>{label('autoPredictHint')}</span>
          </div>
          <div style={styles.control}>
            <input
              id="dsh-next-prompt-auto-predict"
              type="checkbox"
              checked={shown.autoPredict}
              disabled={disabled}
              aria-describedby="dsh-next-prompt-auto-predict-hint"
              onChange={event => edit({ autoPredict: event.target.checked })}
              style={styles.checkbox}
            />
          </div>
        </div>
        {numberRows.map((item, index) => (
          <div key={item.field} style={{ ...styles.row, borderTop: `1px solid ${COLOR_BORDER}` }}>
            <div style={styles.copy}>
              <label htmlFor={item.htmlId} style={styles.label}>{label(item.labelKey)}</label>
              <span id={`${item.htmlId}-hint`} style={styles.hint}>{label(item.hintKey)}</span>
            </div>
            <div style={styles.control}>
              <input
                id={item.htmlId}
                type="number"
                inputMode="decimal"
                value={shown[item.field]}
                min={item.min}
                max={item.max}
                step={item.step}
                disabled={disabled}
                aria-describedby={`${item.htmlId}-hint`}
                onChange={event => edit({ [item.field]: event.target.value })}
                style={styles.input}
              />
              <span style={styles.unit}>{label(item.unitKey)}</span>
            </div>
          </div>
        ))}
      </div>
      <div style={styles.actions}>
        <button
          type="button"
          onClick={() => { void save() }}
          disabled={disabled}
          style={{ ...styles.button, ...styles.saveButton, opacity: disabled ? 0.45 : 1, cursor: disabled ? 'default' : 'pointer' }}
        >
          {busy === 'save' ? label('saving') : label('save')}
        </button>
        <button
          type="button"
          onClick={() => { void restoreDefaults() }}
          disabled={disabled}
          style={{ ...styles.button, ...styles.resetButton, opacity: disabled ? 0.45 : 1, cursor: disabled ? 'default' : 'pointer' }}
        >
          {busy === 'reset' ? label('resetting') : label('reset')}
        </button>
      </div>
      {loading ? <p role="status" style={styles.status}>{label('loading')}</p> : null}
      {!loading && !writable ? <p role="status" style={styles.status}>{label('readOnly')}</p> : null}
      {notice !== null ? (
        <p role="status" aria-live="polite" style={{ ...styles.status, color: notice.ok ? COLOR_SECONDARY : 'var(--dsw-alias-state-error-primary, #b42318)' }}>
          {notice.text}
        </p>
      ) : null}
      <p style={styles.footer}>{label('footerNote')}</p>
    </section>
  )
}
