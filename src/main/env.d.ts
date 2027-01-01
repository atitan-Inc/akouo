/// <reference types="electron-vite/node" />
interface ImportMetaEnv {
  readonly MAIN_VITE_AKOUO_OFFICIAL?: string // '1' in the official release builds: plan limits apply
  readonly MAIN_VITE_AKOUO_API?: string // akouo's server, for testing
  readonly MAIN_VITE_AKOUO_MAC_SIGNED?: string // '1' when the Mac build is signed with a Developer ID: it can install updates
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}
