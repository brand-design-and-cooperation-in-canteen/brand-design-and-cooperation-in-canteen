import { useRef, useState, type ChangeEvent } from "react"
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronRight,
  Coins,
  Download,
  KeyRound,
  LogOut,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { computeTier, maskPhone, useStore } from "@/context/StoreContext"
import { cn } from "@/lib/utils"

export type AccountModalTab = "profile" | "switch" | "security" | "auth"

interface AccountModalProps {
  initialTab?: AccountModalTab
  onClose: () => void
}

export function AccountModal({ initialTab, onClose }: AccountModalProps) {
  const {
    isLoggedIn,
    accounts,
    member,
    memberTier,
    updateMemberProfile,
    loginAccount,
    registerAccount,
    switchAccount,
    logoutAccount,
    changePassword,
    deleteAccount,
    resetMemberDemo,
    showNotice,
  } = useStore()

  const defaultTab: AccountModalTab = !isLoggedIn ? "auth" : initialTab ?? "profile"
  const [tab, setTab] = useState<AccountModalTab>(defaultTab)
  const [authMode, setAuthMode] = useState<"login" | "register">("login")

  // Auth form states
  const [authName, setAuthName] = useState("")
  const [authPhone, setAuthPhone] = useState("")
  const [authPwd, setAuthPwd] = useState("")
  const [authErr, setAuthErr] = useState<string | null>(null)

  // Member Info form states (matches reference 会员信息 layout)
  const [editName, setEditName] = useState(member.name)
  const [editAvatarUrl, setEditAvatarUrl] = useState(member.avatarUrl ?? "")
  const [editPhone, setEditPhone] = useState(member.phone)
  const [editingPhone, setEditingPhone] = useState(false)
  const [editGender, setEditGender] = useState<"男" | "女" | "">(member.gender ?? "")
  const [editBirthday, setEditBirthday] = useState(member.birthday)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Security form states
  const [oldPwd, setOldPwd] = useState("")
  const [newPwd, setNewPwd] = useState("")
  const [secErr, setSecErr] = useState<string | null>(null)

  const handleAvatarFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const size = 160
        const canvas = document.createElement("canvas")
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext("2d")
        if (!ctx) return
        const minSide = Math.min(img.width, img.height)
        const sx = (img.width - minSide) / 2
        const sy = (img.height - minSide) / 2
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size)
        setEditAvatarUrl(canvas.toDataURL("image/jpeg", 0.82))
      }
      if (typeof reader.result === "string") {
        img.src = reader.result
      }
    }
    reader.readAsDataURL(file)
    e.target.value = ""
  }

  const handleDownloadMemberInfo = () => {
    const exportData = {
      brand: "何世榴 · 自贡宴 / 拾六井",
      exportedAt: new Date().toLocaleString("zh-CN"),
      member: {
        name: editName || member.name,
        gender: editGender || "未填写",
        phone: maskPhone(editPhone || member.phone),
        birthday: editBirthday || "未填写",
        cardNo: member.cardNo,
        tier: `${memberTier.name} ${memberTier.code}`,
        balance: member.balance,
        points: member.points,
        growth: member.growth,
        activePlan: member.activePlan?.name ?? "未开通",
        availableCoupons: member.coupons.filter((c) => !c.used).map((c) => ({
          title: c.title,
          amount: c.amountLabel,
          expire: c.expire,
        })),
      },
    }
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `何世榴会员信息-${editName || member.name}.json`
    a.click()
    URL.revokeObjectURL(url)
    showNotice("已导出并下载您的会员信息档案")
  }

  const handleAuthSubmit = () => {
    setAuthErr(null)
    if (authMode === "login") {
      const res = loginAccount(authPhone, authPwd)
      if (!res.ok) {
        setAuthErr(res.error ?? "登录失败")
        return
      }
      onClose()
    } else {
      const res = registerAccount(authName, authPhone, authPwd)
      if (!res.ok) {
        setAuthErr(res.error ?? "注册失败")
        return
      }
      onClose()
    }
  }

  const handlePasswordSubmit = () => {
    setSecErr(null)
    const res = changePassword(oldPwd, newPwd)
    if (!res.ok) {
      setSecErr(res.error ?? "修改失败")
      return
    }
    setOldPwd("")
    setNewPwd("")
  }

  const headerTitle =
    tab === "profile"
      ? "会员信息"
      : tab === "security"
        ? "账户与安全"
        : tab === "switch"
          ? "切换账号"
          : authMode === "login"
            ? "盐引食客登录"
            : "注册新账号"

  return (
    <div
      className="yb-backdrop-enter absolute inset-0 z-40 flex items-end md:items-center md:justify-center md:p-6 bg-[#1A1715]/40 backdrop-blur-md"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="yb-sheet-enter w-full md:max-w-md max-h-[88vh] rounded-t-[13px] md:rounded-t-[10px] md:rounded-b-[6px] bg-[#F7F3EB] text-[#1A1715] border-t md:border border-[#DFD3BD] shadow-2xl flex flex-col relative overflow-hidden">
        {/* Clean Centered Header (Matches Ref Screenshot) */}
        <div className="shrink-0 px-4 pt-3.5 pb-3 bg-[#FAF6EE] border-b border-[#E5DCCB] flex items-center justify-between relative z-10">
          <button
            type="button"
            onClick={() => {
              if (isLoggedIn && tab !== "profile") {
                setTab("profile")
              } else {
                onClose()
              }
            }}
            aria-label="返回"
            className="w-8 h-8 rounded-full hover:bg-[#EFE8D8] flex items-center justify-center text-[#1A1715] transition"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <h3 className="font-serif text-base font-bold tracking-[0.15em] text-[#1A1715]">{headerTitle}</h3>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="w-8 h-8 rounded-full hover:bg-[#EFE8D8] flex items-center justify-center text-[#6E6050] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-2.5 relative z-10 text-xs">
          {/* ==================== VIEW 1: 会员信息 (Matches Reference Screenshot) ==================== */}
          {tab === "profile" && isLoggedIn && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleAvatarFile}
                className="hidden"
              />

              {/* Row 1: 头像 (Right circular avatar with bottom 「更换」 overlay) */}
              <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] px-4 py-3 flex items-center justify-between">
                <span className="font-serif text-sm text-[#4C3F31]">头像</span>
                <div className="flex items-center gap-2.5">
                  {editAvatarUrl && (
                    <button
                      type="button"
                      onClick={() => setEditAvatarUrl("")}
                      className="text-[10px] text-[#8E8173] hover:text-[#B53226] transition"
                    >
                      恢复印章
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="relative w-12 h-12 rounded-full bg-[#1A1715] text-[#E2C285] border border-[#B68B4C]/60 flex items-center justify-center font-serif text-lg font-bold overflow-hidden shadow-xs"
                  >
                    {editAvatarUrl ? (
                      <img src={editAvatarUrl} alt="头像" className="w-full h-full object-cover"  decoding="async"  loading="lazy" />
                    ) : (
                      <span>{member.avatarChar}</span>
                    )}
                    <span className="absolute inset-x-0 bottom-0 py-0.5 bg-black/55 text-[9px] text-white text-center leading-tight">
                      更换
                    </span>
                  </button>
                </div>
              </div>

              {/* Row 2: 姓名 */}
              <label className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] px-4 py-3.5 flex items-center justify-between gap-3 cursor-text">
                <span className="font-serif text-sm text-[#4C3F31] shrink-0">姓名</span>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="请输入姓名"
                  className="flex-1 text-right bg-transparent text-sm text-[#1A1715] placeholder:text-[#B5A99B] focus:outline-none"
                />
              </label>

              {/* Row 3: 手机 */}
              <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] px-4 py-3.5 flex items-center justify-between gap-3">
                <span className="font-serif text-sm text-[#4C3F31] shrink-0">手机</span>
                {editingPhone ? (
                  <div className="flex items-center gap-2 flex-1 justify-end">
                    <input
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      onBlur={() => setEditingPhone(false)}
                      autoFocus
                      className="w-36 text-right bg-[#F7F3EB] px-2 py-0.5 rounded border border-[#B68B4C] text-sm font-mono text-[#1A1715] focus:outline-none"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingPhone(true)}
                    className="inline-flex items-center gap-1 text-sm font-mono tabular-nums text-[#1A1715]"
                  >
                    <span>{maskPhone(editPhone)}</span>
                    <ChevronRight className="w-4 h-4 text-[#9A8E80]" />
                  </button>
                )}
              </div>

              {/* Row 4: 性别 */}
              <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] px-4 py-3.5 flex items-center justify-between">
                <span className="font-serif text-sm text-[#4C3F31]">性别</span>
                <div className="flex items-center gap-5">
                  {(["男", "女"] as const).map((g) => {
                    const active = editGender === g
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setEditGender(g)}
                        className="inline-flex items-center gap-2 text-sm text-[#1A1715]"
                      >
                        <span
                          className={cn(
                            "w-5 h-5 rounded-full border flex items-center justify-center transition",
                            active ? "border-[#B53226] bg-[#B53226]" : "border-[#D8CCB8] bg-white"
                          )}
                        >
                          {active && <Check className="w-3 h-3 text-white" />}
                        </span>
                        <span className="font-serif">{g}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Row 5: 生日 */}
              <label className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer">
                <span className="font-serif text-sm text-[#4C3F31]">生日</span>
                <div className="inline-flex items-center gap-1">
                  <input
                    type="date"
                    value={editBirthday}
                    onChange={(e) => setEditBirthday(e.target.value)}
                    className="bg-transparent text-right text-sm font-mono text-[#1A1715] focus:outline-none cursor-pointer"
                  />
                  <ChevronRight className="w-4 h-4 text-[#9A8E80]" />
                </div>
              </label>

              {/* Row 6: 账户与安全 */}
              <button
                type="button"
                onClick={() => setTab("security")}
                className="w-full rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] hover:border-[#B68B4C] px-4 py-3.5 flex items-center justify-between transition text-left"
              >
                <span className="font-serif text-sm text-[#4C3F31]">账户与安全</span>
                <div className="inline-flex items-center gap-1 text-[11px] text-[#8E8173]">
                  <span>密码 / 切换 / 退出</span>
                  <ChevronRight className="w-4 h-4 text-[#9A8E80]" />
                </div>
              </button>

              {/* Row 7: 下载会员信息 */}
              <button
                type="button"
                onClick={handleDownloadMemberInfo}
                className="w-full rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] hover:border-[#B68B4C] px-4 py-3.5 flex items-center justify-between transition text-left"
              >
                <span className="font-serif text-sm text-[#4C3F31]">下载会员信息</span>
                <div className="inline-flex items-center gap-1 text-[11px] text-[#8E8173]">
                  <Download className="w-3.5 h-3.5 text-[#8E6D3B]" />
                  <ChevronRight className="w-4 h-4 text-[#9A8E80]" />
                </div>
              </button>

              {/* 完善资料大礼包 Card */}
              <div className="rounded-t-[6px] rounded-b-none bg-[#FCFBF8] border border-[#E5DCCB] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-serif text-xs font-bold text-[#B53226]">完善资料大礼包</span>
                  {member.profileCompleted && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#E7F3EC] text-[#2E7D5B] font-medium">
                      已领取
                    </span>
                  )}
                </div>
                <div className="rounded-t-[6px] rounded-b-none border border-[#B53226]/45 bg-[#FAF3E4]/70 p-3 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-t-[5px] bg-[#EFE8D8] text-[#B53226] flex items-center justify-center shrink-0">
                    <Coins className="w-5 h-5" />
                  </div>
                  <div className="font-serif text-sm text-[#1A1715]">
                    赠盐晶积分 <strong className="font-mono text-base text-[#B53226]">100</strong> 个
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ==================== VIEW 2: 账户与安全 ==================== */}
          {tab === "security" && isLoggedIn && (
            <div className="space-y-3">
              {/* Quick Switch & Logout */}
              <div className="rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] divide-y divide-[#EFE8D8]">
                <button
                  type="button"
                  onClick={() => setTab("switch")}
                  className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-[#FAF6EE] transition text-left"
                >
                  <span className="inline-flex items-center gap-2 font-serif text-sm text-[#1A1715]">
                    <ArrowLeftRight className="w-4 h-4 text-[#8E6D3B]" />
                    <span>切换账号（共 {accounts.length} 个）</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#9A8E80]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("register")
                    setTab("auth")
                  }}
                  className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-[#FAF6EE] transition text-left"
                >
                  <span className="inline-flex items-center gap-2 font-serif text-sm text-[#1A1715]">
                    <UserPlus className="w-4 h-4 text-[#8E6D3B]" />
                    <span>注册 / 登录其他账号</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#9A8E80]" />
                </button>
              </div>

              {/* Change Password */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] space-y-2.5">
                <div className="font-serif text-sm font-bold text-[#1A1715] flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-[#B53226]" />
                  <span>修改登录密码</span>
                </div>
                <input
                  type="password"
                  value={oldPwd}
                  onChange={(e) => setOldPwd(e.target.value)}
                  placeholder="请输入当前密码（演示号默认 123456）"
                  className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                />
                <input
                  type="password"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="请输入新密码（至少 4 位）"
                  className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                />
                {secErr && <div className="text-[11px] text-[#B53226]">{secErr}</div>}
                <Button
                  size="sm"
                  className="w-full rounded-full bg-[#1A1715] text-[#E2C285] font-serif font-bold"
                  onClick={handlePasswordSubmit}
                >
                  确认修改密码
                </Button>
              </div>

              {/* Reset & Sign Out */}
              <div className="p-4 rounded-t-[6px] bg-[#FCFBF8] border border-[#E5DCCB] flex items-center justify-between gap-3">
                <div>
                  <div className="font-serif text-sm font-bold text-[#1A1715]">重置演示数据</div>
                  <div className="text-[10px] text-[#8E8173]">恢复初始积分、礼券与余额</div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-full text-xs border-[#DFD3BD]"
                  onClick={() => {
                    resetMemberDemo()
                    onClose()
                  }}
                >
                  <RotateCcw className="w-3 h-3 mr-1" />
                  重置
                </Button>
              </div>

              <Button
                variant="outline"
                className="w-full rounded-full border-[#B53226]/50 text-[#B53226] hover:bg-[#FEE2E2]/50 font-serif font-bold"
                onClick={() => {
                  logoutAccount()
                  onClose()
                }}
              >
                <LogOut className="w-3.5 h-3.5 mr-1.5" />
                退出当前账号
              </Button>
            </div>
          )}

          {/* ==================== VIEW 3: 切换账号 ==================== */}
          {tab === "switch" && isLoggedIn && (
            <div className="space-y-2.5">
              <div className="space-y-2">
                {accounts.map((acc) => {
                  const isCurrent = acc.id === member.id
                  const tier = computeTier(acc.growth, acc.activePlan)
                  return (
                    <div
                      key={acc.id}
                      className={cn(
                        "p-3 rounded-t-[6px] border flex items-center justify-between gap-2 transition",
                        isCurrent
                          ? "border-2 border-[#B53226] bg-[#FCFBF8]"
                          : "border-[#E5DCCB] bg-[#F5EFE3] hover:bg-[#FCFBF8]"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (!isCurrent) switchAccount(acc.id)
                          onClose()
                        }}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                      >
                        <div className="w-9 h-9 rounded-full bg-[#1A1715] text-[#E2C285] border border-[#B68B4C]/60 flex items-center justify-center font-serif font-bold shrink-0 overflow-hidden">
                          {acc.avatarUrl ? (
                            <img src={acc.avatarUrl} alt={acc.name} className="w-full h-full object-cover"  decoding="async"  loading="lazy" />
                          ) : (
                            acc.avatarChar
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-serif font-bold text-sm text-[#1A1715] truncate">{acc.name}</span>
                            <span className="px-1.5 py-0 rounded bg-[#EFE8D8] text-[#8E6D3B] text-[9px] font-serif">
                              {tier.name} {tier.code}
                            </span>
                          </div>
                          <div className="text-[10px] font-mono text-[#786D61]">
                            {maskPhone(acc.phone)} · 余额 ¥{acc.balance} · {acc.points} 盐晶
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isCurrent ? (
                          <span className="w-6 h-6 rounded-full bg-[#B53226] text-white flex items-center justify-center">
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          acc.id !== "acc-demo-lin" && (
                            <button
                              type="button"
                              onClick={() => deleteAccount(acc.id)}
                              aria-label="注销此账号"
                              className="w-7 h-7 rounded-full hover:bg-[#FEE2E2] text-[#8E8173] hover:text-[#B53226] flex items-center justify-center transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="pt-2 flex gap-2">
                <Button
                  variant="outline"
                  className="flex-1 rounded-full text-xs border-[#B68B4C] text-[#4C3F31]"
                  onClick={() => {
                    setAuthMode("register")
                    setTab("auth")
                  }}
                >
                  <UserPlus className="w-3.5 h-3.5 mr-1" />
                  注册新账号
                </Button>
                <Button
                  variant="outline"
                  className="flex-1 rounded-full text-xs border-[#B53226]/50 text-[#B53226]"
                  onClick={() => {
                    logoutAccount()
                    onClose()
                  }}
                >
                  <LogOut className="w-3.5 h-3.5 mr-1" />
                  退出登录
                </Button>
              </div>
            </div>
          )}

          {/* ==================== VIEW 4: 登录 / 注册 ==================== */}
          {tab === "auth" && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 p-1 rounded-full bg-[#EFE8D8] border border-[#DFD3BD]">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("login")
                    setAuthErr(null)
                  }}
                  className={cn(
                    "py-1.5 rounded-full text-xs font-serif font-bold transition",
                    authMode === "login" ? "bg-[#1A1715] text-[#E2C285] shadow-xs" : "text-[#6E6050]"
                  )}
                >
                  密码登录
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("register")
                    setAuthErr(null)
                  }}
                  className={cn(
                    "py-1.5 rounded-full text-xs font-serif font-bold transition",
                    authMode === "register" ? "bg-[#1A1715] text-[#E2C285] shadow-xs" : "text-[#6E6050]"
                  )}
                >
                  注册新账号
                </button>
              </div>

              <div className="space-y-2.5">
                {authMode === "register" && (
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#6E6050] font-serif">食客尊称</span>
                    <input
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      placeholder="例如：陈女士 / 王先生"
                      className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs focus:outline-none focus:border-[#B53226]"
                    />
                  </label>
                )}
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E6050] font-serif">手机号</span>
                  <input
                    value={authPhone}
                    onChange={(e) => setAuthPhone(e.target.value)}
                    placeholder="请输入 11 位手机号"
                    className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#6E6050] font-serif">登录密码</span>
                  <input
                    type="password"
                    value={authPwd}
                    onChange={(e) => setAuthPwd(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAuthSubmit()}
                    placeholder={authMode === "login" ? "请输入密码（演示号：123456）" : "请设置至少 4 位密码"}
                    className="w-full h-9 px-3 rounded-t-[5px] bg-white border border-[#DFD3BD] text-xs font-mono focus:outline-none focus:border-[#B53226]"
                  />
                </label>
              </div>

              {authErr && (
                <div className="px-3 py-2 rounded-t-[5px] bg-[#FEE2E2] border border-[#B53226]/30 text-[#B53226] text-[11px]">
                  {authErr}
                </div>
              )}

              <Button
                className="w-full rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif font-bold"
                onClick={handleAuthSubmit}
              >
                {authMode === "login" ? "立即登录" : "注册并领取 100 盐晶 + ¥20 礼券"}
              </Button>

              {authMode === "login" && (
                <div className="pt-2 border-t border-[#EFE8D8] flex items-center justify-between text-[11px] text-[#8E8173]">
                  <span>演示账号：13800136486 / 123456</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthPhone("13800136486")
                      setAuthPwd("123456")
                    }}
                    className="text-[#B53226] font-serif hover:underline"
                  >
                    一键填入
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Sticky 「保存」 Button on 会员信息 view (Matches Reference Screenshot) */}
        {tab === "profile" && isLoggedIn && (
          <div className="shrink-0 px-4 py-3 bg-[#FAF6EE] border-t border-[#E5DCCB]">
            <Button
              className="w-full h-10 rounded-full bg-gradient-to-r from-[#C83E30] to-[#A6281D] text-[#FAF7F2] font-serif text-sm font-bold tracking-[0.2em] shadow-md shadow-[#B53226]/25"
              onClick={() => {
                updateMemberProfile({
                  name: editName,
                  phone: editPhone,
                  avatarUrl: editAvatarUrl,
                  gender: editGender,
                  birthday: editBirthday,
                })
                onClose()
              }}
            >
              保存
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
