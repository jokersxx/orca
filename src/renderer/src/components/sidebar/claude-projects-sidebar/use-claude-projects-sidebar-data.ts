import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useShallow } from '@/store/shallow'
import { appStoreActions } from '@/store/actions'
import { useRepos } from '@/store/repos/use-repository-catalog'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useProjectHostSetupProjection } from '@/store/projects/use-project-host-setup-projection'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { useAiVaultSessionRefresh } from '@/components/right-sidebar/ai-vault/scanning/ai-vault-session-refresh'
import { createAiVaultSessionProjectResolver } from '@/components/right-sidebar/ai-vault/scope/ai-vault-session-projects'
import { useAiVaultSessionLaunchActions } from '@/components/right-sidebar/ai-vault/session-actions/ai-vault-session-launch-actions'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import {
  activateAndRevealFolderWorkspaceWithOutcome,
  activateAndRevealWorktreeWithOutcome
} from '@/lib/workspace/activation/worktree-activation'
import { launchAgentInNewTabWithOutcome } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab'
import { resolveDefaultAgentForWorktreeNewTab } from '@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts'
import { adoptsCliConversations } from '../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import type { AiVaultSession } from '../../../../../shared/ai-vault/contracts/ai-vault-types'
import { isAiVaultSessionEmpty } from '../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type {
  ClaudeSidebarChatItem,
  ClaudeSidebarChatLiveStatus,
  ClaudeSidebarProjectItem
} from './claude-sidebar-types'

const EMPTY_SCOPE_PATHS: readonly string[] = []
const HISTORY_SCAN_LIMIT = 500
const CLAUDE_PROJECT_COLLAPSE_PREFIX = 'claude-project:'

function parseIsoTimestampMs(value: string | null | undefined): number {
  if (!value) {
    return 0
  }
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function resolveSessionTimestampMs(session: AiVaultSession): number {
  return (
    parseIsoTimestampMs(session.updatedAt) ||
    parseIsoTimestampMs(session.modifiedAt) ||
    parseIsoTimestampMs(session.createdAt) ||
    0
  )
}

function cleanChatTitle(raw: string | null | undefined): string {
  if (!raw) {
    return ''
  }
  return raw.replace(/\s+/g, ' ').trim()
}

function resolveSessionTitle(session: AiVaultSession): string {
  const direct = cleanChatTitle(session.title)
  if (direct) {
    return direct
  }
  const firstPrompt = cleanChatTitle(session.firstUserPrompt)
  if (firstPrompt) {
    return firstPrompt
  }
  const previewUser = session.previewMessages.find((m) => m.role === 'user' && m.text.trim())
  if (previewUser) {
    return cleanChatTitle(previewUser.text)
  }
  return 'Untitled chat'
}

function resolveLiveTabTitle(tab: Tab, matchedSession?: AiVaultSession): string {
  const custom = cleanChatTitle(tab.customLabel)
  if (custom) {
    return custom
  }
  const vaultTitle = cleanChatTitle(tab.aiVaultTitle?.title)
  if (vaultTitle) {
    return vaultTitle
  }
  const generated = cleanChatTitle(tab.generatedLabel)
  if (generated) {
    return generated
  }
  if (matchedSession) {
    const sessionTitle = resolveSessionTitle(matchedSession)
    if (sessionTitle && sessionTitle !== 'Untitled chat') {
      return sessionTitle
    }
  }
  const label = cleanChatTitle(tab.label)
  return label || 'New chat'
}

function isPathInsideRoot(candidateNormalized: string, rootNormalized: string): boolean {
  if (!candidateNormalized || !rootNormalized) {
    return false
  }
  if (candidateNormalized === rootNormalized) {
    return true
  }
  const prefix = rootNormalized.endsWith('/') ? rootNormalized : `${rootNormalized}/`
  return candidateNormalized.startsWith(prefix)
}

function pickPrimaryWorktree(worktrees: readonly Worktree[]): Worktree | null {
  if (worktrees.length === 0) {
    return null
  }
  const main = worktrees.find((wt) => wt.isMainWorktree)
  if (main) {
    return main
  }
  const active = worktrees.find((wt) => !wt.isArchived)
  return active ?? worktrees[0]
}

export function useClaudeProjectsSidebarData() {
  const repos = useRepos()
  const allWorktrees = useAllWorktrees()
  const projectHostSetupProjection = useProjectHostSetupProjection()

  const {
    activeWorktreeId,
    activeView,
    unifiedTabsByWorktree,
    groupsByWorktree,
    activeGroupIdByWorktree,
    collapsedGroups,
    folderWorkspaces,
    projectsState,
    settings,
    projectGroups,
    worktreesByRepo,
    agentStatusProjection
  } = useAppStore(
    useShallow((s) => ({
      activeWorktreeId: s.activeWorktreeId,
      activeView: s.activeView,
      unifiedTabsByWorktree: s.unifiedTabsByWorktree,
      groupsByWorktree: s.groupsByWorktree,
      activeGroupIdByWorktree: s.activeGroupIdByWorktree,
      collapsedGroups: s.collapsedGroups,
      folderWorkspaces: selectFolderWorkspaces(s),
      projectsState: s.projects,
      settings: s.settings,
      projectGroups: s.projectGroups,
      worktreesByRepo: selectWorktreesByRepo(s),
      agentStatusProjection: s.agentStatusByPaneKey.projection
    }))
  )

  // Re-render live status dots whenever the agent status projection updates.
  const projectionCursor = useSyncExternalStore(
    useCallback(
      (onStoreChange) => agentStatusProjection.subscribeChanges(() => onStoreChange()),
      [agentStatusProjection]
    ),
    useCallback(() => agentStatusProjection.changeCursor(), [agentStatusProjection]),
    useCallback(() => agentStatusProjection.changeCursor(), [agentStatusProjection])
  )

  const {
    sessions: historySessions,
    loading: historyLoading,
    refresh: refreshHistory
  } = useAiVaultSessionRefresh(EMPTY_SCOPE_PATHS, 'all', HISTORY_SCAN_LIMIT, false)

  const resumeTargetState = useMemo(
    () => ({
      projects: projectsState,
      settings,
      folderWorkspaces,
      projectGroups,
      repos,
      worktreesByRepo
    }),
    [folderWorkspaces, projectGroups, projectsState, repos, settings, worktreesByRepo]
  )

  const activeWorktree = useMemo(
    () => (activeWorktreeId ? allWorktrees.find((w) => w.id === activeWorktreeId) ?? null : null),
    [activeWorktreeId, allWorktrees]
  )

  const launchActions = useAiVaultSessionLaunchActions({
    activeWorktree,
    activeWorktreeId,
    targetState: resumeTargetState,
    agentCmdOverrides: settings?.agentCmdOverrides
  })

  const sessionProjectResolver = useMemo(
    () =>
      createAiVaultSessionProjectResolver({
        repos,
        worktrees: allWorktrees,
        projectHostSetupProjection
      }),
    [allWorktrees, projectHostSetupProjection, repos]
  )

  const sessionProjectById = useMemo(
    () => sessionProjectResolver.buildMap(historySessions),
    [historySessions, sessionProjectResolver]
  )

  // Resolve currently focused tab ID in the active worktree for active row highlight.
  const activeFocusedTabId = useMemo(() => {
    if (activeView !== 'terminal' || !activeWorktreeId) {
      return null
    }
    const groups = groupsByWorktree[activeWorktreeId]
    if (!groups || groups.length === 0) {
      return null
    }
    const activeGroupId = activeGroupIdByWorktree[activeWorktreeId]
    const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0]
    return activeGroup?.activeTabId ?? null
  }, [activeGroupIdByWorktree, activeView, activeWorktreeId, groupsByWorktree])

  const projects = useMemo((): ClaudeSidebarProjectItem[] => {
    // Keep projectionCursor referenced so live working/waiting status updates recompute cleanly.
    void projectionCursor

    const visibleRepos = repos.filter((repo) => !repo.hiddenAt)
    const visibleRepoById = new Map(visibleRepos.map((r) => [r.id, r]))

    // Group ALL worktrees (including archived ones!) by repoId so no chats are ever dropped.
    const worktreesForRepo = new Map<string, Worktree[]>()
    for (const wt of allWorktrees) {
      const list = worktreesForRepo.get(wt.repoId)
      if (list) {
        list.push(wt)
      } else {
        worktreesForRepo.set(wt.repoId, [wt])
      }
    }

    // Build normalized root matchers for fallback cwd-to-project attribution.
    const repoPathMatchers = visibleRepos
      .map((repo) => ({
        repoId: repo.id,
        hostKey: normalizeExecutionHostId(getRepoExecutionHostId(repo)),
        normalizedPath: normalizeRuntimePathForComparison(repo.path)
      }))
      .sort((a, b) => b.normalizedPath.length - a.normalizedPath.length)

    // Index historical sessions by repoId (and folder workspace id).
    const historyByProjectId = new Map<string, AiVaultSession[]>()
    const sessionByStructuredId = new Map<string, AiVaultSession>()
    const sessionByProviderId = new Map<string, AiVaultSession>()

    for (const session of historySessions) {
      if (session.subagent !== null) {
        continue
      }
      if (isAiVaultSessionEmpty(session)) {
        continue
      }
      if (session.structuredSession?.sessionId) {
        sessionByStructuredId.set(session.structuredSession.sessionId, session)
      }
      if (session.sessionId) {
        sessionByProviderId.set(session.sessionId, session)
      }

      const resolved = sessionProjectById.get(session.id)
      let targetProjectId: string | null = null

      if (resolved?.repoId && visibleRepoById.has(resolved.repoId)) {
        targetProjectId = resolved.repoId
      } else if (session.cwd) {
        const sessionHost = normalizeExecutionHostId(session.executionHostId)
        const normalizedCwd = normalizeRuntimePathForComparison(session.cwd)
        const matched = repoPathMatchers.find(
          (m) => m.hostKey === sessionHost && isPathInsideRoot(normalizedCwd, m.normalizedPath)
        )
        if (matched) {
          targetProjectId = matched.repoId
        }
      }

      if (!targetProjectId && session.structuredSession?.workspaceId) {
        const wsId = session.structuredSession.workspaceId
        if (wsId.startsWith('folder:')) {
          targetProjectId = wsId
        } else {
          const wt = allWorktrees.find((w) => w.id === wsId)
          if (wt && visibleRepoById.has(wt.repoId)) {
            targetProjectId = wt.repoId
          }
        }
      }

      if (targetProjectId) {
        const bucket = historyByProjectId.get(targetProjectId)
        if (bucket) {
          bucket.push(session)
        } else {
          historyByProjectId.set(targetProjectId, [session])
        }
      }
    }

    const collectLiveStatusByTabId = (worktreeId: string) => {
      const map = new Map<string, { status: ClaudeSidebarChatLiveStatus; agent: string | null }>()
      const rows = agentStatusProjection.list(worktreeId)
      for (const row of rows) {
        if (row.rowSource === 'subagent') {
          continue
        }
        const status: ClaudeSidebarChatLiveStatus =
          row.state === 'working'
            ? 'working'
            : row.state === 'waiting'
              ? 'waiting'
              : row.state === 'blocked'
                ? 'blocked'
                : row.state === 'done'
                  ? 'done'
                  : null
        const prev = map.get(row.tab.id)
        // Prefer working > waiting/blocked > done.
        const priority = (s: ClaudeSidebarChatLiveStatus) =>
          s === 'working' ? 4 : s === 'waiting' || s === 'blocked' ? 3 : s === 'done' ? 2 : 1
        if (!prev || priority(status) > priority(prev.status)) {
          map.set(row.tab.id, { status, agent: row.agentType ?? null })
        }
      }
      return map
    }

    const items: ClaudeSidebarProjectItem[] = []

    for (const repo of visibleRepos) {
      const repoWorktrees = worktreesForRepo.get(repo.id) ?? []
      const primaryWorktree = pickPrimaryWorktree(repoWorktrees)
      const chats: ClaudeSidebarChatItem[] = []
      const claimedSessionIds = new Set<string>()
      const claimedStructuredIds = new Set<string>()
      let liveWorkingCount = 0

      // 1. Collect ALL live chat tabs across every worktree of this project (flattened!)
      for (const wt of repoWorktrees) {
        const tabs = unifiedTabsByWorktree[wt.id] ?? []
        if (tabs.length === 0) {
          continue
        }
        const statusByTab = collectLiveStatusByTabId(wt.id)
        for (const tab of tabs) {
          const isStructuredChat = tab.contentType === 'agent-session'
          const statusInfo = statusByTab.get(tab.id)
          const hasLiveAgentPane =
            tab.contentType === 'terminal' &&
            (tab.viewMode === 'chat' ||
              Boolean(tab.agentSessionAgent) ||
              Boolean(statusInfo) ||
              agentStatusProjection.tabPanes(tab.id, false).length > 0 ||
              agentStatusProjection.tabPanes(tab.id, true).length > 0)

          if (!isStructuredChat && !hasLiveAgentPane) {
            continue
          }

          const matchedSession =
            (isStructuredChat ? sessionByStructuredId.get(tab.entityId) : undefined) ??
            (tab.aiVaultTitle?.sessionId
              ? sessionByProviderId.get(tab.aiVaultTitle.sessionId)
              : undefined)

          if (matchedSession) {
            claimedSessionIds.add(matchedSession.id)
            if (matchedSession.structuredSession?.sessionId) {
              claimedStructuredIds.add(matchedSession.structuredSession.sessionId)
            }
          }
          if (isStructuredChat && tab.entityId) {
            claimedStructuredIds.add(tab.entityId)
          }

          const liveStatus = statusInfo?.status ?? null
          if (liveStatus === 'working' || liveStatus === 'waiting' || liveStatus === 'blocked') {
            liveWorkingCount += 1
          }

          const updatedAtMs = Math.max(
            tab.lastFocusedAt ?? 0,
            tab.createdAt ?? 0,
            matchedSession ? resolveSessionTimestampMs(matchedSession) : 0
          )

          chats.push({
            id: `live:${wt.id}:${tab.id}`,
            title: resolveLiveTabTitle(tab, matchedSession),
            updatedAtMs,
            agent: tab.agentSessionAgent ?? statusInfo?.agent ?? matchedSession?.agent ?? null,
            isActive:
              activeView === 'terminal' &&
              wt.id === activeWorktreeId &&
              tab.id === activeFocusedTabId,
            liveStatus,
            source: {
              kind: 'live-tab',
              worktreeId: wt.id,
              tabId: tab.id,
              executionHostId: tab.executionHostId ?? getRepoExecutionHostId(repo),
              session: matchedSession
            }
          })
        }
      }

      // 2. Flatten ALL unarchived historical chats for this project right underneath.
      const repoHistory = historyByProjectId.get(repo.id) ?? []
      for (const session of repoHistory) {
        if (claimedSessionIds.has(session.id)) {
          continue
        }
        if (
          session.structuredSession?.sessionId &&
          claimedStructuredIds.has(session.structuredSession.sessionId)
        ) {
          continue
        }
        chats.push({
          id: `history:${session.id}`,
          title: resolveSessionTitle(session),
          updatedAtMs: resolveSessionTimestampMs(session),
          agent: session.agent,
          isActive: false,
          liveStatus: null,
          source: {
            kind: 'history',
            session,
            fallbackWorktreeId: primaryWorktree?.id ?? null
          }
        })
      }

      // Sort newest-first, keeping active/working chats near the top naturally by recency.
      chats.sort((a, b) => b.updatedAtMs - a.updatedAtMs)

      const latestActivityMs = chats[0]?.updatedAtMs ?? 0
      items.push({
        id: repo.id,
        kind: 'repo',
        displayName: repo.displayName,
        path: repo.path,
        executionHostId: getRepoExecutionHostId(repo) ?? LOCAL_EXECUTION_HOST_ID,
        primaryWorktreeId: primaryWorktree?.id ?? null,
        collapseKey: `${CLAUDE_PROJECT_COLLAPSE_PREFIX}${repo.id}`,
        chats,
        liveWorkingCount,
        latestActivityMs
      })
    }

    // Also include standalone folder workspaces if any exist and are not already listed as repos.
    const repoPathsNormalized = new Set(
      visibleRepos.map((r) => normalizeRuntimePathForComparison(r.path))
    )
    for (const fw of folderWorkspaces ?? []) {
      const folderId = `folder:${fw.id}`
      const rootPath = fw.folderPath ?? ''
      if (rootPath && repoPathsNormalized.has(normalizeRuntimePathForComparison(rootPath))) {
        continue
      }
      const tabs = unifiedTabsByWorktree[folderId] ?? []
      const statusByTab = collectLiveStatusByTabId(folderId)
      const chats: ClaudeSidebarChatItem[] = []
      const claimedSessionIds = new Set<string>()
      let liveWorkingCount = 0

      for (const tab of tabs) {
        const isStructuredChat = tab.contentType === 'agent-session'
        const statusInfo = statusByTab.get(tab.id)
        const hasLiveAgentPane =
          tab.contentType === 'terminal' &&
          (tab.viewMode === 'chat' ||
            Boolean(tab.agentSessionAgent) ||
            Boolean(statusInfo) ||
            agentStatusProjection.tabPanes(tab.id, false).length > 0)

        if (!isStructuredChat && !hasLiveAgentPane) {
          continue
        }
        const matchedSession = isStructuredChat
          ? sessionByStructuredId.get(tab.entityId)
          : undefined
        if (matchedSession) {
          claimedSessionIds.add(matchedSession.id)
        }
        const liveStatus = statusInfo?.status ?? null
        if (liveStatus === 'working' || liveStatus === 'waiting' || liveStatus === 'blocked') {
          liveWorkingCount += 1
        }
        chats.push({
          id: `live:${folderId}:${tab.id}`,
          title: resolveLiveTabTitle(tab, matchedSession),
          updatedAtMs: Math.max(
            tab.lastFocusedAt ?? 0,
            tab.createdAt ?? 0,
            matchedSession ? resolveSessionTimestampMs(matchedSession) : 0
          ),
          agent: tab.agentSessionAgent ?? statusInfo?.agent ?? matchedSession?.agent ?? null,
          isActive:
            activeView === 'terminal' &&
            folderId === activeWorktreeId &&
            tab.id === activeFocusedTabId,
          liveStatus,
          source: {
            kind: 'live-tab',
            worktreeId: folderId,
            tabId: tab.id,
            executionHostId: tab.executionHostId ?? fw.executionHostId ?? undefined,
            session: matchedSession
          }
        })
      }

      for (const session of historyByProjectId.get(folderId) ?? []) {
        if (claimedSessionIds.has(session.id)) {
          continue
        }
        chats.push({
          id: `history:${session.id}`,
          title: resolveSessionTitle(session),
          updatedAtMs: resolveSessionTimestampMs(session),
          agent: session.agent,
          isActive: false,
          liveStatus: null,
          source: {
            kind: 'history',
            session,
            fallbackWorktreeId: folderId
          }
        })
      }

      chats.sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      items.push({
        id: folderId,
        kind: 'folder-workspace',
        displayName: fw.name,
        path: rootPath,
        executionHostId: fw.executionHostId ?? LOCAL_EXECUTION_HOST_ID,
        primaryWorktreeId: folderId,
        collapseKey: `${CLAUDE_PROJECT_COLLAPSE_PREFIX}${folderId}`,
        chats,
        liveWorkingCount,
        latestActivityMs: chats[0]?.updatedAtMs ?? 0
      })
    }

    // Sort projects by most recent activity first, then alphabetically.
    items.sort((a, b) => {
      if (a.latestActivityMs !== b.latestActivityMs) {
        return b.latestActivityMs - a.latestActivityMs
      }
      return a.displayName.localeCompare(b.displayName)
    })

    return items
  }, [
    activeFocusedTabId,
    activeView,
    activeWorktreeId,
    agentStatusProjection,
    allWorktrees,
    folderWorkspaces,
    historySessions,
    projectionCursor,
    repos,
    sessionProjectById,
    unifiedTabsByWorktree
  ])

  const openChat = useCallback(
    async (chat: ClaudeSidebarChatItem, onAfterOpen?: () => void) => {
      if (chat.source.kind === 'live-tab') {
        const { worktreeId, tabId, executionHostId } = chat.source
        if (worktreeId.startsWith('folder:')) {
          activateAndRevealFolderWorkspaceWithOutcome(worktreeId)
        } else {
          activateAndRevealWorktreeWithOutcome(worktreeId, { executionHostId })
        }
        useAppStore.getState().activateTab(tabId, { worktreeId })
        onAfterOpen?.()
        return
      }

      const { session, fallbackWorktreeId } = chat.source
      if (session.structuredSession) {
        const opened = await activateAiVaultStructuredSession(session)
        if (opened) {
          onAfterOpen?.()
        }
        return
      }

      const targetWorktreeId = fallbackWorktreeId ?? activeWorktreeId ?? undefined
      if (targetWorktreeId) {
        if (targetWorktreeId.startsWith('folder:')) {
          activateAndRevealFolderWorkspaceWithOutcome(targetWorktreeId)
        } else {
          activateAndRevealWorktreeWithOutcome(targetWorktreeId, {
            executionHostId: session.executionHostId
          })
        }
      }

      if (adoptsCliConversations(session.agent) && targetWorktreeId) {
        launchActions.handleResumeInNewChat(session, targetWorktreeId)
        onAfterOpen?.()
        return
      }

      launchActions.handleResume(session, targetWorktreeId)
      onAfterOpen?.()
    },
    [activeWorktreeId, launchActions]
  )

  const startNewChatInProject = useCallback(
    async (project: ClaudeSidebarProjectItem, onAfterOpen?: () => void) => {
      // Ensure the project is expanded when starting a new chat in it.
      if (useAppStore.getState().collapsedGroups.has(project.collapseKey)) {
        appStoreActions.toggleCollapsedGroup(project.collapseKey)
      }

      const targetWorktreeId = project.primaryWorktreeId
      if (!targetWorktreeId) {
        toast.error(`No workspace folder available for ${project.displayName}.`)
        return
      }

      if (project.kind === 'folder-workspace' || targetWorktreeId.startsWith('folder:')) {
        activateAndRevealFolderWorkspaceWithOutcome(targetWorktreeId)
      } else {
        activateAndRevealWorktreeWithOutcome(targetWorktreeId, {
          executionHostId: project.executionHostId
        })
      }

      const defaultAgent =
        (await resolveDefaultAgentForWorktreeNewTab(useAppStore.getState, targetWorktreeId)) ??
        'claude'

      launchAgentInNewTabWithOutcome({
        requestId: createNonSecureContextUuid(),
        agent: defaultAgent,
        worktreeId: targetWorktreeId,
        requestedSurface: 'chat',
        preferredSurface: 'chat',
        activate: true,
        selectedExecutionHostId: project.executionHostId
      })

      onAfterOpen?.()
    },
    []
  )

  const closeLiveChat = useCallback((chat: ClaudeSidebarChatItem) => {
    if (chat.source.kind !== 'live-tab') {
      return
    }
    useAppStore.getState().closeUnifiedTab(chat.source.tabId, { recordClose: 'user' })
  }, [])

  const deleteHistoryChat = useCallback(
    async (chat: ClaudeSidebarChatItem) => {
      const session = chat.source.kind === 'history' ? chat.source.session : chat.source.session
      if (!session) {
        return
      }
      try {
        await window.api.aiVault.deleteSession({
          agent: session.agent,
          sessionId: session.sessionId,
          filePath: session.filePath,
          executionHostId: session.executionHostId
        })
        if (chat.source.kind === 'live-tab') {
          useAppStore.getState().closeUnifiedTab(chat.source.tabId, { recordClose: 'user' })
        }
        toast.success('Chat deleted')
        void refreshHistory({ force: true, background: true })
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Failed to delete chat')
      }
    },
    [refreshHistory]
  )

  const toggleProjectCollapsed = useCallback((project: ClaudeSidebarProjectItem) => {
    appStoreActions.toggleCollapsedGroup(project.collapseKey)
  }, [])

  const toggleAllProjectsCollapsed = useCallback(
    (collapseAll: boolean) => {
      const next = new Set(useAppStore.getState().collapsedGroups)
      for (const project of projects) {
        if (collapseAll) {
          next.add(project.collapseKey)
        } else {
          next.delete(project.collapseKey)
        }
      }
      appStoreActions.setCollapsedGroups(next)
    },
    [projects]
  )

  const hideProject = useCallback((project: ClaudeSidebarProjectItem) => {
    if (project.kind !== 'repo') {
      return
    }
    void appStoreActions.updateRepo(project.id, { hiddenAt: Date.now() })
  }, [])

  const openProjectFolder = useCallback((project: ClaudeSidebarProjectItem) => {
    if (!project.path) {
      return
    }
    void window.api.shell.openPath(project.path, project.executionHostId)
  }, [])

  const activeProject = useMemo(() => {
    if (activeWorktree) {
      return projects.find((p) => p.id === activeWorktree.repoId) ?? projects[0] ?? null
    }
    if (activeWorktreeId?.startsWith('folder:')) {
      return projects.find((p) => p.id === activeWorktreeId) ?? projects[0] ?? null
    }
    return projects[0] ?? null
  }, [activeWorktree, activeWorktreeId, projects])

  return {
    projects,
    activeProject,
    collapsedGroups,
    historyLoading,
    refreshHistory,
    openChat,
    startNewChatInProject,
    closeLiveChat,
    deleteHistoryChat,
    toggleProjectCollapsed,
    toggleAllProjectsCollapsed,
    hideProject,
    openProjectFolder
  }
}
