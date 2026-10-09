// The metadata edit hooks track the record under edit and apply a successful
// save to the list; the dialog owns the form and the password.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const updateDumpMetadata = vi.hoisted(() => vi.fn())
const updateSnapshotMetadata = vi.hoisted(() => vi.fn())
vi.mock('../services/dumpService', () => ({ updateDumpMetadata }))
vi.mock('../services/snapshotService', () => ({ updateSnapshotMetadata }))

import { useDumpMetadataEdit } from '../hooks/useDumpMetadataEdit'
import { useSnapshotMetadataEdit } from '../hooks/useSnapshotMetadataEdit'
import type { DatabaseDump, DatabaseSnapshot } from '../types'

const dump = { id: 'd1', version: '1.0', databaseName: 'db', originalFilename: 'a.sql' } as DatabaseDump
const other = { id: 'd2', version: '2.0' } as DatabaseDump
const snap = { id: 's1', label: 'before' } as DatabaseSnapshot

const values = { version: '1.1', databaseName: 'newdb', label: 'after', description: '' }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useDumpMetadataEdit', () => {
  it('tracks the backup being edited and clears it on cancel', () => {
    const { result } = renderHook(() => useDumpMetadataEdit({ notify: vi.fn(), setDumps: vi.fn() }))
    expect(result.current.target).toBeNull()
    act(() => result.current.startEdit(dump))
    expect(result.current.target).toBe(dump)
    act(() => result.current.cancelEdit())
    expect(result.current.target).toBeNull()
  })

  it('sends the values with the password and applies them to the list on success', async () => {
    updateDumpMetadata.mockResolvedValue({ success: true })
    const notify = vi.fn()
    const setDumps = vi.fn()
    const { result } = renderHook(() => useDumpMetadataEdit({ notify, setDumps }))
    act(() => result.current.startEdit(dump))

    let outcome
    await act(async () => { outcome = await result.current.save(values, 'secret') })

    expect(outcome).toEqual({ success: true })
    expect(updateDumpMetadata).toHaveBeenCalledWith('d1', '1.1', 'newdb', 'secret', '')
    const updater = setDumps.mock.calls[0][0] as (prev: DatabaseDump[]) => DatabaseDump[]
    expect(updater([dump, other])).toEqual([
      { ...dump, version: '1.1', databaseName: 'newdb', description: undefined },
      other,
    ])
    expect(result.current.target).toBeNull()
    expect(notify).toHaveBeenCalledWith('database.editMetadata.saved', 'success')
  })

  it('keeps the record under edit and returns the error when the save fails', async () => {
    updateDumpMetadata.mockResolvedValue({ success: false, error: 'Invalid operations password.' })
    const notify = vi.fn()
    const setDumps = vi.fn()
    const { result } = renderHook(() => useDumpMetadataEdit({ notify, setDumps }))
    act(() => result.current.startEdit(dump))

    let outcome
    await act(async () => { outcome = await result.current.save(values, 'wrong') })

    expect(outcome).toEqual({ success: false, error: 'Invalid operations password.' })
    expect(setDumps).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(result.current.target).toBe(dump)
  })
})

describe('useSnapshotMetadataEdit', () => {
  it('sends the label and description and applies them to the list on success', async () => {
    updateSnapshotMetadata.mockResolvedValue({ success: true })
    const setSnapshots = vi.fn()
    const { result } = renderHook(() => useSnapshotMetadataEdit({ notify: vi.fn(), setSnapshots }))
    act(() => result.current.startEdit(snap))

    await act(async () => { await result.current.save({ ...values, description: 'notes' }, '') })

    expect(updateSnapshotMetadata).toHaveBeenCalledWith('s1', 'after', '', 'notes')
    const updater = setSnapshots.mock.calls[0][0] as (prev: DatabaseSnapshot[]) => DatabaseSnapshot[]
    expect(updater([snap])).toEqual([{ ...snap, label: 'after', description: 'notes' }])
    expect(result.current.target).toBeNull()
  })
})
