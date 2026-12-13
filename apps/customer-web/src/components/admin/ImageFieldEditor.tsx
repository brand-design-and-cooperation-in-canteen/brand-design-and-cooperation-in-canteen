import { useRef, useState } from "react"
import { Image as ImageIcon, Trash2, Upload } from "lucide-react"
import { compressImageToDataUrl } from "@/context/CmsContext"

interface PresetOption {
  label: string
  url: string
}

interface ImageFieldEditorProps {
  label: string
  value: string
  onChange: (nextUrl: string) => void
  presets?: readonly PresetOption[]
  maxDimension?: number
  hint?: string
}

export function ImageFieldEditor({
  label,
  value,
  onChange,
  presets,
  maxDimension = 640,
  hint,
}: ImageFieldEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const dataUrl = await compressImageToDataUrl(file, maxDimension, 0.82)
      onChange(dataUrl)
    } catch (err) {
      setError(err instanceof Error ? err.message : "图片处理失败")
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-serif font-bold text-[#4C3F31]">{label}</label>
        {hint && <span className="text-[10px] text-[#8E8173]">{hint}</span>}
      </div>

      <div className="flex items-start gap-3 p-2.5 rounded-t-[6px] rounded-b-none bg-[#F7F3EB] border border-[#E5DCCB]">
        {/* Preview Thumbnail */}
        <div className="w-20 h-20 rounded-t-[5px] rounded-b-none shrink-0 bg-[#EFE8D8] border border-[#DFD3BD] overflow-hidden flex items-center justify-center relative">
          {value ? (
            <img src={value} alt={label} className="w-full h-full object-cover"  decoding="async"  loading="lazy" />
          ) : (
            <div className="flex flex-col items-center gap-1 text-[#9A8E80]">
              <ImageIcon className="w-5 h-5 opacity-50" />
              <span className="text-[9px]">无图片</span>
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1A1715] text-[#E2C285] text-[11px] font-serif font-bold hover:opacity-90 transition disabled:opacity-50"
            >
              <Upload className="w-3 h-3" />
              <span>{uploading ? "处理中..." : "上传本地图片"}</span>
            </button>
            {value && (
              <button
                type="button"
                onClick={() => onChange("")}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FAF6EE] border border-[#E2D6C1] text-[#B53226] hover:bg-[#FEE2E2]/70 text-[11px] font-serif transition"
              >
                <Trash2 className="w-3 h-3" />
                <span>删除图片</span>
              </button>
            )}
          </div>

          <input
            type="text"
            value={value.startsWith("data:") ? "[已上传本地压缩图片]" : value}
            onChange={(e) => {
              const v = e.target.value
              if (v !== "[已上传本地压缩图片]") onChange(v)
            }}
            placeholder="或粘贴图片 URL（如 /assets/dishes/hsl-01.jpg）"
            className="w-full h-8 px-2.5 rounded-t-[4px] bg-[#FCFBF8] border border-[#DFD3BD] text-[11px] text-[#1A1715] placeholder:text-[#9A8E80] focus:outline-none focus:border-[#B68B4C]"
          />

          {error && <div className="text-[10px] text-[#B53226]">{error}</div>}
        </div>
      </div>

      {/* Optional Built-in Presets */}
      {presets && presets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[10px] text-[#8E8173]">快选素材：</span>
          {presets.map((p) => {
            const active = value === p.url
            return (
              <button
                key={p.url}
                type="button"
                onClick={() => onChange(p.url)}
                className={`px-2 py-0.5 rounded-full text-[10px] font-serif border transition ${
                  active
                    ? "bg-[#1A1715] text-[#E2C285] border-[#1A1715]"
                    : "bg-[#FCFBF8] text-[#5C5145] border-[#E2D6C1] hover:border-[#B68B4C]"
                }`}
              >
                {p.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
