import { Eye, Pencil, Trash2 } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'

import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { FrameImage } from '@/components/common/FrameImage'
import { LoadingState } from '@/components/common/LoadingState'
import { captureNameOf } from '@/lib/defaultCaptureName'
import { SNAPSHOT_COLUMNS } from '@/lib/snapshotColumns'
import type { LearningContentFrame } from '@/types/learningContentFrame'

import { LearningContentPreviewModal } from './LearningContentPreviewModal'

interface LearningContentTableProps {
  frames: LearningContentFrame[]
  // The list is still on its way: say so instead of "no data".
  isLoading?: boolean
  onEdit: (id: string, data: Omit<LearningContentFrame, 'id' | 'image'>) => void
  onOpenAnalysis: (frame: LearningContentFrame) => void
  onDelete: (id: string) => void
}

// The file name and the picture, then the same values as the 解析結果一覧 on the analysis screen,
// each in a column of the same width (they come from the same SNAPSHOT_COLUMNS, Aki 11/30), then
// the icons. The headings wrap, so they never run into each other; a list too wide for the space
// scrolls sideways.
const NAME_COLUMN = '9rem'
const PICTURE_COLUMN = '12rem'
const ACTIONS_COLUMN = '6.5rem'
const MIN_COLUMN = '5rem'

export function LearningContentTable({
  frames,
  isLoading = false,
  onEdit,
  onOpenAnalysis,
  onDelete,
}: LearningContentTableProps) {
  const [previewing, setPreviewing] = useState<LearningContentFrame | null>(null)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [fileNameDrafts, setFileNameDrafts] = useState<Record<string, string>>({})

  // The name it was given, or when it was saved: the field starts as a timestamp.
  function getFileNameValue(frame: LearningContentFrame) {
    return fileNameDrafts[frame.id] ?? captureNameOf(frame)
  }

  function handleFileNameChange(frameId: string, value: string) {
    setFileNameDrafts((prev) => ({ ...prev, [frameId]: value }))
  }

  function handleFileNameCommit(frame: LearningContentFrame) {
    const value = fileNameDrafts[frame.id]
    if (value === undefined) return
    // Emptied: the field goes back to the timestamp, rather than a row with no name.
    const emptied = value.trim() === ''
    if (emptied) {
      setFileNameDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== frame.id)))
    }
    if (emptied ? !frame.fileName : value === captureNameOf(frame)) return
    const { id, image, ...rest } = frame
    onEdit(id, { ...rest, fileName: emptied ? '' : value })
  }

  if (isLoading && frames.length === 0) return <LoadingState />

  if (frames.length === 0) {
    return (
      <div className="rounded-2xl border border-gray-100 bg-white p-10 text-center text-sm text-gray-400 shadow-sm">
        該当するデータが見つかりません
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table
          className="w-full table-fixed text-left text-xs"
          style={{
            minWidth: `calc(${NAME_COLUMN} + ${PICTURE_COLUMN} + ${ACTIONS_COLUMN} + ${SNAPSHOT_COLUMNS.length} * ${MIN_COLUMN})`,
          }}
        >
          <colgroup>
            <col style={{ width: NAME_COLUMN }} />
            <col style={{ width: PICTURE_COLUMN }} />
            {SNAPSHOT_COLUMNS.map((column) => (
              <col key={column.label} />
            ))}
            <col style={{ width: ACTIONS_COLUMN }} />
          </colgroup>
          <thead>
            <tr className="divide-x divide-gray-200 bg-gray-50 align-middle font-medium text-gray-500">
              <th className="px-3 py-4">ファイル名</th>
              <th className="px-3 py-4">画像</th>
              {SNAPSHOT_COLUMNS.map((column) => (
                <th key={column.label} className="break-words px-1 py-4 text-center">
                  {column.label}
                </th>
              ))}
              <th className="px-3 py-4" />
            </tr>
          </thead>
          <tbody>
            {frames.map((frame) => (
              <tr key={frame.id} className="divide-x divide-gray-100 border-t border-gray-100">
                <td className="px-3 py-6">
                  <input
                    type="text"
                    value={getFileNameValue(frame)}
                    onChange={(event) => handleFileNameChange(frame.id, event.target.value)}
                    onBlur={() => handleFileNameCommit(frame)}
                    placeholder="ファイル名"
                    className="w-full rounded border border-transparent bg-transparent px-1.5 py-1 text-xs text-gray-900 outline-none hover:border-gray-200 focus:border-indigo-400 focus:bg-white"
                  />
                </td>
                <td className="px-3 py-6">
                  <FrameImage
                    frameId={frame.id}
                    image={frame.image}
                    alt="学習内容"
                    className="h-28 w-44 rounded-lg bg-black"
                    imageClassName="h-full w-full object-cover"
                  />
                </td>
                {SNAPSHOT_COLUMNS.map((column) => (
                  <td key={column.label} className="px-1 py-6 text-center text-gray-900">
                    {column.value(frame)}
                  </td>
                ))}
                <td className="px-2 py-6">
                  <div className="flex items-center justify-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPreviewing(frame)}
                      className="rounded p-1 text-amber-500 transition hover:bg-amber-50"
                      title="表示"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAnalysis(frame)}
                      className="rounded p-1 text-gray-500 transition hover:bg-gray-100"
                      title="編集"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteId(frame.id)}
                      className="rounded p-1 text-red-500 transition hover:bg-red-50"
                      title="削除"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <AnimatePresence>
        {previewing && (
          <LearningContentPreviewModal frame={previewing} onClose={() => setPreviewing(null)} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pendingDeleteId && (
          <ConfirmDialog
            message="本当に削除しますか？"
            onCancel={() => setPendingDeleteId(null)}
            onConfirm={() => {
              onDelete(pendingDeleteId)
              setPendingDeleteId(null)
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
