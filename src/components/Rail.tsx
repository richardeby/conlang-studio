import { useMemo, useState } from 'react'
import { alphabetOf, numbersOf, punctuationOf } from '../domain/dictionary'
import { useStore } from '../state/store'
import { confirmThen } from '../public/confirm'
import { Plus, Trash } from './icons'
import { QuickAlphabet } from './QuickAlphabet'

export function Rail({
  onCreate,
  onImportImage,
}: {
  onCreate: () => void
  onImportImage: () => void
}) {
  const { projects, project, entries, selectedId, view, actions } = useStore()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const groups = useMemo(
    () => [
      { id: 'alphabet', label: 'Letters', entries: alphabetOf(entries) },
      { id: 'numbers', label: 'Numbers', entries: numbersOf(entries) },
      { id: 'punctuation', label: 'Punctuation', entries: punctuationOf(entries) },
    ],
    [entries],
  )

  const commitRename = async (id: string) => {
    if (editingId !== id) return
    const value = draft.trim()
    setEditingId(null)
    if (value && value !== projects.find((item) => item.id === id)?.name) {
      await actions.renameProject(id, value)
    }
  }

  return (
    <aside className="rail">
      <div className="rail-head">
        <h2>Projects</h2>
        <button className="mini-add" onClick={onCreate} title="New language">
          <Plus size={15} />
        </button>
      </div>

      <nav className="rail-nav" aria-label="Views">
        <button
          className={view === 'library' ? 'on' : ''}
          onClick={() => actions.setView('library')}
          aria-current={view === 'library' ? 'page' : undefined}
        >
          Library
        </button>
        <button
          className={view === 'canvas' ? 'on' : ''}
          onClick={() => actions.setView('canvas')}
          aria-current={view === 'canvas' ? 'page' : undefined}
        >
          Canvas
        </button>
        <button
          className={view === 'reference' ? 'on' : ''}
          onClick={() => actions.setView('reference')}
          aria-current={view === 'reference' ? 'page' : undefined}
        >
          Reference
        </button>
        <button
          className={view === 'grammar' ? 'on' : ''}
          onClick={() => actions.setView('grammar')}
          aria-current={view === 'grammar' ? 'page' : undefined}
        >
          Grammar
        </button>
      </nav>

      <div className="projects">
        {projects.map((item) => (
          <div
            key={item.id}
            className={`project-row${item.id === project?.id ? ' on' : ''}`}
            onClick={() => void actions.selectProject(item.id)}
          >
            <span className={`dot dot-${item.kind}`} />
            {editingId === item.id ? (
              <input
                className="project-rename"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onClick={(event) => event.stopPropagation()}
                onBlur={() => void commitRename(item.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void commitRename(item.id)
                  if (event.key === 'Escape') setEditingId(null)
                }}
              />
            ) : (
              <span
                className="project-name"
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  setEditingId(item.id)
                  setDraft(item.name)
                }}
                title="Double-click to rename"
              >
                {item.name}
              </span>
            )}
            <button
              className="project-del"
              title={`Delete ${item.name}`}
              onClick={(event) => {
                event.stopPropagation()
                confirmThen(
                  `Delete "${item.name}" and all of its symbols?`,
                  { title: 'Delete language', confirm: 'Delete', danger: true },
                  () => void actions.deleteProject(item.id),
                )
              }}
            >
              <Trash size={13} />
            </button>
          </div>
        ))}

        {projects.length === 0 ? (
          <button className="empty-project" onClick={onCreate}>
            <Plus size={14} /> Create your first language
          </button>
        ) : null}
      </div>

      {/* The public copy keeps everything in the visitor's browser: say so where the languages are listed. */}
      {__PUBLIC__ ? (
        <p className="rail-note" data-testid="keep-note">
          Your work stays in this browser. Save a file to keep it.
        </p>
      ) : null}

      <QuickAlphabet
        groups={groups}
        selectedId={selectedId}
        onSelect={(id) => actions.paletteTap(id)}
        onImport={onImportImage}
      />
    </aside>
  )
}
