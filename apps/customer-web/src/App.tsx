import { lazy, Suspense, useEffect, useState } from "react"
import { AnimatePresence, LazyMotion, MotionConfig, m } from "motion/react"
import { CmsProvider } from "@/context/CmsContext"

const loadMotionFeatures = () => import("motion/react").then((mod) => mod.domMax)
const OrderRoute = lazy(() => import("@/OrderRoute"))
const AdminStudio = lazy(() => import("@/components/admin/AdminStudio"))
const PromoLandingPage = lazy(() => import("@/components/promo/PromoLandingPage"))

type AppRoute = "promo" | "order" | "admin"

const APPLE_EASE = [0.22, 1, 0.36, 1] as const

function readLogicalRoutePath(): string {
  if (typeof window === "undefined") return "/"
  const rawHash = window.location.hash.replace(/^#/, "").trim()
  if (rawHash) {
    return rawHash.startsWith("/") ? rawHash : "/" + rawHash
  }
  const base = (import.meta.env.BASE_URL || "/").replace(/\/+$/, "")
  let pathname = window.location.pathname || "/"
  if (base && pathname.toLowerCase().startsWith(base.toLowerCase())) {
    pathname = pathname.slice(base.length) || "/"
  }
  return pathname
}

function resolveRoute(pathname: string): AppRoute {
  const p = pathname.toLowerCase().replace(/\/+$/, "") || "/"
  if (p === "/admin" || p === "/editor" || p.startsWith("/admin/") || p.startsWith("/editor/")) {
    return "admin"
  }
  if (p === "/order" || p === "/app" || p === "/customer" || p.startsWith("/order/")) {
    return "order"
  }
  return "promo"
}

export function App() {
  const [route, setRoute] = useState<AppRoute>(() =>
    typeof window === "undefined" ? "promo" : resolveRoute(readLogicalRoutePath())
  )

  useEffect(() => {
    const onRouteChange = () => setRoute(resolveRoute(readLogicalRoutePath()))
    window.addEventListener("popstate", onRouteChange)
    window.addEventListener("hashchange", onRouteChange)
    return () => {
      window.removeEventListener("popstate", onRouteChange)
      window.removeEventListener("hashchange", onRouteChange)
    }
  }, [])

  useEffect(() => {
    document.title =
      route === "admin"
        ? "何世榴 · 顾客端内容编辑台"
        : route === "order"
          ? "何世榴 · 自贡宴 | 顾客端"
          : "何世榴 · 千年盐都 传世盐帮味"
  }, [route])

  const navigateTo = (targetPath: string) => {
    const normalized = targetPath.startsWith("/") ? targetPath : "/" + targetPath
    const base = (import.meta.env.BASE_URL || "/").replace(/\/+$/, "")
    if (base || window.location.hash) {
      const nextHash = "#" + normalized
      if (window.location.hash !== nextHash) {
        window.location.hash = nextHash
      }
    } else if (window.location.pathname !== normalized) {
      window.history.pushState({}, "", normalized)
    }
    setRoute(resolveRoute(normalized))
  }

  return (
    <LazyMotion features={loadMotionFeatures}>
      <MotionConfig reducedMotion="user">
        <CmsProvider>
          <div className="w-full h-[100dvh] bg-[#F7F3EB] overflow-hidden">
            <AnimatePresence mode="wait">
              {route === "admin" ? (
                <m.div
                  key="route-admin"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  transition={{ duration: 0.34, ease: APPLE_EASE }}
                  className="w-full h-full"
                >
                  <Suspense
                    fallback={
                      <div className="w-full h-[100dvh] bg-[#F7F3EB] text-[#6E6050] flex items-center justify-center font-serif text-sm">
                        正在载入何世榴内容编辑台...
                      </div>
                    }
                  >
                    <AdminStudio />
                  </Suspense>
                </m.div>
              ) : route === "order" ? (
                <m.div
                  key="route-order"
                  initial={{ opacity: 0, y: 18, scale: 0.992 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -12, scale: 0.992 }}
                  transition={{ duration: 0.42, ease: APPLE_EASE }}
                  className="w-full h-full"
                >
                  <Suspense
                    fallback={
                      <div className="w-full h-[100dvh] bg-[#F7F3EB] text-[#6E6050] flex items-center justify-center font-serif text-sm">
                        正在载入何世榴点餐终端...
                      </div>
                    }
                  >
                    <OrderRoute />
                  </Suspense>
                </m.div>
              ) : (
                <m.div
                  key="route-promo"
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -16, scale: 0.99 }}
                  transition={{ duration: 0.4, ease: APPLE_EASE }}
                  className="w-full h-full"
                >
                  <Suspense
                    fallback={
                      <div className="w-full h-[100dvh] bg-[#F7F3EB] text-[#6E6050] flex items-center justify-center font-serif text-sm">
                        正在载入何世榴品牌主页...
                      </div>
                    }
                  >
                    <PromoLandingPage onEnterOrder={() => navigateTo("/order")} />
                  </Suspense>
                </m.div>
              )}
            </AnimatePresence>
          </div>
        </CmsProvider>
      </MotionConfig>
    </LazyMotion>
  )
}

export default App
