import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export type ClaudeSidebarChatLiveStatus = 'working' | 'waiting' | 'blocked' | 'done' | null

export type ClaudeSidebarChatSource =
  | {
      kind: 'live-tab'
      worktreeId: string
      tabId: string
      executionHostId?: ExecutionHostId
      session?: AiVaultSession
    }
  | {
      kind: 'history'
      session: AiVaultSession
      fallbackWorktreeId: string | null
    }

export type ClaudeSidebarChatItem = {
  id: string
  title: string
  updatedAtMs: number
  agent: string | null
  isActive: boolean
  liveStatus: ClaudeSidebarChatLiveStatus
  source: ClaudeSidebarChatSource
}

export type ClaudeSidebarProjectItem = {
  id: string
  kind: 'repo' | 'folder-workspace'
  displayName: string
  path: string
  executionHostId: ExecutionHostId
  primaryWorktreeId: string | null
  collapseKey: string
  chats: ClaudeSidebarChatItem[]
  liveWorkingCount: number
  latestActivityMs: number
}
