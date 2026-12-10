import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listAll: vi.fn(),
  remove: vi.fn(),
  removeFile: vi.fn(),
}))

vi.mock('@/services/appwrite/database', () => ({
  databaseService: { listAll: mocks.listAll, remove: mocks.remove },
}))
vi.mock('@/services/appwrite/storage', () => ({ storageService: { remove: mocks.removeFile } }))
vi.mock('@/services/appwrite/config', () => ({ appwriteConfig: { bucketId: 'bucket' } }))

import { deleteFolder } from './deleteFolder'

describe('deleteFolder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.listAll.mockResolvedValue({ rows: [{ $id: 'f1' }, { $id: 'f2' }], total: 2 })
    mocks.remove.mockResolvedValue(undefined)
    mocks.removeFile.mockResolvedValue(undefined)
  })

  it('removes the folder, its model file and every capture saved in it', async () => {
    await deleteFolder({ id: 'rec1', modelFileId: 'file1' })

    expect(mocks.remove).toHaveBeenCalledWith('data_records', 'rec1')
    expect(mocks.removeFile).toHaveBeenCalledWith('bucket', 'file1')
    expect(mocks.remove).toHaveBeenCalledWith('learning_content_frames', 'f1')
    expect(mocks.remove).toHaveBeenCalledWith('learning_content_frames', 'f2')
  })

  it('removes the folder first', async () => {
    await deleteFolder({ id: 'rec1', modelFileId: 'file1' })

    expect(mocks.remove.mock.calls[0]).toEqual(['data_records', 'rec1'])
  })

  it('touches nothing else when the folder itself cannot be removed', async () => {
    mocks.remove.mockRejectedValueOnce(new Error('network'))

    await expect(deleteFolder({ id: 'rec1', modelFileId: 'file1' })).rejects.toThrow('network')

    expect(mocks.removeFile).not.toHaveBeenCalled()
    expect(mocks.listAll).not.toHaveBeenCalled()
  })

  it('goes on removing captures when one cannot be removed', async () => {
    mocks.remove.mockImplementation(async (_table: string, id: string) => {
      if (id === 'f1') throw new Error('gone already')
    })

    await expect(deleteFolder({ id: 'rec1' })).resolves.toBeUndefined()

    expect(mocks.remove).toHaveBeenCalledWith('learning_content_frames', 'f2')
    expect(mocks.removeFile).not.toHaveBeenCalled()
  })

  it('still deletes when the captures cannot be listed', async () => {
    mocks.listAll.mockRejectedValue(new Error('network'))

    await expect(deleteFolder({ id: 'rec1', modelFileId: 'file1' })).resolves.toBeUndefined()
  })
})
