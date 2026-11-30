import { FrameImage } from '@/components/common/FrameImage'
import { Modal } from '@/components/common/Modal'
import { snapshotRows } from '@/lib/snapshotColumns'
import type { LearningContentFrame } from '@/types/learningContentFrame'

const IMAGE_BACKGROUND =
  'radial-gradient(52.31% 138.94% at 50% 50%, #F3F4F6 28.37%, #E5E7EB 50%, #D1D5DC 100%)'

// The values are the ones of the 解析結果一覧 on the analysis screen and of the capture list, in the
// same order and under the same names (Aki 11/30).
export function LearningContentPreviewModal({
  frame,
  onClose,
}: {
  frame: LearningContentFrame
  onClose: () => void
}) {
  return (
    <Modal title="データ" onClose={onClose} panelStyle={{ maxWidth: 420 }}>
      <div className="mt-2 flex flex-col gap-4">
        <FrameImage
          frameId={frame.id}
          image={frame.image}
          alt="学習内容"
          eager
          style={{ background: IMAGE_BACKGROUND }}
          className="h-44 w-full rounded-lg"
          imageClassName="h-full w-full object-cover"
        />

        <dl className="flex flex-col">
          {snapshotRows(frame).map(([label, value]) => (
            <div key={label} className="flex items-center justify-between py-1.5">
              <dt className="text-sm text-gray-500">{label}</dt>
              <dd className="text-sm font-medium text-gray-900">{value || '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Modal>
  )
}
