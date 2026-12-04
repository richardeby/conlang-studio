import { useState } from 'react'
import { useStore } from '../state/store'

export function NewProjectModal({ onClose }: { onClose: () => void }) {
  const { actions } = useStore()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'invented' | 'documented'>('invented')
  const [saving, setSaving] = useState(false)

  const submit = async () => {
    if (saving) return
    setSaving(true)
    await actions.createProject(name, kind)
    onClose()
  }

  return (
    <div className="modal-scrim" onPointerDown={onClose}>
      <div
        className="modal modal-narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2 id="new-project-title">New language</h2>
        </div>

        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="input"
            autoFocus
            value={name}
            // The name a project left blank gets.
            placeholder="Untitled Language"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit()
            }}
          />
        </label>

        <fieldset className="radio-set">
          <legend className="field-label">What are you making?</legend>
          <label className={`radio-card${kind === 'invented' ? ' on' : ''}`}>
            <input
              type="radio"
              name="kind"
              checked={kind === 'invented'}
              onChange={() => setKind('invented')}
            />
            <strong>Invented language</strong>
            <span>New symbols start as known, ready for meaning.</span>
          </label>
          <label className={`radio-card${kind === 'documented' ? ' on' : ''}`}>
            <input
              type="radio"
              name="kind"
              checked={kind === 'documented'}
              onChange={() => setKind('documented')}
            />
            <strong>Documented script</strong>
            <span>New symbols start as unknown, so nothing is invented for you.</span>
          </label>
        </fieldset>

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void submit()} disabled={saving}>
            Create project
          </button>
        </div>
      </div>
    </div>
  )
}
