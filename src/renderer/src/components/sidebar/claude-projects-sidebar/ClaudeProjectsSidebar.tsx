import React, { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/class-names'
import { appStoreActions } from '@/store/actions'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useClaudeProjectsSidebarData } from './use-claude-projects-sidebar-data'
import type { ClaudeSidebarChatItem, ClaudeSidebarProjectItem } from './claude-sidebar-types'

const INITIAL_CHATS_PER_PROJECT = 15

function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs || timestampMs <= 0) {
    return ''
  }
  const diffMs = Math.max(0, Date.now() - timestampMs)
  const diffMin = Math.floor(diffMs / 60_000)
  if (diffMin < 1) {
    return 'now'
  }
  if (diffMin < 60) {
    return `${diffMin}m`
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return `${diffHours}h`
  }
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) {
    return '1d'
  }
  if (diffDays < 7) {
    return `${diffDays}d`
  }
  const date = new Date(timestampMs)
  const now = new Date()
  const sameYear = date.getFullYear() === now.getFullYear()
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: '2-digit' })
  })
}

function ChatRow({
  chat,
  onOpen,
  onCloseLive,
  onDelete
}: {
  chat: ClaudeSidebarChatItem
  onOpen: (chat: ClaudeSidebarChatItem) => void
  onCloseLive: (chat: ClaudeSidebarChatItem) => void
  onDelete: (chat: ClaudeSidebarChatItem) => void
}): React.JSX.Element {
  const timeLabel = formatRelativeTime(chat.updatedAtMs)
  const session = chat.source.kind === 'history' ? chat.source.session : chat.source.session

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <button
          type="button"
          onClick={() => onOpen(chat)}
          className={cn(
            'group/chat flex w-full items-center gap-2 rounded-lg px-2.5 py-[6px] text-left transition-colors duration-100 select-none',
            chat.isActive
              ? 'bg-foreground/[0.09] text-foreground font-medium'
              : 'text-foreground/80 hover:bg-foreground/[0.045] hover:text-foreground'
          )}
          title={chat.title}
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center">
            {chat.liveStatus === 'working' ? (
              <span
                className="size-2 rounded-full bg-primary animate-pulse"
                aria-label="Agent working"
              />
            ) : chat.liveStatus === 'waiting' || chat.liveStatus === 'blocked' ? (
              <span
                className="size-2 rounded-full bg-amber-500"
                aria-label="Waiting for input"
              />
            ) : (
              <MessageSquare
                className={cn(
                  'size-3.5 transition-colors',
                  chat.isActive
                    ? 'text-foreground/75'
                    : 'text-muted-foreground/55 group-hover/chat:text-muted-foreground/80'
                )}
                strokeWidth={1.85}
              />
            )}
          </span>

          <span className="min-w-0 flex-1 truncate text-[13px] leading-[1.35]">{chat.title}</span>

          {timeLabel ? (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground/55 group-hover/chat:text-muted-foreground/80">
              {timeLabel}
            </span>
          ) : null}
        </button>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ContextMenuItem onSelect={() => onOpen(chat)}>
          <MessageSquare className="mr-2 size-3.5" />
          Open chat
        </ContextMenuItem>
        {chat.source.kind === 'live-tab' ? (
          <ContextMenuItem onSelect={() => onCloseLive(chat)}>
            <X className="mr-2 size-3.5" />
            Close tab
          </ContextMenuItem>
        ) : null}
        {session?.sessionId ? (
          <ContextMenuItem
            onSelect={() => {
              void window.api.ui.writeClipboardText(session.sessionId)
              toast.success('Session ID copied')
            }}
          >
            <Copy className="mr-2 size-3.5" />
            Copy session ID
          </ContextMenuItem>
        ) : null}
        {session ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => onDelete(chat)}
            >
              <Trash2 className="mr-2 size-3.5" />
              Delete chat
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

function ProjectSection({
  project,
  collapsed,
  isFiltering,
  allCollapsed,
  onToggleCollapse,
  onToggleAllCollapsed,
  onNewChat,
  onOpenChat,
  onCloseLiveChat,
  onDeleteChat,
  onOpenFolder,
  onHideProject
}: {
  project: ClaudeSidebarProjectItem
  collapsed: boolean
  isFiltering: boolean
  allCollapsed: boolean
  onToggleCollapse: (project: ClaudeSidebarProjectItem) => void
  onToggleAllCollapsed: (collapseAll: boolean) => void
  onNewChat: (project: ClaudeSidebarProjectItem) => void
  onOpenChat: (chat: ClaudeSidebarChatItem) => void
  onCloseLiveChat: (chat: ClaudeSidebarChatItem) => void
  onDeleteChat: (chat: ClaudeSidebarChatItem) => void
  onOpenFolder: (project: ClaudeSidebarProjectItem) => void
  onHideProject: (project: ClaudeSidebarProjectItem) => void
}): React.JSX.Element {
  const [expandedAllChats, setExpandedAllChats] = useState(false)
  const effectiveCollapsed = isFiltering ? false : collapsed
  const showAll = isFiltering || expandedAllChats
  const visibleChats = showAll ? project.chats : project.chats.slice(0, INITIAL_CHATS_PER_PROJECT)
  const hiddenCount = Math.max(0, project.chats.length - visibleChats.length)

  return (
    <div className="mb-1">
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className="group/project flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-foreground/[0.045] transition-colors duration-100 select-none"
          >
            <button
              type="button"
              onClick={() => onToggleCollapse(project)}
              className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
              aria-expanded={!effectiveCollapsed}
            >
              {effectiveCollapsed ? (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/70" />
              ) : (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground/70" />
              )}
              {effectiveCollapsed ? (
                <Folder
                  className="size-3.5 shrink-0 text-muted-foreground/80"
                  strokeWidth={1.9}
                />
              ) : (
                <FolderOpen
                  className="size-3.5 shrink-0 text-muted-foreground/80"
                  strokeWidth={1.9}
                />
              )}
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground/90">
                {project.displayName}
              </span>
              {effectiveCollapsed && project.liveWorkingCount > 0 ? (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-primary animate-pulse"
                  aria-label="Active agent in project"
                />
              ) : null}
              {effectiveCollapsed && project.chats.length > 0 ? (
                <span className="shrink-0 pr-0.5 text-[11px] tabular-nums text-muted-foreground/60">
                  {project.chats.length}
                </span>
              ) : null}
            </button>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onNewChat(project)
                  }}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-foreground/[0.08] hover:text-foreground group-hover/project:opacity-100 focus-visible:opacity-100"
                  aria-label={`New chat in ${project.displayName}`}
                >
                  <Plus className="size-3.5" strokeWidth={2.2} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={6}>
                New chat in {project.displayName}
              </TooltipContent>
            </Tooltip>
          </div>
        </ContextMenuTrigger>

        <ContextMenuContent className="w-48">
          <ContextMenuItem onSelect={() => onNewChat(project)}>
            <MessageSquarePlus className="mr-2 size-3.5" />
            New chat
          </ContextMenuItem>
          {project.path ? (
            <ContextMenuItem onSelect={() => onOpenFolder(project)}>
              <FolderOpen className="mr-2 size-3.5" />
              Open folder
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => onToggleAllCollapsed(!allCollapsed)}>
            {allCollapsed ? (
              <ChevronDown className="mr-2 size-3.5" />
            ) : (
              <ChevronRight className="mr-2 size-3.5" />
            )}
            {allCollapsed ? 'Expand all projects' : 'Collapse all projects'}
          </ContextMenuItem>
          {project.kind === 'repo' ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onHideProject(project)}>
                <EyeOff className="mr-2 size-3.5" />
                Hide project
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>

      {!effectiveCollapsed ? (
        <div className="mt-0.5 space-y-[1px] pl-3">
          {visibleChats.length === 0 ? (
            <button
              type="button"
              onClick={() => onNewChat(project)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-muted-foreground/65 hover:bg-foreground/[0.04] hover:text-muted-foreground transition-colors"
            >
              <Plus className="size-3 shrink-0" />
              <span>Start a chat</span>
            </button>
          ) : (
            <>
              {visibleChats.map((chat) => (
                <ChatRow
                  key={chat.id}
                  chat={chat}
                  onOpen={onOpenChat}
                  onCloseLive={onCloseLiveChat}
                  onDelete={onDeleteChat}
                />
              ))}
              {hiddenCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setExpandedAllChats(true)}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-left text-[11.5px] text-muted-foreground/75 hover:bg-foreground/[0.04] hover:text-foreground transition-colors"
                >
                  <span>
                    Show {hiddenCount} more {hiddenCount === 1 ? 'chat' : 'chats'}
                  </span>
                </button>
              ) : expandedAllChats && project.chats.length > INITIAL_CHATS_PER_PROJECT ? (
                <button
                  type="button"
                  onClick={() => setExpandedAllChats(false)}
                  className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1 text-left text-[11.5px] text-muted-foreground/75 hover:bg-foreground/[0.04] hover:text-foreground transition-colors"
                >
                  <span>Show fewer</span>
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

export function ClaudeProjectsSidebar({
  onChatSelected
}: {
  onChatSelected?: () => void
}): React.JSX.Element {
  const {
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
  } = useClaudeProjectsSidebarData()

  const [query, setQuery] = useState('')
  const trimmedQuery = query.trim().toLowerCase()
  const isFiltering = trimmedQuery.length > 0

  const filteredProjects = useMemo(() => {
    if (!isFiltering) {
      return projects
    }
    const result: ClaudeSidebarProjectItem[] = []
    for (const project of projects) {
      const projectMatches = project.displayName.toLowerCase().includes(trimmedQuery)
      const matchingChats = projectMatches
        ? project.chats
        : project.chats.filter((chat) => chat.title.toLowerCase().includes(trimmedQuery))
      if (projectMatches || matchingChats.length > 0) {
        result.push({
          ...project,
          chats: matchingChats
        })
      }
    }
    return result
  }, [isFiltering, projects, trimmedQuery])

  const allCollapsed = useMemo(
    () => projects.length > 0 && projects.every((p) => collapsedGroups.has(p.collapseKey)),
    [collapsedGroups, projects]
  )

  const handleOpenChat = (chat: ClaudeSidebarChatItem) => {
    void openChat(chat, onChatSelected)
  }

  const handleStartNewChat = (project: ClaudeSidebarProjectItem) => {
    void startNewChatInProject(project, onChatSelected)
  }

  const handleDeleteChat = (chat: ClaudeSidebarChatItem) => {
    void deleteHistoryChat(chat)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Claude-Desktop-inspired top action bar: + New chat + instant search */}
      <div className="shrink-0 space-y-1.5 px-2.5 pt-1 pb-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!activeProject}
            onClick={() => {
              if (activeProject) {
                handleStartNewChat(activeProject)
              }
            }}
            className={cn(
              'flex flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors duration-100 select-none',
              'bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.11] active:bg-foreground/[0.14]',
              'disabled:pointer-events-none disabled:opacity-45'
            )}
            title={activeProject ? `New chat in ${activeProject.displayName}` : 'Add a project first'}
          >
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Plus className="size-3.5" strokeWidth={2.4} />
            </span>
            <span className="truncate">New chat</span>
          </button>

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={() => void refreshHistory({ force: true, background: false })}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground transition-colors"
                aria-label="Refresh chats"
              >
                {historyLoading ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              Refresh chat history
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground/65" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects & chats..."
            className="h-7 w-full rounded-lg border border-transparent bg-foreground/[0.04] pl-8 pr-7 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus:border-sidebar-border focus:bg-background/60 focus:outline-none transition-colors"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1.5 flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Collapsible projects with flattened unarchived chats */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {filteredProjects.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
            {isFiltering ? (
              <p className="text-[12px] text-muted-foreground">
                No projects or chats matching &ldquo;{query.trim()}&rdquo;
              </p>
            ) : (
              <>
                <p className="mb-3 text-[12.5px] text-muted-foreground">
                  No projects yet. Add a folder to start chatting.
                </p>
                <button
                  type="button"
                  onClick={() => appStoreActions.openModal('add-repo')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-foreground/[0.08] px-3 py-1.5 text-[12px] font-medium text-foreground hover:bg-foreground/[0.13] transition-colors"
                >
                  <FolderPlus className="size-3.5" />
                  Add project
                </button>
              </>
            )}
          </div>
        ) : (
          filteredProjects.map((project) => (
            <ProjectSection
              key={project.id}
              project={project}
              collapsed={collapsedGroups.has(project.collapseKey)}
              isFiltering={isFiltering}
              allCollapsed={allCollapsed}
              onToggleCollapse={toggleProjectCollapsed}
              onToggleAllCollapsed={toggleAllProjectsCollapsed}
              onNewChat={handleStartNewChat}
              onOpenChat={handleOpenChat}
              onCloseLiveChat={closeLiveChat}
              onDeleteChat={handleDeleteChat}
              onOpenFolder={openProjectFolder}
              onHideProject={hideProject}
            />
          ))
        )}
      </div>
    </div>
  )
}
