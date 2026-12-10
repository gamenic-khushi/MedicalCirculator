import { Query, type Models } from 'appwrite'

import { appwriteConfig } from '@/services/appwrite/config'
import { databaseService } from '@/services/appwrite/database'
import { storageService } from '@/services/appwrite/storage'
import type { DataRecord } from '@/types/dataRecord'
import type { LearningContentFrame } from '@/types/learningContentFrame'

import { fetchFolderModelFile } from './fetchFolderModel'
import { loadWithoutPictures } from './frameImages'

type DataRecordRow = Models.Row & Omit<DataRecord, 'id'>
type FrameRow = Models.Row & Omit<LearningContentFrame, 'id'>

const FRAMES = 'learning_content_frames'

// A row as it can be created again: Appwrite's own columns ($id, $createdAt, ...) are
// the database's to set.
function withoutSystemColumns(row: FrameRow): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('$')))
}

/**
 * 複製: a new folder that is a whole copy of the folder, not only its name. It has its
 * own copy of the 3D model (the model file is removed with its folder, so the two must
 * not share one) and its own copy of every saved capture, in the same order.
 *
 * If any step fails, what was already made is removed again and the error is thrown, so
 * a failed copy leaves no half-empty folder behind.
 */
export async function duplicateFolder(record: DataRecord, date: string): Promise<DataRecord> {
  let modelFileId: string | undefined
  let newRecordId: string | undefined
  const newFrameIds: string[] = []

  try {
    // The captures to copy, oldest first (listed without their pictures: each is read in
    // full, one at a time, below).
    const { rows: frames } = await loadWithoutPictures((columns) =>
      databaseService.listAll<FrameRow>(FRAMES, [Query.equal('dataRecordId', record.id), ...columns]),
    )

    if (record.modelFileId) {
      const model = await fetchFolderModelFile({ file: record.file, modelFileId: record.modelFileId })
      modelFileId = (await storageService.upload(appwriteConfig.bucketId, model)).$id
    }

    const row = await databaseService.create<DataRecordRow>('data_records', {
      date,
      category: record.category,
      file: record.file,
      owner: record.owner,
      ...(modelFileId ? { modelFileId } : {}),
    })
    newRecordId = row.$id

    for (const { $id } of frames) {
      const full = await databaseService.get<FrameRow>(FRAMES, $id)
      const copy = await databaseService.create<FrameRow>(FRAMES, {
        ...withoutSystemColumns(full),
        dataRecordId: newRecordId,
      } as Omit<FrameRow, keyof Models.Row>)
      newFrameIds.push(copy.$id)
    }

    const { $id, ...rest } = row
    return { id: $id, ...rest }
  } catch (error) {
    // Best effort: each removal on its own, so one that fails does not stop the others.
    for (const id of newFrameIds) await databaseService.remove(FRAMES, id).catch(console.error)
    if (newRecordId) await databaseService.remove('data_records', newRecordId).catch(console.error)
    if (modelFileId) await storageService.remove(appwriteConfig.bucketId, modelFileId).catch(console.error)
    throw error
  }
}
