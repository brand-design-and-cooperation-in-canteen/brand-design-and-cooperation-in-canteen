import { useId } from "react"

export type SpiceSelection = "清鲜微辛" | "盐商鲜麻" | "盐工爆辣"

interface SmoothSpiceSwitcherProps {
  value: SpiceSelection
  onChange: (val: SpiceSelection) => void
}

/**
 * Adapted from smooth-option-switcher (zhoulinhua0-star/smooth-option-switcher):
 * Native radio states + persistent primary & nested secondary sliding indicators
 * using the canonical cubic-bezier(0.34, 0.96, 0.6, 0.99) easing curve.
 */
export function SmoothSpiceSwitcher({ value, onChange }: SmoothSpiceSwitcherProps) {
  const uid = useId().replace(/:/g, "")
  const primaryName = `spice-mode-${uid}`
  const subName = `spice-level-${uid}`

  const isSpicy = value !== "清鲜微辛"
  const subLevel: "盐商鲜麻" | "盐工爆辣" = value === "盐工爆辣" ? "盐工爆辣" : "盐商鲜麻"

  const mildId = `mild-${uid}`
  const spicyId = `spicy-${uid}`
  const xianmaId = `xianma-${uid}`
  const baolaId = `baola-${uid}`

  return (
    <fieldset className="sos-fieldset">
      <legend className="sr-only">辣度雅调</legend>

      {/* Primary mode radios */}
      <input
        id={mildId}
        name={primaryName}
        type="radio"
        className="sos-radio sos-mild"
        checked={!isSpicy}
        onChange={() => onChange("清鲜微辛")}
      />
      <input
        id={spicyId}
        name={primaryName}
        type="radio"
        className="sos-radio sos-spicy"
        checked={isSpicy}
        onChange={() => onChange(subLevel)}
      />

      {/* Secondary spicy level radios (removed from tab order when mild is active) */}
      <input
        id={xianmaId}
        name={subName}
        type="radio"
        className="sos-radio sos-sub-a"
        checked={subLevel === "盐商鲜麻"}
        disabled={!isSpicy}
        onChange={() => onChange("盐商鲜麻")}
      />
      <input
        id={baolaId}
        name={subName}
        type="radio"
        className="sos-radio sos-sub-b"
        checked={subLevel === "盐工爆辣"}
        disabled={!isSpicy}
        onChange={() => onChange("盐工爆辣")}
      />

      <div className="sos-track">
        {/* Normal-flow primary traveling indicator */}
        <div className="sos-slider" aria-hidden="true" />

        <div className="sos-content">
          <label htmlFor={mildId} className="sos-mild-label font-serif">
            清鲜微辛
          </label>

          <div className="sos-spicy-wrap">
            <label htmlFor={spicyId} className="sos-spicy-label font-serif">
              盐帮鲜辣
            </label>

            <div className="sos-submenu">
              <div className="sos-sub-slider" aria-hidden="true" />
              <label htmlFor={xianmaId} className="sos-sub-opt sos-opt-a font-serif">
                鲜麻
              </label>
              <span className="sos-dot" aria-hidden="true">·</span>
              <label htmlFor={baolaId} className="sos-sub-opt sos-opt-b font-serif">
                爆辣
              </label>
            </div>
          </div>
        </div>
      </div>
    </fieldset>
  )
}
