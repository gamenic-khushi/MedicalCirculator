import { Maximize2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import arteryImage from '@/assets/image/artery.png'

// `raised`: the box sits one row higher, above the blood flow switch (Aki 12/16).
export function AnatomyGuideThumbnail({ raised = false }: { raised?: boolean }) {
  const [isExpanded, setIsExpanded] = useState(false)

  useEffect(() => {
    if (!isExpanded) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsExpanded(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isExpanded])

  return (
    <div
      data-ffr-keep-clear
      className={`absolute left-4 w-28 rounded-lg border border-gray-100 bg-white p-2 shadow-sm transition-[bottom] duration-200 ${
        raised ? 'bottom-[3.25rem]' : 'bottom-4'
      }`}
    >
      <div className="flex items-center justify-between text-[0.6875rem] font-medium text-gray-600">
        解剖学ガイド
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          className="text-gray-400 transition hover:text-gray-600"
          title="拡大表示"
        >
          <Maximize2 className="h-3 w-3" />
        </button>
      </div>
      <div className="mt-1 h-14 w-full overflow-hidden rounded bg-gray-50">
        <img src={arteryImage} alt="解剖学ガイド" className="h-full w-full object-cover" />
      </div>

      {/* Into <body>, outside the page, like the app's other dialogs. */}
      {isExpanded &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
            onClick={() => setIsExpanded(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(event) => event.stopPropagation()}
              className="relative w-full max-w-md"
            >
              <h2 className="mb-3 text-sm font-semibold text-white">解剖学ガイド</h2>

              <div className="relative rounded-2xl bg-white p-4 shadow-xl">
                <button
                  type="button"
                  onClick={() => setIsExpanded(false)}
                  className="absolute -right-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 shadow-md transition hover:text-gray-900"
                >
                  <X className="h-4 w-4" />
                </button>

                <div className="overflow-hidden rounded-lg">
                  <img
                    src={arteryImage}
                    alt="解剖学ガイド"
                    className="w-full scale-105 object-contain"
                  />
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
