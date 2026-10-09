// Holds which backup is being edited in EditMetadataDialog and applies a
// successful save to the list. The dialog owns the form and the password.
import { useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { updateDumpMetadata } from '../services/dumpService'
import type { DatabaseDump } from '../types'
import type { MetadataValues } from '../components/EditMetadataDialog'

interface Deps {
  notify: (msg: string, severity: 'success' | 'error') => void
  setDumps: React.Dispatch<React.SetStateAction<DatabaseDump[]>>
}

export function useDumpMetadataEdit({ notify, setDumps }: Deps) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<DatabaseDump | null>(null)

  const startEdit = useCallback((dump: DatabaseDump) => setTarget(dump), [])
  const cancelEdit = useCallback(() => setTarget(null), [])

  const save = useCallback(async (values: MetadataValues, password: string) => {
    if (!target) return { success: false }
    const result = await updateDumpMetadata(target.id, values.version, values.databaseName, password, values.description)
    if (result.success) {
      const id = target.id
      setDumps(prev => prev.map(d => d.id === id ? {
        ...d,
        version: values.version || undefined,
        databaseName: values.databaseName || undefined,
        description: values.description || undefined,
      } : d))
      setTarget(null)
      notify(t('database.editMetadata.saved'), 'success')
    }
    return result
  }, [target, notify, setDumps, t])

  return { target, startEdit, cancelEdit, save }
}
