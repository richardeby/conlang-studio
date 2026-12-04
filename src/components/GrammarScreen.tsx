import type { Rule } from '../data/types'
import { useStore } from '../state/store'
import { confirmThen } from '../public/confirm'
import { Plus, Trash } from './icons'

export function GrammarScreen({
  onNew,
  onEdit,
}: {
  onNew: () => void
  onEdit: (rule: Rule) => void
}) {
  const { rules, entries, selectedRuleId, actions } = useStore()
  const byId = new Map(entries.map((entry) => [entry.id, entry]))

  return (
    <main className="main grammar-main">
      <div className="lib-head">
        <div className="lib-title">
          <h2>Grammar</h2>
          <span className="count">
            {rules.length} rule{rules.length === 1 ? '' : 's'}
          </span>
        </div>
        <div className="spacer" />
        <button className="btn primary" onClick={onNew}>
          <Plus size={15} /> New rule
        </button>
      </div>

      <div className="lib-scroll grammar-scroll">
        {rules.length === 0 ? (
          <div className="empty-state small">
            <h3>No rules yet</h3>
            <p>
              Record word order, markers, tense, or formality as you notice them. Rules are reference
              only: the studio files them and links them to symbols, but it never applies them.
            </p>
          </div>
        ) : (
          <div className="rule-list">
            {rules.map((rule) => (
              <article
                key={rule.id}
                className={`rule-card${rule.id === selectedRuleId ? ' on' : ''}`}
                onClick={() => actions.openRule(rule.id)}
              >
                <header className="rule-head">
                  <h3>{rule.title}</h3>
                  {rule.kind ? <span className="kind-chip">{rule.kind}</span> : null}
                  <span className="rule-badge">Reference only</span>
                  <div className="spacer" />
                  <button
                    className="btn tiny ghost"
                    onClick={(event) => {
                      event.stopPropagation()
                      onEdit(rule)
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className="icon-btn"
                    title="Delete rule"
                    onClick={(event) => {
                      event.stopPropagation()
                      confirmThen(
                        `Delete rule “${rule.title}”?`,
                        { title: 'Delete rule', confirm: 'Delete', danger: true },
                        () => void actions.deleteRule(rule.id),
                      )
                    }}
                  >
                    <Trash size={14} />
                  </button>
                </header>

                {rule.summary ? <p className="rule-summary">{rule.summary}</p> : null}
                {rule.body ? <p className="rule-body">{rule.body}</p> : null}

                {rule.examples.length ? (
                  <ul className="rule-examples">
                    {rule.examples.map((example, index) => (
                      <li key={index}>
                        <span className="rule-example-text">{example.text}</span>
                        {example.gloss ? <span className="rule-example-gloss">{example.gloss}</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}

                {rule.entryIds.length ? (
                  <div className="rule-links">
                    {rule.entryIds.map((id) => {
                      const entry = byId.get(id)
                      return (
                        <button
                          key={id}
                          className="ancestor-chip"
                          onClick={(event) => {
                            event.stopPropagation()
                            if (entry) actions.selectEntry(entry.id)
                          }}
                          disabled={!entry}
                        >
                          {entry
                            ? entry.name || entry.meaning || `#${String(entry.glyphNumber).padStart(3, '0')}`
                            : 'removed'}
                        </button>
                      )
                    })}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  )
}
