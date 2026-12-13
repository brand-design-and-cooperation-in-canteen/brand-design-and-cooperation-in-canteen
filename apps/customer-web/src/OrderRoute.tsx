import { StoreProvider } from "@/context/StoreContext"
import { CustomerTerminal } from "@/components/terminals/CustomerTerminal"

export default function OrderRoute() {
  return (
    <StoreProvider>
      <main className="w-full h-[100dvh] bg-[#F7F3EB] flex justify-center overflow-hidden">
        <CustomerTerminal />
      </main>
    </StoreProvider>
  )
}
