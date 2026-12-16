import { motion } from 'motion/react'

import { useHighlightOnChange } from '@/hooks/useHighlightOnChange'
import { useLanguage } from '@/hooks/useLanguage'
import { ENGLISH_CARD_EXTRA_PX } from '@/lib/ffrLabelPosition'
import { EASE_OUT, SPRING } from '@/lib/motion'

interface FfrResultOverlayProps {
  originX: number
  originY: number
  labelX: number
  labelY: number
  stenosisRate: number
  ffrValue: number
  // The small card, for cramped views: 狭窄率 and FFR on two lines, no bar.
  compact?: boolean
}

const TICKS = ['1.0', '0.5', '0.0']
// The scale's bar. The card is this plus its padding tall (see FULL_CARD in ffrLabelPosition.ts).
const BAR_HEIGHT = 100
const ELBOW_LENGTH_PERCENT = 4

// The result is revealed in a short sequence: the leader line draws out from
// the lesion, the result card appears, and the pointer settles on the value.
// The value itself is written in full from the start; only its pointer moves.
const DRAW = { duration: 0.22, ease: EASE_OUT }
const CARD_DELAY = 0.3

export function FfrResultOverlay({
  originX,
  originY,
  labelX,
  labelY,
  stenosisRate,
  ffrValue,
  compact = false,
}: FfrResultOverlayProps) {
  const pointerTop = (1 - ffrValue) * 100
  const extra = useLanguage().language === 'en' ? ENGLISH_CARD_EXTRA_PX : 0
  // The small card's dot: the bar's colour at the value (emerald at 1.0, amber
  // at 0.5, red at 0.0, mixed as the gradient is).
  const dotColor =
    ffrValue >= 0.5
      ? `color-mix(in oklab, var(--color-amber-400), var(--color-emerald-500) ${(ffrValue - 0.5) * 200}%)`
      : `color-mix(in oklab, var(--color-red-500), var(--color-amber-400) ${ffrValue * 200}%)`
  // Both glow when they change (an edited lesion field, a new blood pressure).
  const stenosisRef = useHighlightOnChange<HTMLSpanElement>(String(stenosisRate))
  const ffrRef = useHighlightOnChange<HTMLSpanElement>(ffrValue.toFixed(2))
  // The FFR is what the user is looking for, so its value is the biggest thing on the card (Aki
  // 12/15, 12/16): large and bold, with a small "FFR" above it (beside it on the small card).
  const ffrRow = (stacked: boolean) => (
    <span
      ref={ffrRef}
      className={`flex whitespace-nowrap rounded font-bold text-gray-900 ${
        stacked ? 'flex-col items-start gap-0.5' : 'items-baseline gap-1'
      }`}
    >
      <span className="text-xs font-semibold leading-none text-gray-500">FFR </span>
      <span className={stacked ? 'text-4xl leading-none' : 'text-2xl leading-none'}>{ffrValue.toFixed(2)}</span>
    </span>
  )
  const stenosisRow = (
    <span
      ref={stenosisRef}
      className="flex items-center gap-1.5 whitespace-nowrap rounded text-xs font-medium text-gray-800"
    >
      <span className="h-2 w-2 rotate-45 bg-blue-500" />
      狭窄率 {stenosisRate}%
    </span>
  )
  const elbowDirection = labelX >= originX ? 1 : -1
  // Never past the lesion, or a card close beside it gets a zigzag line.
  const elbowX =
    labelX - elbowDirection * Math.min(ELBOW_LENGTH_PERCENT, Math.abs(labelX - originX))

  return (
    <div className="pointer-events-none absolute inset-0">
      <svg className="absolute inset-0 h-full w-full overflow-visible">
        <motion.line
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={DRAW}
          x1={`${originX}%`}
          y1={`${originY}%`}
          x2={`${elbowX}%`}
          y2={`${labelY}%`}
          stroke="#cbd5e1"
          strokeWidth={1}
        />
        <motion.line
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ ...DRAW, delay: DRAW.duration }}
          x1={`${elbowX}%`}
          y1={`${labelY}%`}
          x2={`${labelX}%`}
          y2={`${labelY}%`}
          stroke="#cbd5e1"
          strokeWidth={1}
        />
      </svg>

      {/* 狭窄率 is in the card, hung below the end of the leader line, so it never
          lands on the diameter labels of the scissors' lines above. The card
          hangs away from the lesion: right of that end, or left of it. */}
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ ...SPRING, delay: CARD_DELAY }}
        style={{
          left: `${labelX}%`,
          top: `${labelY}%`,
          width: (compact ? 124 : 164) + extra,
          transformOrigin: elbowDirection > 0 ? 'top left' : 'top right',
          // The outline takes the colour of the value (green, amber, red), so the card stands out.
          boxShadow: `0 0 0 2px ${dotColor}, 0 4px 6px -1px rgb(0 0 0 / 0.12)`,
        }}
        className={`absolute flex rounded-xl bg-white p-2.5 ${compact ? 'flex-col gap-1.5' : 'gap-2.5'} ${
          elbowDirection > 0 ? '' : '-translate-x-full'
        }`}
      >
        {compact ? (
          <>
            {stenosisRow}
            {ffrRow(false)}
          </>
        ) : (
          <>
            {/* The scale: 1.0, 0.5, 0.0, the colour bar and the pointer, all inside the card. */}
            <div style={{ height: BAR_HEIGHT }} className="flex shrink-0 gap-1">
              <div className="relative w-5 text-[0.6875rem] leading-none text-slate-500">
                {TICKS.map((tick, index) => (
                  <span
                    key={tick}
                    className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
                    style={{ top: `${(index / (TICKS.length - 1)) * 100}%` }}
                  >
                    {tick}
                  </span>
                ))}
              </div>

              <div className="w-2.5 shrink-0 rounded-full bg-gradient-to-b from-emerald-500 via-amber-400 to-red-500" />

              <div className="relative w-2">
                {/* Starts at the top of the bar (1.0) and settles on the value. */}
                <motion.div
                  initial={{ y: (-pointerTop / 100) * BAR_HEIGHT }}
                  animate={{ y: 0 }}
                  transition={{ ...SPRING, bounce: 0.2, delay: CARD_DELAY + 0.1 }}
                  className="absolute left-0 -translate-y-1/2"
                  style={{ top: `${pointerTop}%` }}
                >
                  <span className="block h-0 w-0 border-y-4 border-r-[7px] border-y-transparent border-r-gray-800" />
                </motion.div>
              </div>
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
              {stenosisRow}
              {ffrRow(true)}
            </div>
          </>
        )}
      </motion.div>
    </div>
  )
}
