import React from "react"
import { cn } from "@/lib/utils"

/**
 * 纯毛玻璃表面（Frosted Glass）
 * - 仅使用 CSS backdrop-filter: blur + saturate + brightness，无 SVG 位移滤镜，零条纹 / 零接缝
 * - 模糊、底色深浅、亮度、饱和度均读取宣传页根容器上的 CSS 变量，由管理后台「宣传页面 → 毛玻璃效果」实时调节
 *   --yb-glass-blur / --yb-glass-tint / --yb-glass-brightness / --yb-glass-saturate
 */
interface LiquidGlassSurfaceProps {
  children: React.ReactNode
  className?: string
  variant?: "light" | "dark"
  as?: "div" | "header" | "button"
  onClick?: React.MouseEventHandler<HTMLElement>
  type?: "button" | "submit" | "reset"
  title?: string
  // Legacy props kept for API compatibility (ignored by pure frosted glass)
  radius?: number
  bezelWidth?: number
  refractionScale?: number
  blur?: number
  aberration?: number
  interactive?: boolean
}

export const LiquidGlassSurface: React.FC<LiquidGlassSurfaceProps> = ({
  children,
  className,
  variant = "light",
  as = "div",
  onClick,
  type,
  title,
}) => {
  const Tag = as as React.ElementType
  return (
    <Tag
      onClick={onClick}
      type={as === "button" ? type ?? "button" : undefined}
      title={title}
      className={cn(
        "relative isolate overflow-hidden",
        variant === "dark" ? "yb-frost-dark" : "yb-frost-light",
        className
      )}
    >
      <div className="relative z-10 w-full h-full">{children}</div>
    </Tag>
  )
}

export default LiquidGlassSurface
