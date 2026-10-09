// Holds which snapshot is being edited in EditMetadataDialog and applies a
// successful save to the list. The dialog owns the form and the password.
import { useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { updateSnapshotMetadata } from '../services/snapshotService'
import type { DatabaseSnapshot } from '../types'
import type { MetadataValues } from '../components/EditMetadataDialog'

interface Deps {
  notify: (msg: string, severity: 'success' | 'error') => void
  setSnapshots: React.Dispatch<React.SetStateAction<DatabaseSnapshot[]>>
}

export function useSnapshotMetadataEdit({ notify, setSnapshots }: Deps) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<DatabaseSnapshot | null>(null)

  const startEdit = useCallback((snap: DatabaseSnapshot) => setTarget(snap), [])
  const cancelEdit = useCallback(() => setTarget(null), [])

  const save = useCallback(async (values: MetadataValues, password: string) => {
    if (!target) return { success: false }
    const result = await updateSnapshotMetadata(target.id, values.label, password, values.description)
    if (result.success) {
      const id = target.id
      setSnapshots(prev => prev.map(s => s.id === id ? {
        ...s,
        label: values.label || undefined,
        description: values.description || undefined,
      } : s))
      setTarget(null)
      notify(t('database.editMetadata.saved'), 'success')
    }
    return result
  }, [target, notify, setSnapshots, t])

  return { target, startEdit, cancelEdit, save }
}
