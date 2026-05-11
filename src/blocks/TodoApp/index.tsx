'use client'

import { useState } from 'react'
import cx from '@/component/cx'

type Filter = 'all' | 'active' | 'completed'

interface Todo {
  id: number
  text: string
  completed: boolean
}

export default function TodoApp() {
  const [todos, setTodos] = useState<Todo[]>([
    { id: 1, text: 'Build something awesome', completed: false },
    { id: 2, text: 'Learn Next.js 15', completed: true },
  ])
  const [input, setInput] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const addTodo = () => {
    const trimmed = input.trim()
    if (!trimmed) return
    setTodos((prev) => [...prev, { id: Date.now(), text: trimmed, completed: false }])
    setInput('')
  }

  const toggleTodo = (id: number) =>
    setTodos((prev) =>
      prev.map((t) => (t.id === id ? { ...t, completed: !t.completed } : t))
    )

  const deleteTodo = (id: number) =>
    setTodos((prev) => prev.filter((t) => t.id !== id))

  const clearCompleted = () =>
    setTodos((prev) => prev.filter((t) => !t.completed))

  const filtered = todos.filter((t) => {
    if (filter === 'active') return !t.completed
    if (filter === 'completed') return t.completed
    return true
  })

  const activeCount = todos.filter((t) => !t.completed).length

  const filters: { label: string; value: Filter }[] = [
    { label: 'All', value: 'all' },
    { label: 'Active', value: 'active' },
    { label: 'Completed', value: 'completed' },
  ]

  return (
    <div className="min-h-screen bg-layer-1 flex flex-col items-center px-4 py-16">
      {/* Title */}
      <h1 className="text-5xl font-bold tracking-widest text-brand mb-10 animate-fade-in">
        todos
      </h1>

      {/* Card */}
      <div className="w-full max-w-md shadow-2xl rounded-xl overflow-hidden animate-slide-up">
        {/* Input row */}
        <div className="flex items-center bg-layer-2 px-4 py-3 gap-3 border-b border-layer-3/20">
          {/* Toggle all */}
          <button
            onClick={() => {
              const allDone = todos.every((t) => t.completed)
              setTodos((prev) => prev.map((t) => ({ ...t, completed: !allDone })))
            }}
            className={cx(
              'flex-shrink-0 w-6 h-6 rounded-full border-2 transition-colors',
              todos.length > 0 && todos.every((t) => t.completed)
                ? 'border-brand bg-brand'
                : 'border-layer-3 hover:border-brand'
            )}
            title="Toggle all"
            aria-label="Toggle all todos"
          >
            {todos.length > 0 && todos.every((t) => t.completed) && (
              <svg viewBox="0 0 24 24" className="w-full h-full p-0.5 text-white" fill="none" stroke="currentColor" strokeWidth={3}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            )}
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addTodo()}
            placeholder="What needs to be done?"
            className="flex-1 bg-transparent text-text-primary placeholder-text-tertiary text-base outline-none"
          />

          <button
            onClick={addTodo}
            disabled={!input.trim()}
            className="flex-shrink-0 bg-brand hover:bg-brand-hover disabled:opacity-30 disabled:cursor-not-allowed text-white text-sm font-semibold px-3 py-1.5 rounded-lg transition-colors"
          >
            Add
          </button>
        </div>

        {/* Todo list */}
        <ul className="bg-layer-2 divide-y divide-layer-3/20">
          {filtered.length === 0 && (
            <li className="py-10 text-center text-text-tertiary text-sm">
              {filter === 'completed' ? 'No completed tasks yet.' : 'Nothing to do — enjoy your day!'}
            </li>
          )}
          {filtered.map((todo) => (
            <li
              key={todo.id}
              className="flex items-center gap-3 px-4 py-3 group hover:bg-layer-3/10 transition-colors"
            >
              {/* Checkbox */}
              <button
                onClick={() => toggleTodo(todo.id)}
                className={cx(
                  'flex-shrink-0 w-6 h-6 rounded-full border-2 transition-colors flex items-center justify-center',
                  todo.completed ? 'border-brand bg-brand' : 'border-layer-3 hover:border-brand'
                )}
                aria-label={todo.completed ? 'Mark as incomplete' : 'Mark as complete'}
              >
                {todo.completed && (
                  <svg viewBox="0 0 24 24" className="w-full h-full p-0.5 text-white" fill="none" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </button>

              {/* Text */}
              <span
                className={cx(
                  'flex-1 text-base break-all transition-colors',
                  todo.completed ? 'line-through text-text-tertiary' : 'text-text-primary'
                )}
              >
                {todo.text}
              </span>

              {/* Delete */}
              <button
                onClick={() => deleteTodo(todo.id)}
                className="flex-shrink-0 opacity-0 group-hover:opacity-100 text-text-tertiary hover:text-red-400 transition-all"
                aria-label="Delete todo"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </li>
          ))}
        </ul>

        {/* Footer */}
        {todos.length > 0 && (
          <div className="bg-layer-2 border-t border-layer-3/20 px-4 py-2.5 flex items-center justify-between text-xs text-text-tertiary flex-wrap gap-2">
            <span>{activeCount} {activeCount === 1 ? 'item' : 'items'} left</span>

            {/* Filters */}
            <div className="flex gap-1">
              {filters.map(({ label, value }) => (
                <button
                  key={value}
                  onClick={() => setFilter(value)}
                  className={cx(
                    'px-2.5 py-1 rounded-md border transition-colors',
                    filter === value
                      ? 'border-brand text-brand'
                      : 'border-transparent hover:border-layer-3 text-text-tertiary'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              onClick={clearCompleted}
              className="hover:text-text-primary transition-colors disabled:opacity-30"
              disabled={todos.every((t) => !t.completed)}
            >
              Clear completed
            </button>
          </div>
        )}
      </div>

      <p className="mt-8 text-text-tertiary text-xs">
        Press <kbd className="px-1.5 py-0.5 rounded bg-layer-3 text-text-secondary font-mono">Enter</kbd> or click <strong className="text-text-secondary">Add</strong> to create a task
      </p>
    </div>
  )
}
