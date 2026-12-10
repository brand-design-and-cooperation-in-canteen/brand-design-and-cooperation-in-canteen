import { lazy, Suspense, useEffect, useState } from "react"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { CmsProvider } from "@/context/CmsContext"
import { StoreProvider } from "@/context/StoreContext"
import { CustomerTerminal } from "@/components/terminals/CustomerTerminal"

const AdminStudio = lazy(() => import("@/components/admin/AdminStudio"))
const PromoLandingPage = lazy(() => import("@/components/promo/PromoLandingPage"))

type AppRoute = "promo" | "order" | "admin"

const APPLE_EASE = [0.22, 1, 0.36, 1] as const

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
    typeof window === "undefined" ? "promo" : resolveRoute(window.location.pathname)
  )

  useEffect(() => {
    const onPopState = () => setRoute(resolveRoute(window.location.pathname))
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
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
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath)
    }
    setRoute(resolveRoute(targetPath))
  }

  return (
    <MotionConfig reducedMotion="user">
      <CmsProvider>
        <div className="w-full h-[100dvh] bg-[#F7F3EB] overflow-hidden">
          <AnimatePresence mode="wait">
            {route === "admin" ? (
              <motion.div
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
              </motion.div>
            ) : route === "order" ? (
              <motion.div
                key="route-order"
                initial={{ opacity: 0, y: 18, scale: 0.992 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -12, scale: 0.992 }}
                transition={{ duration: 0.42, ease: APPLE_EASE }}
                className="w-full h-full"
              >
                <StoreProvider>
                  <main className="w-full h-[100dvh] bg-[#F7F3EB] flex justify-center overflow-hidden">
                    <CustomerTerminal />
                  </main>
                </StoreProvider>
              </motion.div>
            ) : (
              <motion.div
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
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </CmsProvider>
    </MotionConfig>
  )
}

export default App
