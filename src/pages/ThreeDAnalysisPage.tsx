import type { Models } from 'appwrite'
import { AnimatePresence } from 'motion/react'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { LoadingOverlay } from '@/components/common/LoadingOverlay'
import { Toast } from '@/components/common/Toast'
import { useAuth } from '@/hooks/useAuth'
import { useModel3D } from '@/hooks/useModel3D'
import { useToast } from '@/hooks/useToast'
import { LOAD_FAILED, LOADING_MODEL } from '@/lib/messages'
import { appwriteConfig } from '@/services/appwrite/config'
import { databaseService } from '@/services/appwrite/database'
import { storageService } from '@/services/appwrite/storage'
import type { DataRecord } from '@/types/dataRecord'
import { createModel3DFile } from '@/types/model'

type DataRecordRow = Models.Row & Omit<DataRecord, 'id'>

const DEFAULT_FOLDER = '２D心弁解析'
const STUDY_NAME_REQUIRED = '学習名を入力してください'

function todayDisplayDate(): string {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}/${month}/${day}`
}

interface ThreeDAnalysisPageProps {
  viewerPath?: string
}

export function ThreeDAnalysisPage({
  viewerPath = '/3d-analysis/viewer',
}: ThreeDAnalysisPageProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const dataRecordId = (location.state as { dataRecordId?: string } | null)?.dataRecordId
  const inputRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const { model, setModel } = useModel3D()
  const [studyName, setStudyName] = useState('')
  // Set once a file was asked for without a name; the message shows while it is still empty.
  const [askedWithoutName, setAskedWithoutName] = useState(false)
  const nameMissing = askedWithoutName && !studyName.trim()

  // A file is being stored: the viewer opens only when that is done (see loadFile).
  const uploadingRef = useRef(false)
  const [isUploading, setIsUploading] = useState(false)
  const { toast, showToast } = useToast()

  useEffect(() => {
    if (model && !uploadingRef.current) navigate(viewerPath, { replace: true, state: { dataRecordId } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, navigate, viewerPath])

  // 学習名 is required: without it, say so instead of taking a file.
  function hasStudyName() {
    if (studyName.trim()) return true
    setAskedWithoutName(true)
    nameRef.current?.focus()
    return false
  }

  // The viewer opens once, after the file is stored and its folder row exists. It used to
  // open at once and then again when the upload was done; the second opening starts the
  // analysis screen afresh, so ① and ② chosen in between (an upload takes seconds on a slow
  // connection) were cleared on their own (Aki 12/07).
  async function loadFile(file: File) {
    if (uploadingRef.current) return
    const resolvedStudyName = studyName.trim()

    let resolvedDataRecordId = dataRecordId
    if (!resolvedDataRecordId) {
      uploadingRef.current = true
      setIsUploading(true)
      try {
        const uploadedFile = await storageService.upload(appwriteConfig.bucketId, file)
        const row = await databaseService.create<DataRecordRow>('data_records', {
          date: todayDisplayDate(),
          category: resolvedStudyName,
          file: file.name,
          owner: user?.name || user?.email || '',
          modelFileId: uploadedFile.$id,
        })
        resolvedDataRecordId = row.$id
      } catch (error) {
        console.error(error)
        uploadingRef.current = false
        setIsUploading(false)
        showToast(LOAD_FAILED, 'error')
        return
      }
    }

    uploadingRef.current = true
    setModel(createModel3DFile(file, { folder: DEFAULT_FOLDER, studyName: resolvedStudyName }))
    navigate(viewerPath, { state: { dataRecordId: resolvedDataRecordId } })
  }

  function handleFileSelected(files: FileList | null) {
    if (!files?.length) return
    void loadFile(files[0])
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    if (hasStudyName()) handleFileSelected(event.dataTransfer.files)
  }

  return (
    <div className="px-4 py-6 sm:px-8 lg:px-14 lg:py-8">
      <h1 className="text-2xl font-bold text-gray-900">3D解析</h1>
      <div className="mt-4 border-b border-gray-200" />

      <div className="mt-6 flex max-w-md flex-col gap-3">
        <label className="flex items-center gap-4 text-sm text-gray-700">
          <span className="w-16 shrink-0 font-medium">学習名</span>
          <input
            ref={nameRef}
            type="text"
            required
            value={studyName}
            onChange={(event) => setStudyName(event.target.value)}
            aria-invalid={nameMissing}
            aria-describedby={nameMissing ? 'study-name-error' : undefined}
            className={`w-full rounded-lg border px-3 py-2 text-sm text-gray-900 outline-none focus:border-indigo-400 ${
              nameMissing ? 'border-red-400' : 'border-gray-200'
            }`}
          />
        </label>
        {nameMissing && (
          <p id="study-name-error" className="pl-20 text-sm text-red-600">
            {STUDY_NAME_REQUIRED}
          </p>
        )}
      </div>

      <div
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        className="mt-6 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-blue-200 bg-blue-50/40 p-6 py-14 shadow-sm"
      >
        <button
          type="button"
          onClick={() => hasStudyName() && inputRef.current?.click()}
          className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:from-blue-700 hover:to-indigo-700"
        >
          フォルダを開く
        </button>
        <p className="text-sm text-gray-600">ファイルをアップロード</p>
        <p className="text-xs text-gray-400">.fbx, .stl, .obj</p>
        <input
          ref={inputRef}
          type="file"
          accept=".fbx,.stl,.obj"
          className="hidden"
          onChange={(event) => {
            handleFileSelected(event.target.files)
            // Without this, picking the same file again fires no change event.
            event.target.value = ''
          }}
        />
      </div>

      <AnimatePresence>{isUploading && <LoadingOverlay message={LOADING_MODEL} />}</AnimatePresence>
      {toast && <Toast message={toast.message} variant={toast.variant} />}
    </div>
  )
}
