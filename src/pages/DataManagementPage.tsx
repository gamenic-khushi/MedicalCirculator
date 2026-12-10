import type { Models } from 'appwrite'
import { AnimatePresence } from 'motion/react'
import { Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Toast } from '@/components/common/Toast'
import { LoadingOverlay } from '@/components/common/LoadingOverlay'
import { LoadingState } from '@/components/common/LoadingState'
import { DataRecordTable } from '@/components/data/DataRecordTable'
import { useModel3D } from '@/hooks/useModel3D'
import { useToast } from '@/hooks/useToast'
import { duplicateFolder } from '@/lib/duplicateFolder'
import { DELETE_FAILED, LOAD_FAILED, LOADING_DATA, SAVE_FAILED } from '@/lib/messages'
import { appwriteConfig } from '@/services/appwrite/config'
import { databaseService } from '@/services/appwrite/database'
import { storageService } from '@/services/appwrite/storage'
import type { DataRecord } from '@/types/dataRecord'

type DataRecordRow = Models.Row & Omit<DataRecord, 'id'>

function todayDisplayDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}/${month}/${day}`
}

export function DataManagementPage() {
  const navigate = useNavigate()
  const { setModel } = useModel3D()
  const [records, setRecords] = useState<DataRecord[]>([])
  const [query, setQuery] = useState('')
  const [loadError, setLoadError] = useState(false)
  // The list is on its way: shown as loading, not as an empty list.
  const [isLoading, setIsLoading] = useState(true)
  const { toast, showToast } = useToast()
  const duplicatingRef = useRef(false)
  const [isDuplicating, setIsDuplicating] = useState(false)

  useEffect(() => {
    databaseService
      .listAll<DataRecordRow>('data_records')
      .then(({ rows }) => {
        // listAll returns the oldest first; the newest folder goes at the top.
        const loaded = rows.map(({ $id, ...rest }) => ({ id: $id, ...rest })).reverse()
        setRecords(loaded)
      })
      .catch((error) => {
        console.error(error)
        setLoadError(true)
      })
      .finally(() => setIsLoading(false))
  }, [])

  const filteredRecords = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    if (!normalized) return records
    return records.filter(
      (record) =>
        record.category.toLowerCase().includes(normalized) ||
        record.owner.toLowerCase().includes(normalized),
    )
  }, [records, query])

  function handleAddNew() {
    setModel(null)
    navigate('/data/3d-analysis')
  }

  function handleEditRecord(record: DataRecord) {
    navigate('/data/learning-content', { state: { dataRecordId: record.id } })
  }

  async function handleDelete(id: string) {
    try {
      const modelFileId = records.find((record) => record.id === id)?.modelFileId
      await databaseService.remove('data_records', id)
      if (modelFileId) {
        try {
          await storageService.remove(appwriteConfig.bucketId, modelFileId)
        } catch (error) {
          console.error(error)
        }
      }
      setRecords((prev) => prev.filter((record) => record.id !== id))
    } catch (error) {
      console.error(error)
      showToast(DELETE_FAILED, 'error')
    }
  }

  async function handleUpdateCategory(id: string, category: string) {
    try {
      await databaseService.update<DataRecordRow>('data_records', id, { category })
      setRecords((prev) =>
        prev.map((record) => (record.id === id ? { ...record, category } : record)),
      )
    } catch (error) {
      console.error(error)
      showToast(SAVE_FAILED, 'error')
    }
  }

  async function handleDuplicate(record: DataRecord) {
    // One copy at a time: it takes a moment (the model and every capture are copied).
    if (duplicatingRef.current) return
    duplicatingRef.current = true
    setIsDuplicating(true)
    try {
      const copy = await duplicateFolder(record, todayDisplayDate())
      // The copy is a new folder, so it goes at the top like any other.
      setRecords((prev) => [copy, ...prev])
    } catch (error) {
      console.error(error)
      showToast(SAVE_FAILED, 'error')
    } finally {
      duplicatingRef.current = false
      setIsDuplicating(false)
    }
  }

  return (
    <div className="px-4 py-6 sm:px-8 lg:px-14 lg:py-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold text-gray-900">3D解析</h1>
          <button
            type="button"
            onClick={handleAddNew}
            className="flex items-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:from-blue-700 hover:to-indigo-700"
          >
            新規追加
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="検索"
            className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none focus:border-indigo-400"
          />
        </div>
      </div>

      {loadError ? (
        <p className="mt-6 text-sm text-red-600">{LOAD_FAILED}</p>
      ) : isLoading ? (
        <div className="mt-6">
          <LoadingState />
        </div>
      ) : (
        <div className="mt-6">
          <DataRecordTable
            records={filteredRecords}
            onEdit={handleEditRecord}
            onDelete={handleDelete}
            onDuplicate={handleDuplicate}
            onUpdateCategory={handleUpdateCategory}
          />
        </div>
      )}

      <AnimatePresence>
        {isDuplicating && <LoadingOverlay message={LOADING_DATA} />}
        {toast && <Toast message={toast.message} variant={toast.variant} />}
      </AnimatePresence>
    </div>
  )
}
