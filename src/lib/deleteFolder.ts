import { Query, type Models } from 'appwrite'

import { appwriteConfig } from '@/services/appwrite/config'
import { databaseService } from '@/services/appwrite/database'
import { storageService } from '@/services/appwrite/storage'
import type { LearningContentFrame } from '@/types/learningContentFrame'

import { loadWithoutPictures } from './frameImages'

type FrameRow = Models.Row & Omit<LearningContentFrame, 'id'>

const FRAMES = 'learning_content_frames'

/**
 * Deletes a folder with everything that belongs to it: its 3D model file and every
 * capture saved in it (each holds a large picture, so they must not be left behind with
 * nothing pointing to them).
 *
 * The folder itself goes first, and if that fails the error is thrown and nothing else is
 * touched. After that the model and the captures are removed one by one on a best-effort
 * basis: one that cannot be removed is logged and does not stop the rest, because the
 * folder is already gone from the list.
 */
export async function deleteFolder(record: { id: string; modelFileId?: string }): Promise<void> {
  await databaseService.remove('data_records', record.id)

  if (record.modelFileId) {
    await storageService.remove(appwriteConfig.bucketId, record.modelFileId).catch(console.error)
  }

  try {
    const { rows } = await loadWithoutPictures((columns) =>
      databaseService.listAll<FrameRow>(FRAMES, [Query.equal('dataRecordId', record.id), ...columns]),
    )
    for (const { $id } of rows) {
      await databaseService.remove(FRAMES, $id).catch(console.error)
    }
  } catch (error) {
    console.error(error)
  }
}
