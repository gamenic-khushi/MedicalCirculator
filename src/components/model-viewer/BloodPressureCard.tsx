import { Activity } from 'lucide-react'

interface BloodPressureCardProps {
  value: string
  onChange: (value: string) => void
  onUpdate?: () => void
  // Without its own padding, and with a box that never gets narrower than a few digits: for a
  // row that holds the button next to it and wraps it under it when there is no room (Aki 11/27).
  compact?: boolean
}

export function BloodPressureCard({ value, onChange, onUpdate, compact = false }: BloodPressureCardProps) {
  return (
    <div className={compact ? '' : 'p-4'}>
      {/* The name and the value share one line (they used to be stacked on two). */}
      <div className="flex items-center gap-3">
        <div className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-gray-900">
          <Activity className="h-4 w-4 text-blue-500" />
          血圧
        </div>

        <div
          className={`flex flex-1 items-center gap-2 rounded-lg border border-amber-100 bg-amber-50/60 px-3 py-2 ${
            compact ? 'min-w-[6.5rem]' : 'min-w-0'
          }`}
        >
          <input
            type="number"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className="bp-spinner-input w-full min-w-0 bg-transparent text-sm text-gray-900 outline-none"
          />
          <span className="text-xs text-gray-400">mmHg</span>
        </div>
      </div>

      {onUpdate && (
        <button
          type="button"
          onClick={onUpdate}
          className="mt-3 w-full rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 py-2 text-sm font-medium text-white transition hover:from-blue-700 hover:to-indigo-700"
        >
          更新
        </button>
      )}
    </div>
  )
}
