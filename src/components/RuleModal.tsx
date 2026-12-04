import { useState } from 'react'
import type { Rule, RuleExample } from '../data/types'
import { useStore } from '../state/store'
import { EXAMPLES } from '../public/examples'
import { GlyphView } from './GlyphView'
import { Close, Plus, Trash } from './icons'

const KINDS = ['Word order', 'Marker', 'Tense', 'Formality', 'Phonology', 'Orthography']

export function RuleModal({ rule, onClose }: { rule?: Rule; onClose: () => void }) {
  const { entries, actions } = useStore()
  const [title, setTitle] = useState(rule?.title ?? '')
  const [kind, setKind] = useState(rule?.kind ?? '')
  const [summary, setSummary] = useState(rule?.summary ?? '')
  const [body, setBody] = useState(rule?.body ?? '')
  const [examples, setExamples] = useState<RuleExample[]>(
    rule?.examples?.length ? rule.examples : [{ text: '', gloss: '' }],
  )
  const [entryIds, setEntryIds] = useState<string[]>(rule?.entryIds ?? [])
  const [saving, setSaving] = useState(false)

  const toggleEntry = (id: string) => {
    setEntryIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const updateExample = (index: number, patch: Partial<RuleExample>) => {
    setExamples((prev) => prev.map((example, i) => (i === index ? { ...example, ...patch } : example)))
  }

  const save = async () => {
    if (saving) return
    setSaving(true)
    await actions.upsertRule({ id: rule?.id, title, kind, summary, body, examples, entryIds })
    setSaving(false)
    onClose()
  }

  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-rule"
        role="dialog"
        aria-modal="true"
        aria-label={rule ? 'Edit rule' : 'New rule'}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>{rule ? 'Edit rule' : 'New rule'}</h2>
          <span className="rule-badge">Reference only</span>
          <div className="spacer" />
          <button className="icon-btn" onClick={onClose} title="Close">
            <Close size={16} />
          </button>
        </div>

        <div className="rule-form">
          <label className="field">
            <span className="field-label">Title</span>
            <input
              className="input"
              autoFocus
              value={title}
              placeholder="Question marker"
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>

          <div className="rule-form-row">
            <label className="field">
              <span className="field-label">Kind</span>
              <input
                className="input"
                list="rule-kinds"
                value={kind}
                placeholder="Marker"
                onChange={(event) => setKind(event.target.value)}
              />
              <datalist id="rule-kinds">
                {KINDS.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>
            <label className="field">
              <span className="field-label">Summary</span>
              <input
                className="input"
                value={summary}
                placeholder="Prefix before the noun phrase"
                onChange={(event) => setSummary(event.target.value)}
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">Notes</span>
            <textarea
              className="input textarea"
              rows={3}
              value={body}
              placeholder="Exceptions, history, or what you are still unsure about."
              onChange={(event) => setBody(event.target.value)}
            />
          </label>

          <div className="field">
            <span className="field-label">Examples</span>
            {examples.map((example, index) => (
              <div key={index} className="example-row">
                <input
                  className="input"
                  value={example.text}
                  // The example placeholders are in src/public/examples.ts.
                  placeholder={EXAMPLES.ruleExampleText}
                  onChange={(event) => updateExample(index, { text: event.target.value })}
                />
                <input
                  className="input"
                  value={example.gloss ?? ''}
                  placeholder={EXAMPLES.ruleExampleGloss}
                  onChange={(event) => updateExample(index, { gloss: event.target.value })}
                />
                <button
                  className="mini danger"
                  title="Remove example"
                  onClick={() => setExamples((prev) => prev.filter((_, i) => i !== index))}
                >
                  <Trash size={12} />
                </button>
              </div>
            ))}
            <button
              className="btn tiny ghost"
              onClick={() => setExamples((prev) => [...prev, { text: '', gloss: '' }])}
            >
              <Plus size={12} /> Add example
            </button>
          </div>

          <div className="field">
            <span className="field-label">
              Linked symbols{entryIds.length ? ` (${entryIds.length})` : ''}
            </span>
            <div className="rule-picker">
              {entries.map((entry) => (
                <button
                  key={entry.id}
                  className={`picker-tile${entryIds.includes(entry.id) ? ' on' : ''}`}
                  onClick={() => toggleEntry(entry.id)}
                  title={entry.name || entry.meaning || `Glyph #${entry.glyphNumber}`}
                >
                  <GlyphView visual={entry.visual} className="picker-glyph" />
                </button>
              ))}
              {entries.length === 0 ? <p className="muted small">No symbols yet.</p> : null}
            </div>
          </div>
        </div>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void save()} disabled={!title.trim() || saving}>
            Save rule
          </button>
        </div>
      </div>
    </div>
  )
}
