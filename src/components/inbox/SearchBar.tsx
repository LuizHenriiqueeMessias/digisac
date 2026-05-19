'use client'
// SearchBar — input with 300ms debounce.
import { useState, useEffect } from 'react'
import { useDebounce as useDebouncedValue } from 'use-debounce'
import { Search } from 'lucide-react'

interface SearchBarProps {
  onSearch: (term: string) => void
}

export function SearchBar({ onSearch }: SearchBarProps) {
  const [value, setValue] = useState('')
  const [debouncedValue] = useDebouncedValue(value, 300)

  useEffect(() => {
    onSearch(debouncedValue)
  }, [debouncedValue, onSearch])

  return (
    <div className="inp-wrap">
      <Search className="inp-icon" style={{ width: 14, height: 14 }} />
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Buscar conversa..."
        className="inp with-icon"
        aria-label="Buscar conversa"
      />
    </div>
  )
}
