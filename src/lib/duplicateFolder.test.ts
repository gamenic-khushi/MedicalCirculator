import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listAll: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  upload: vi.fn(),
  removeFile: vi.fn(),
  fetchModel: vi.fn(),
}))

vi.mock('@/services/appwrite/database', () => ({
  databaseService: {
    listAll: mocks.listAll,
    get: mocks.get,
    create: mocks.create,
    remove: mocks.remove,
  },
}))
vi.mock('@/services/appwrite/storage', () => ({
  storageService: { upload: mocks.upload, remove: mocks.removeFile },
}))
vi.mock('@/services/appwrite/config', () => ({ appwriteConfig: { bucketId: 'bucket' } }))
vi.mock('./fetchFolderModel', () => ({ fetchFolderModelFile: mocks.fetchModel }))

import { duplicateFolder } from './duplicateFolder'

const record = {
  id: 'rec1',
  date: '2026/12/01',
  category: 'test1209',
  file: 'model.stl',
  owner: 'Hospital admin',
  modelFileId: 'file1',
}

const fullFrame = (id: string) => ({
  $id: id,
  $createdAt: '2026-12-01T00:00:00.000+00:00',
  $updatedAt: '2026-12-01T00:00:00.000+00:00',
  $permissions: [],
  $databaseId: 'db',
  $tableId: 'learning_content_frames',
  dataRecordId: 'rec1',
  image: `picture-${id}`,
  fileName: `name-${id}`,
  viewState: `{"id":"${id}"}`,
})

describe('duplicateFolder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listAll.mockResolvedValue({ rows: [{ $id: 'f1' }, { $id: 'f2' }], total: 2 })
    mocks.get.mockImplementation(async (_table: string, id: string) => fullFrame(id))
    mocks.fetchModel.mockResolvedValue(new File(['x'], 'model.stl'))
    mocks.upload.mockResolvedValue({ $id: 'file2' })
    mocks.remove.mockResolvedValue(undefined)
    mocks.removeFile.mockResolvedValue(undefined)
    let n = 0
    mocks.create.mockImplementation(async (table: string, data: Record<string, unknown>) => ({
      $id: `new-${table}-${++n}`,
      ...data,
    }))
  })

  it('makes a folder with its own copy of the model and of every capture', async () => {
    const copy = await duplicateFolder(record, '2026/12/10')

    expect(copy).toMatchObject({
      date: '2026/12/10',
      category: 'test1209',
      file: 'model.stl',
      owner: 'Hospital admin',
      modelFileId: 'file2',
    })
    expect(copy.id).toBe('new-data_records-1')
    // A new file, not the same one: the model file goes when its folder is deleted.
    expect(mocks.upload).toHaveBeenCalledTimes(1)
    expect(copy.modelFileId).not.toBe(record.modelFileId)

    const frameCalls = mocks.create.mock.calls.filter(([table]) => table === 'learning_content_frames')
    expect(frameCalls).toHaveLength(2)
    // Copied in the same order, with the picture and the saved view, pointing at the new folder.
    expect(frameCalls.map(([, data]) => data.fileName)).toEqual(['name-f1', 'name-f2'])
    for (const [, data] of frameCalls) {
      expect(data.dataRecordId).toBe(copy.id)
      expect(data.image).toMatch(/^picture-/)
      expect(data.viewState).toBeDefined()
      expect(Object.keys(data).some((key) => key.startsWith('$'))).toBe(false)
    }
    expect(mocks.remove).not.toHaveBeenCalled()
  })

  it('copies a folder that has no model file or captures', async () => {
    mocks.listAll.mockResolvedValue({ rows: [], total: 0 })
    const copy = await duplicateFolder({ ...record, modelFileId: undefined }, '2026/12/10')

    expect(copy.modelFileId).toBeUndefined()
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })

  it('removes what it made when a capture cannot be copied', async () => {
    mocks.get.mockImplementation(async (_table: string, id: string) => {
      if (id === 'f2') throw new Error('network')
      return fullFrame(id)
    })

    await expect(duplicateFolder(record, '2026/12/10')).rejects.toThrow('network')

    // The folder, the capture already copied and the model file are all gone again.
    expect(mocks.remove).toHaveBeenCalledWith('learning_content_frames', 'new-learning_content_frames-2')
    expect(mocks.remove).toHaveBeenCalledWith('data_records', 'new-data_records-1')
    expect(mocks.removeFile).toHaveBeenCalledWith('bucket', 'file2')
  })

  it('makes nothing when the model cannot be read', async () => {
    mocks.fetchModel.mockRejectedValue(new Error('missing'))

    await expect(duplicateFolder(record, '2026/12/10')).rejects.toThrow('missing')

    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.upload).not.toHaveBeenCalled()
  })
})
