"use client"
import { WagmiProvider } from "wagmi"
import { appKitNetworks, wagmiAdapter, wagmiConfig, WALLETCONNECT_PROJECT_ID_ETH, ethWcMetadata } from "./config"
import { createAppKit } from "@reown/appkit/react"
import { useEffect } from "react"
import { ChiaWalletProvider } from "./ChiaWalletManager/WalletContext"

export const appKit = createAppKit({
  adapters: [wagmiAdapter],
  networks: [...appKitNetworks],
  projectId: WALLETCONNECT_PROJECT_ID_ETH,
  metadata: ethWcMetadata,
  themeMode: 'dark',
  themeVariables: {
    '--apkt-font-family': 'var(--font-inter)',
    '--apkt-border-radius-master': '2px',
    '--apkt-accent': '#8064dd',
    '--apkt-color-mix': '#000',
    '--apkt-color-mix-strength': 35,
  }
})

export function ClientProvider({ children }: { children: React.ReactNode }) {

  // Required for GreenWeb
  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).Buffer = Buffer
    }
  }, [])

  return (
    <WagmiProvider config={wagmiConfig}>
      <ChiaWalletProvider>
        {children}
      </ChiaWalletProvider>
    </WagmiProvider>
  )
}
