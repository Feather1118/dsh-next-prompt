/**
 * Settings section for the plugin's volatile Config fields. The Host projects
 * those fields through configForms; saving writes the current DSH profile and
 * the Host settings view reads the updated values immediately. The prediction
 * model picker and its reasoning efforts come from read-only Host RPCs backed
 * by the live LLM adapter registry.
 */
import type { AutoPredictionClient } from './auto-client'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import {
  NEXT_PROMPT_CHANNEL,
  NEXT_PROMPT_RPC_MODEL_INFO,
  NEXT_PROMPT_RPC_MODELS,
  isOurFreeModelProvider,
} from '../shared.mjs'

interface ConfigValue {
  autoPredict?: boolean
  autoPredictSessions?: string
  maxReplyLength?: number
  maxPredictionTokens?: number
  predictionTimeoutMs?: number
  predictProvider?: string
  predictModel?: string
  predictReasoningEffort?: string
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
  mutate?(ops: readonly ConfigMutationOp[]): Promise<boolean>
}

type ConfigMutationOp =
  | { op: 'set'; path: string[]; value: unknown }
  | { op: 'unset'; path: string[] }

interface RpcConnection {
  rpc: {
    call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<any>
  }
}

export interface SettingsSectionProps {
  auto: AutoPredictionClient
  scope: ConfigFormScope
  connection?: RpcConnection
  t?: (key: string) => string
}

type NumericKey = 'maxReplyLength' | 'maxPredictionTokens' | 'timeoutSeconds'

interface Draft {
  autoPredict: boolean
  autoPredictSessions: string
  maxReplyLength: string
  maxPredictionTokens: string
  timeoutSeconds: string
  predictProvider: string
  predictModel: string
  predictReasoningEffort: string
}

interface ModelOption {
  provider: string
  id: string
  name: string
}

interface ProviderOption {
  id: string
  name: string
}

interface ModelListState {
  loading: boolean
  failed: boolean
  providers: ProviderOption[]
  models: ModelOption[]
}

interface EffortOption {
  id: string
  name: string
  description?: string
}

interface EffortState {
  key: string
  loading: boolean
  failed: boolean
  efforts: EffortOption[]
}

type Notice = { ok: boolean; text: string } | null

const DEFAULT_TIMEOUT_SECONDS = 20
const DEFAULT_REPLY_LENGTH = 160
const DEFAULT_MAX_TOKENS = 700
const FIELDS = [
  'autoPredict',
  'autoPredictSessions',
  'maxReplyLength',
  'maxPredictionTokens',
  'predictionTimeoutMs',
  'predictProvider',
  'predictModel',
  'predictReasoningEffort',
] as const

const COLOR_PRIMARY = 'var(--dsw-alias-label-primary)'
const COLOR_SECONDARY = 'var(--dsw-alias-label-secondary)'
const COLOR_BORDER = 'var(--dsw-alias-border-l2)'
const COLOR_SURFACE = 'var(--dsw-specific-input-major)'
const COLOR_ACCENT = 'var(--dsw-alias-state-business-primary)'
const COLOR_ERROR = 'var(--dsw-alias-state-error-primary, #b42318)'
const RADIUS = 'var(--dsw-radius-md)'

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback

const stringOr = (value: unknown): string => typeof value === 'string' ? value : ''

function toDraft(value: ConfigValue | undefined): Draft {
  return {
    autoPredict: value?.autoPredict !== false,
    autoPredictSessions: value?.autoPredictSessions ?? 'mounted',
    maxReplyLength: String(numberOr(value?.maxReplyLength, DEFAULT_REPLY_LENGTH)),
    maxPredictionTokens: String(numberOr(value?.maxPredictionTokens, DEFAULT_MAX_TOKENS)),
    timeoutSeconds: String(numberOr(value?.predictionTimeoutMs, DEFAULT_TIMEOUT_SECONDS * 1000) / 1000),
    predictProvider: stringOr(value?.predictProvider),
    predictModel: stringOr(value?.predictModel),
    predictReasoningEffort: stringOr(value?.predictReasoningEffort),
  }
}

function encodeModelChoice(provider: string, model: string): string {
  return provider === '' || model === '' ? '' : JSON.stringify([provider, model])
}

function decodeModelChoice(value: string): { provider: string; model: string } {
  if (value === '') return { provider: '', model: '' }
  try {
    const parsed = JSON.parse(value)
    if (Array.isArray(parsed) && typeof parsed[0] === 'string' && typeof parsed[1] === 'string') {
      return { provider: parsed[0], model: parsed[1] }
    }
  } catch {
    // Fall through to the default route.
  }
  return { provider: '', model: '' }
}

const modelOptionText = (model: ModelOption, tag: string): string => {
  const base = model.name !== '' && model.name !== model.id ? `${model.name} (${model.id})` : model.id
  return isOurFreeModelProvider(model.provider) && tag !== '' ? `${tag} ${base}` : base
}

const styles: Record<string, CSSProperties> = {
  section: { display: 'grid', gap: '14px', maxWidth: '680px', padding: '16px 0 32px', color: COLOR_PRIMARY },
  heading: { margin: 0, fontSize: '18px', fontWeight: 650, lineHeight: 1.4, color: COLOR_PRIMARY },
  intro: { margin: 0, fontSize: '13px', lineHeight: 1.7, color: COLOR_SECONDARY },
  panel: { display: 'grid', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, overflow: 'hidden' },
  row: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '18px', padding: '14px 16px', flexWrap: 'wrap' },
  copy: { display: 'grid', gap: '4px', flex: '1 1 300px', minWidth: 0 },
  label: { fontSize: '13.5px', fontWeight: 600, lineHeight: 1.45, color: COLOR_PRIMARY },
  hint: { fontSize: '12.5px', lineHeight: 1.65, color: COLOR_SECONDARY },
  control: { display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '7px', flex: 'none' },
  input: { width: '104px', height: '34px', boxSizing: 'border-box', padding: '0 9px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, background: COLOR_SURFACE, color: COLOR_PRIMARY, fontSize: '13px', fontFamily: 'inherit', textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  select: { height: '34px', maxWidth: '268px', minWidth: '180px', boxSizing: 'border-box', padding: '0 8px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, background: COLOR_SURFACE, color: COLOR_PRIMARY, fontSize: '13px', fontFamily: 'inherit' },
  effortSelect: { height: '34px', maxWidth: '268px', minWidth: '180px', boxSizing: 'border-box', padding: '0 8px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, background: COLOR_SURFACE, color: COLOR_PRIMARY, fontSize: '13px', fontFamily: 'inherit' },
  unit: { minWidth: '44px', fontSize: '12.5px', color: COLOR_SECONDARY },
  checkbox: { width: '17px', height: '17px', margin: 0, accentColor: COLOR_ACCENT, cursor: 'pointer' },
  actions: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px' },
  button: { padding: '7px 14px', border: `1px solid ${COLOR_BORDER}`, borderRadius: RADIUS, background: 'transparent', color: COLOR_PRIMARY, fontFamily: 'inherit', fontSize: '13px', fontWeight: 600, lineHeight: 1.4, cursor: 'pointer' },
  saveButton: { borderColor: COLOR_ACCENT, color: COLOR_ACCENT },
  resetButton: { borderColor: 'transparent', color: COLOR_SECONDARY },
  status: { margin: 0, fontSize: '12.5px', lineHeight: 1.6, color: COLOR_SECONDARY },
  footer: { margin: 0, fontSize: '12px', lineHeight: 1.6, color: COLOR_SECONDARY },
}

export function SettingsSection({ scope, connection, t, auto }: SettingsSectionProps): ReactNode {
  const subscribe = useCallback((listener: () => void) => scope.subscribe(listener), [scope])
  const getSnapshot = useCallback(() => scope.getSnapshot(), [scope])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)

  const connectionRef = useRef(connection)
  connectionRef.current = connection

  const [outcome, setOutcome] = useState('unknown')
  useEffect(() => {
    if (!connection) return
    const controller = new AbortController()
    connection.rpc.call(NEXT_PROMPT_CHANNEL, 'status', {}, controller.signal).then(result => {
      if (!controller.signal.aborted) setOutcome(result?.ok ? result.value : 'offline')
    }).catch(() => {
      if (!controller.signal.aborted) setOutcome('offline')
    })
    return () => controller.abort()
  }, [connection])

  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [notice, setNotice] = useState<Notice>(null)
  const [modelList, setModelList] = useState<ModelListState>({ loading: false, failed: false, providers: [], models: [] })
  const [effortState, setEffortState] = useState<EffortState>({ key: '', loading: false, failed: false, efforts: [] })

  const label = (key: string): string => (typeof t === 'function' ? t(key) : key)
  const current = toDraft(snapshot?.value)
  const shown = draft ?? current
  const loading = snapshot?.status === 'loading'
  const writable = snapshot?.writable === true && !loading
  const disabled = !writable || busy !== null

  const selectedProvider = shown.predictProvider
  const selectedModel = shown.predictModel
  const hasFixedModel = selectedProvider !== '' && selectedModel !== ''
  const pairKey = hasFixedModel ? `${selectedProvider}\u0000${selectedModel}` : ''

  // Load the configured model catalog once. The Host reads it from live LLM
  // adapters, so no provider credentials are handled by this page.
  useEffect(() => {
    const controller = new AbortController()
    let alive = true
    const rpc = connectionRef.current?.rpc
    if (!rpc || typeof rpc.call !== 'function') return undefined
    setModelList(previous => ({ ...previous, loading: true, failed: false }))
    void rpc.call(NEXT_PROMPT_CHANNEL, NEXT_PROMPT_RPC_MODELS, {}, controller.signal).then((result: any) => {
      if (!alive) return
      if (result?.ok && result.value && Array.isArray(result.value.models)) {
        const providers: ProviderOption[] = (Array.isArray(result.value.providers) ? result.value.providers : [])
          .filter((provider: any) => provider !== null && typeof provider === 'object' && typeof provider.id === 'string' && provider.id !== '')
          .map((provider: any) => ({
            id: provider.id,
            name: typeof provider.name === 'string' && provider.name !== '' ? provider.name : provider.id,
          }))
        const models: ModelOption[] = result.value.models
          .filter((model: any) => model !== null && typeof model === 'object' && typeof model.provider === 'string' && typeof model.id === 'string' && model.id !== '')
          .map((model: any) => ({
            provider: model.provider,
            id: model.id,
            name: typeof model.name === 'string' && model.name !== '' ? model.name : model.id,
          }))
        setModelList({ loading: false, failed: false, providers, models })
      } else {
        setModelList(previous => ({ ...previous, loading: false, failed: true }))
      }
    }).catch(() => {
      if (alive) setModelList(previous => ({ ...previous, loading: false, failed: true }))
    })
    return () => {
      alive = false
      controller.abort()
    }
  }, [])

  // Resolve the selected fixed model's available reasoning efforts on demand.
  useEffect(() => {
    if (!hasFixedModel) return undefined
    const controller = new AbortController()
    let alive = true
    setEffortState({ key: pairKey, loading: true, failed: false, efforts: [] })
    const rpc = connectionRef.current?.rpc
    if (!rpc || typeof rpc.call !== 'function') {
      setEffortState({ key: pairKey, loading: false, failed: true, efforts: [] })
      return undefined
    }
    void rpc.call(
      NEXT_PROMPT_CHANNEL,
      NEXT_PROMPT_RPC_MODEL_INFO,
      { provider: selectedProvider, model: selectedModel },
      controller.signal,
    ).then((result: any) => {
      if (!alive) return
      if (result?.ok && Array.isArray(result.value?.efforts)) {
        const efforts: EffortOption[] = result.value.efforts
          .filter((effort: any) => effort !== null && typeof effort === 'object' && typeof effort.id === 'string' && effort.id !== '')
          .map((effort: any) => ({
            id: effort.id,
            name: typeof effort.name === 'string' && effort.name !== '' ? effort.name : effort.id,
            ...(typeof effort.description === 'string' && effort.description !== '' ? { description: effort.description } : {}),
          }))
        setEffortState({ key: pairKey, loading: false, failed: false, efforts })
      } else {
        setEffortState({ key: pairKey, loading: false, failed: true, efforts: [] })
      }
    }).catch(() => {
      if (alive) setEffortState({ key: pairKey, loading: false, failed: true, efforts: [] })
    })
    return () => {
      alive = false
      controller.abort()
    }
  }, [hasFixedModel, pairKey, selectedProvider, selectedModel])

  const edit = (patch: Partial<Draft>): void => {
    setDraft(previous => ({ ...(previous ?? current), ...patch }))
    setNotice(null)
  }

  const applyOps = async (ops: readonly ConfigMutationOp[]): Promise<boolean> => {
    if (typeof scope.mutate === 'function') return await scope.mutate(ops)
    for (const operation of ops) {
      const accepted = operation.op === 'set'
        ? await scope.set(operation.path[0], operation.value)
        : await scope.unset(operation.path[0])
      if (!accepted) return false
    }
    return true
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
    if ((shown.predictProvider === '') !== (shown.predictModel === '')) {
      setNotice({ ok: false, text: label('invalidModel') })
      return
    }

    setBusy('save')
    setNotice(null)
    try {
      const writes: [string, unknown][] = [
        ['autoPredict', shown.autoPredict],
        ['autoPredictSessions', shown.autoPredictSessions],
        ['maxReplyLength', maxReplyLength],
        ['maxPredictionTokens', maxPredictionTokens],
        ['predictionTimeoutMs', timeoutMs],
        ['predictProvider', shown.predictProvider],
        ['predictModel', shown.predictModel],
        ['predictReasoningEffort', hasFixedModel ? shown.predictReasoningEffort : ''],
      ]
      const accepted = await applyOps(writes.map(([field, value]) => ({ op: 'set', path: [field], value })))
      if (!accepted) throw new Error('config write rejected')
      auto.refresh()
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
      const accepted = await applyOps(FIELDS.map(field => ({ op: 'unset', path: [field] })))
      if (!accepted) throw new Error('config clear rejected')
      auto.refresh()
      setDraft(null)
      setNotice({ ok: true, text: label('resetDone') })
    } catch {
      setNotice({ ok: false, text: label('resetFailed') })
    } finally {
      setBusy(null)
    }
  }

  // Group models by provider for the single select. A configured pair missing
  // from the catalog is kept as an option so a value is never silently lost.
  const modelGroups = new Map<string, { name: string; options: ModelOption[] }>()
  for (const provider of modelList.providers) {
    if (!modelGroups.has(provider.id)) modelGroups.set(provider.id, { name: provider.name, options: [] })
  }
  for (const model of modelList.models) {
    let group = modelGroups.get(model.provider)
    if (group === undefined) {
      group = { name: model.provider, options: [] }
      modelGroups.set(model.provider, group)
    }
    group.options.push(model)
  }
  const selectedInCatalog = hasFixedModel && modelList.models.some(model => model.provider === selectedProvider && model.id === selectedModel)
  if (hasFixedModel && !selectedInCatalog) {
    let group = modelGroups.get(selectedProvider)
    if (group === undefined) {
      group = { name: selectedProvider, options: [] }
      modelGroups.set(selectedProvider, group)
    }
    group.options.unshift({ provider: selectedProvider, id: selectedModel, name: selectedModel })
  }
  const hasOfmModels = modelList.models.some(model => isOurFreeModelProvider(model.provider))
    || (hasFixedModel && isOurFreeModelProvider(selectedProvider))
  const effortMatchesPair = hasFixedModel && effortState.key === pairKey
  const selectedEffortInList = effortMatchesPair && effortState.efforts.some(effort => effort.id === shown.predictReasoningEffort)
  const extraEffort = effortMatchesPair && shown.predictReasoningEffort !== '' && !selectedEffortInList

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
      <p style={styles.status}>{label('recent')} {label('outcome_' + outcome)}</p>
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

        <div style={{ ...styles.row, borderTop: `1px solid ${COLOR_BORDER}` }}>
          <div style={styles.copy}>
            <label htmlFor="dsh-next-prompt-policy" style={styles.label}>{label('policy')}</label>
            <span style={styles.hint}>{label('policyHint')}</span>
          </div>
          <div style={styles.control}>
            <select id="dsh-next-prompt-policy" style={styles.select}
              disabled={disabled || !shown.autoPredict} value={shown.autoPredictSessions}
              onChange={event => edit({ autoPredictSessions: event.target.value })}>
              <option value="mounted">{label('mounted')}</option>
              <option value="active-only">{label('activeOnly')}</option>
              <option value="manual">{label('manual')}</option>
            </select>
          </div>
        </div>
        <div style={{ ...styles.row, borderTop: `1px solid ${COLOR_BORDER}` }}>
          <div style={styles.copy}>
            <label htmlFor="dsh-next-prompt-model" style={styles.label}>{label('modelLabel')}</label>
            <span id="dsh-next-prompt-model-hint" style={styles.hint}>{label('modelHint')}</span>
            {modelList.loading ? <span style={styles.hint}>{label('modelLoading')}</span> : null}
            {modelList.failed ? <span style={{ ...styles.hint, color: COLOR_ERROR }}>{label('modelLoadFailed')}</span> : null}
            {hasOfmModels ? <span style={styles.hint}>{label('ofmFootnote')}</span> : null}
          </div>
          <div style={styles.control}>
            <select
              id="dsh-next-prompt-model"
              value={hasFixedModel ? encodeModelChoice(selectedProvider, selectedModel) : ''}
              disabled={disabled || modelList.loading}
              aria-describedby="dsh-next-prompt-model-hint"
              onChange={event => {
                const next = decodeModelChoice(event.target.value)
                edit({ predictProvider: next.provider, predictModel: next.model, predictReasoningEffort: '' })
              }}
              style={styles.select}
            >
              <option value="">{label('modelFollow')}</option>
              {[...modelGroups.entries()].map(([providerId, group]) => (
                <optgroup
                  key={providerId}
                  label={isOurFreeModelProvider(providerId) ? `${group.name} · ${label('ofmProviderNote')}` : group.name}
                >
                  {group.options.map(model => (
                    <option key={`${model.provider}\u0000${model.id}`} value={encodeModelChoice(model.provider, model.id)}>
                      {modelOptionText(model, label('ofmModelTag'))}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
        </div>

        {hasFixedModel ? (
          <div style={{ ...styles.row, borderTop: `1px solid ${COLOR_BORDER}` }}>
            <div style={styles.copy}>
              <label htmlFor="dsh-next-prompt-effort" style={styles.label}>{label('effortLabel')}</label>
              <span id="dsh-next-prompt-effort-hint" style={styles.hint}>{label('effortHint')}</span>
            </div>
            <div style={styles.control}>
              <select
                id="dsh-next-prompt-effort"
                value={shown.predictReasoningEffort}
                disabled={disabled || !effortMatchesPair || effortState.loading || effortState.failed || effortState.efforts.length === 0}
                aria-describedby="dsh-next-prompt-effort-hint"
                onChange={event => edit({ predictReasoningEffort: event.target.value })}
                style={styles.effortSelect}
              >
                {!effortMatchesPair || effortState.loading ? (
                  <option value={shown.predictReasoningEffort}>{label('effortLoading')}</option>
                ) : effortState.failed ? (
                  <option value={shown.predictReasoningEffort}>{label('effortLoadFailed')}</option>
                ) : effortState.efforts.length === 0 ? (
                  <option value="">{label('effortNone')}</option>
                ) : (
                  <>
                    <option value="">{label('effortAuto')}</option>
                    {effortState.efforts.map(effort => (
                      <option key={effort.id} value={effort.id}>{effort.name}</option>
                    ))}
                    {extraEffort ? <option value={shown.predictReasoningEffort}>{shown.predictReasoningEffort}</option> : null}
                  </>
                )}
              </select>
            </div>
          </div>
        ) : null}

        {numberRows.map(item => (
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
        <p role="status" aria-live="polite" style={{ ...styles.status, color: notice.ok ? COLOR_SECONDARY : COLOR_ERROR }}>
          {notice.text}
        </p>
      ) : null}
      <p style={styles.footer}>{label('reload')} {label('footerNote')}</p>
    </section>
  )
}
