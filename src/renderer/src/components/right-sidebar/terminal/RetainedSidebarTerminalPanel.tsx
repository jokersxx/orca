import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Plus, RotateCw, TerminalSquare, X } from 'lucide-react'
import type { ITheme, Terminal } from '@xterm/xterm'
import { TerminalKittyKeyboardModeTracker } from '../../../../../shared/terminal/protocol/input-modes/terminal-kitty-keyboard-mode-tracker'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { selectRightSidebarOwnerWorktreeId } from '@/lib/workspace/creation/worktree-creation-surface'
import { useEffectiveMacOptionAsAlt } from '@/lib/keyboard-layout/use-effective-mac-option-as-alt'
import { composeActiveTerminalTheme } from '@/components/terminal-pane/appearance/terminal-appearance'
import {
  resolveAppearanceMinimumContrastRatio,
  resolveEffectiveTerminalAppearance,
  terminalSettingsUnderForcedColors,
  type EffectiveTerminalAppearance
} from '@/lib/terminal/appearance/terminal-theme'
import { useForcedColorsPalette } from '@/hooks/theme/use-forced-colors-palette'
import type { ForcedColorsPalette } from '@/lib/terminal/appearance/forced-colors-terminal-theme'
import { useSystemPrefersDark } from '@/hooks/theme/use-system-prefers-dark'
import { syncPreviewTerminalLigatures } from '@/components/standalone-terminal/rendering/preview-terminal-ligatures'
import {
  buildPreviewAppearanceOptions,
  buildPreviewTerminalOptions
} from '@/components/standalone-terminal/rendering/preview-terminal-options'
import { openStandaloneTerminal } from '@/components/standalone-terminal/open-standalone-terminal'
import { usePluginFontLoadKey } from '@/store/plugins/appearance/plugin-fonts'
import { ensurePtyDispatcher } from '@/components/terminal-pane/pty-transport/delivery/pty-dispatcher'
import {
  ptyDataHandlers,
  ptyExitHandlers,
  ptyReplayHandlers
} from '@/components/terminal-pane/pty-transport/shutdown/pty-shutdown-data-suspension'
import {
  clearPreHandlerPtyState,
  drainPreHandlerPtyData,
  drainPreHandlerPtyExit
} from '@/components/terminal-pane/pty-transport/delivery/pty-pre-handler-buffer'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

const SCROLLBACK_ROWS = 5_000

type SidebarTerminalThemeColors = {
  theme: ITheme | null
  appearance: Pick<EffectiveTerminalAppearance, 'mode' | 'forcedColors'>
  minimumContrastRatio: number
}

function resolveThemeColors(
  settings: GlobalSettings | null,
  systemPrefersDark: boolean,
  forcedColors: ForcedColorsPalette | null
): SidebarTerminalThemeColors {
  if (!settings) {
    const appearance = { mode: 'dark', forcedColors: false } as const
    return {
      theme: null,
      appearance,
      minimumContrastRatio: resolveAppearanceMinimumContrastRatio(appearance, undefined, undefined)
    }
  }
  const appearance = resolveEffectiveTerminalAppearance(settings, systemPrefersDark, forcedColors)
  const theme = composeActiveTerminalTheme(
    appearance.theme,
    terminalSettingsUnderForcedColors(settings, appearance)
  )
  return {
    theme,
    appearance,
    minimumContrastRatio: resolveAppearanceMinimumContrastRatio(
      appearance,
      theme?.background,
      settings.terminalMinimumContrastRatio
    )
  }
}

type SidebarShellInstance = {
  id: string
  workspaceKey: string
  label: string
  cwd?: string
  worktreeId?: string
  connectionId?: string | null
  generation: number
}

function SidebarTerminalInstanceView({
  instance,
  hidden,
  onExited
}: {
  instance: SidebarShellInstance
  hidden: boolean
  onExited: (instanceId: string, exitCode: number | null) => void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const settings = useAppStore((s) => s.settings)
  const terminalFontLoadKey = usePluginFontLoadKey(settings?.terminalFontFamily)
  const systemPrefersDark = useSystemPrefersDark()
  const forcedColors = useForcedColorsPalette()
  const macOptionAsAlt = useEffectiveMacOptionAsAlt(settings?.terminalMacOptionAsAlt)

  const settingsRef = useRef(settings)
  const systemPrefersDarkRef = useRef(systemPrefersDark)
  const forcedColorsRef = useRef(forcedColors)
  const macOptionAsAltRef = useRef(macOptionAsAlt)
  const onExitedRef = useRef(onExited)

  useLayoutEffect(() => {
    settingsRef.current = settings
    systemPrefersDarkRef.current = systemPrefersDark
    forcedColorsRef.current = forcedColors
    macOptionAsAltRef.current = macOptionAsAlt
    onExitedRef.current = onExited
  }, [settings, systemPrefersDark, forcedColors, macOptionAsAlt, onExited])

  useEffect(() => {
    const container = containerRef.current
    if (!container || !window.api?.pty) {
      return
    }

    ensurePtyDispatcher()

    const mountSettings = settingsRef.current
    const { theme, appearance } = resolveThemeColors(
      mountSettings,
      systemPrefersDarkRef.current,
      forcedColorsRef.current
    )
    const kittyKeyboardModes = new TerminalKittyKeyboardModeTracker({ kittyKeyboard: true })
    let ptyId: string | null = null
    let disposed = false

    const standalone = openStandaloneTerminal({
      container,
      options: buildPreviewTerminalOptions({
        settings: mountSettings,
        terminalInput: null,
        macOptionIsMeta: macOptionAsAltRef.current === 'true',
        theme,
        appearance,
        cols: 80,
        rows: 24,
        scrollback: SCROLLBACK_ROWS
      }),
      kittyKeyboardModes,
      sessionKey: `sidebar-terminal:${instance.id}:${instance.generation}`,
      sendInput: (data) => {
        if (!ptyId) {
          return false
        }
        window.api.pty.write(ptyId, data, 'driving')
        return true
      },
      answersQueries: true,
      getSettings: () => settingsRef.current,
      getMacOptionAsAlt: () => macOptionAsAltRef.current,
      getTerminalInput: () => null
    })

    if (!standalone) {
      return
    }

    const { terminal } = standalone
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminalRef.current = terminal
    fitRef.current = fit

    if (container.offsetWidth > 0 && container.offsetHeight > 0) {
      fit.fit()
    }

    const cols = Math.max(20, terminal.cols || 80)
    const rows = Math.max(6, terminal.rows || 24)

    const writeChunk = (id: string, data: string) => {
      standalone.write(data, {
        live: true,
        onDone: () => {
          if (!disposed) {
            window.api.pty.ackData?.(id, data.length)
          }
        }
      })
    }

    void window.api.pty
      .spawn({
        cols,
        rows,
        cwd: instance.cwd,
        worktreeId: instance.worktreeId,
        connectionId: instance.connectionId ?? undefined,
        terminalKittyKeyboardProtocol: true
      })
      .then((result) => {
        if (disposed) {
          void window.api.pty.kill(result.id).catch(() => {})
          return
        }
        const id = result.id
        ptyId = id

        ptyDataHandlers.set(id, (data) => {
          if (!disposed) {
            writeChunk(id, data)
          }
        })
        ptyReplayHandlers.set(id, (data) => {
          if (!disposed) {
            writeChunk(id, data)
          }
        })
        ptyExitHandlers.set(id, (code) => {
          if (!disposed) {
            ptyId = null
            onExitedRef.current(instance.id, code)
          }
        })

        if (result.replay) {
          writeChunk(id, result.replay)
        }
        drainPreHandlerPtyData(id, (data) => {
          if (!disposed) {
            writeChunk(id, data)
          }
        })
        drainPreHandlerPtyExit(
          id,
          (code) => {
            if (!disposed) {
              ptyId = null
              onExitedRef.current(instance.id, code)
            }
          },
          result.incarnationId
        )

        if (!ptyId) {
          return
        }

        if (container.offsetWidth > 0 && container.offsetHeight > 0) {
          fit.fit()
          window.api.pty.resize(id, terminal.cols, terminal.rows)
        }
        terminal.focus()
      })
      .catch((error: unknown) => {
        if (!disposed) {
          const message = error instanceof Error ? error.message : String(error)
          terminal.writeln(`\r\n[Failed to start terminal: ${message}]`)
          onExitedRef.current(instance.id, 1)
        }
      })

    const resizeListener = terminal.onResize(({ cols: nextCols, rows: nextRows }) => {
      if (ptyId) {
        window.api.pty.resize(ptyId, nextCols, nextRows)
      }
    })

    const observer = new ResizeObserver(() => {
      if (container.offsetWidth > 0 && container.offsetHeight > 0) {
        fit.fit()
      }
    })
    observer.observe(container)

    return () => {
      disposed = true
      observer.disconnect()
      resizeListener.dispose()
      if (ptyId) {
        const idToClean = ptyId
        ptyId = null
        ptyDataHandlers.delete(idToClean)
        ptyReplayHandlers.delete(idToClean)
        ptyExitHandlers.delete(idToClean)
        clearPreHandlerPtyState(idToClean)
        void window.api.pty.kill(idToClean).catch(() => {})
      }
      standalone.dispose()
      terminalRef.current = null
      fitRef.current = null
    }
  }, [instance.connectionId, instance.cwd, instance.generation, instance.id, instance.worktreeId])

  useEffect(() => {
    const terminal = terminalRef.current
    if (!terminal) {
      return
    }
    const { theme, appearance, minimumContrastRatio } = resolveThemeColors(
      settings,
      systemPrefersDark,
      forcedColors
    )
    Object.assign(terminal.options, {
      ...buildPreviewAppearanceOptions(
        settings,
        macOptionAsAlt === 'true',
        appearance.forcedColors
      ),
      theme: theme ?? undefined,
      minimumContrastRatio
    })
    syncPreviewTerminalLigatures(terminal, settings)
    const container = containerRef.current
    if (!hidden && container && container.offsetWidth > 0 && container.offsetHeight > 0) {
      fitRef.current?.fit()
    }
  }, [settings, terminalFontLoadKey, systemPrefersDark, forcedColors, macOptionAsAlt, hidden])

  useEffect(() => {
    if (!hidden) {
      const frame = requestAnimationFrame(() => {
        const container = containerRef.current
        if (container && container.offsetWidth > 0 && container.offsetHeight > 0) {
          fitRef.current?.fit()
        }
        terminalRef.current?.focus()
      })
      return () => cancelAnimationFrame(frame)
    }
    return undefined
  }, [hidden])

  const { theme: backgroundTheme, appearance: backgroundAppearance } = resolveThemeColors(
    settings,
    systemPrefersDark,
    forcedColors
  )
  const themeBackground = backgroundTheme?.background
  const translucent =
    !backgroundAppearance.forcedColors &&
    settings?.terminalBackgroundOpacity !== undefined &&
    settings.terminalBackgroundOpacity < 1
  const background = translucent ? undefined : themeBackground

  return (
    <div
      ref={containerRef}
      className={cn('size-full min-h-0 overflow-hidden px-2 py-1.5', hidden && 'hidden')}
      style={background ? { backgroundColor: background } : undefined}
    />
  )
}

let nextShellCounter = 1

export function RetainedSidebarTerminalPanel({
  shown
}: {
  shown: boolean
}): React.JSX.Element | null {
  const activeWorktreeId = useAppStore(selectRightSidebarOwnerWorktreeId)
  const activeWorktree = useAppStore((s) =>
    activeWorktreeId ? (s.getKnownWorktreeById(activeWorktreeId) ?? null) : null
  )
  const activeRepo = useRepoById(activeWorktree?.repoId ?? null)
  const activeFolderWorkspace = useAppStore((s) => {
    if (!activeWorktreeId?.startsWith('folder:')) {
      return null
    }
    const id = activeWorktreeId.slice('folder:'.length)
    return s.folderWorkspaces?.find((fw) => fw.id === id) ?? null
  })

  const workspaceKey = activeRepo?.id ?? activeWorktreeId ?? 'global'
  const workspaceLabel =
    activeRepo?.displayName ?? activeFolderWorkspace?.name ?? activeWorktree?.displayName ?? 'Terminal'
  const resolvedCwd =
    activeWorktree?.path ?? activeRepo?.path ?? activeFolderWorkspace?.folderPath ?? undefined
  const resolvedConnectionId =
    activeRepo?.connectionId ?? activeFolderWorkspace?.connectionId ?? null

  const [shells, setShells] = useState<SidebarShellInstance[]>([])
  const [activeShellIdByWorkspace, setActiveShellIdByWorkspace] = useState<Record<string, string>>(
    {}
  )
  const [exitedById, setExitedById] = useState<Record<string, number | null>>({})

  const createShellForCurrentWorkspace = useCallback(() => {
    const id = `sidebar-shell-${nextShellCounter++}`
    setShells((prev) => {
      const sameWorkspaceCount = prev.filter((s) => s.workspaceKey === workspaceKey).length
      const next: SidebarShellInstance = {
        id,
        workspaceKey,
        label: sameWorkspaceCount === 0 ? 'Shell' : `Shell ${sameWorkspaceCount + 1}`,
        cwd: resolvedCwd,
        worktreeId: activeWorktreeId ?? undefined,
        connectionId: resolvedConnectionId,
        generation: 1
      }
      return [...prev, next]
    })
    setActiveShellIdByWorkspace((prev) => ({ ...prev, [workspaceKey]: id }))
  }, [activeWorktreeId, resolvedConnectionId, resolvedCwd, workspaceKey])

  // Lazily spawn the first shell for the active project the first time the panel is shown.
  useEffect(() => {
    if (!shown) {
      return
    }
    const hasForWorkspace = shells.some((s) => s.workspaceKey === workspaceKey)
    if (!hasForWorkspace) {
      createShellForCurrentWorkspace()
    }
  }, [createShellForCurrentWorkspace, shells, shown, workspaceKey])

  const workspaceShells = useMemo(
    () => shells.filter((s) => s.workspaceKey === workspaceKey),
    [shells, workspaceKey]
  )

  const activeShellId = useMemo(() => {
    const chosen = activeShellIdByWorkspace[workspaceKey]
    if (chosen && workspaceShells.some((s) => s.id === chosen)) {
      return chosen
    }
    return workspaceShells[0]?.id ?? null
  }, [activeShellIdByWorkspace, workspaceKey, workspaceShells])

  const handleExited = useCallback((instanceId: string, exitCode: number | null) => {
    setExitedById((prev) => ({ ...prev, [instanceId]: exitCode }))
  }, [])

  const handleRestartShell = useCallback((instanceId: string) => {
    setExitedById((prev) => {
      const next = { ...prev }
      delete next[instanceId]
      return next
    })
    setShells((prev) =>
      prev.map((s) => (s.id === instanceId ? { ...s, generation: s.generation + 1 } : s))
    )
  }, [])

  const handleCloseShell = useCallback((instanceId: string) => {
    setShells((prev) => prev.filter((s) => s.id !== instanceId))
    setExitedById((prev) => {
      const next = { ...prev }
      delete next[instanceId]
      return next
    })
  }, [])

  if (shells.length === 0 && !shown) {
    return null
  }

  const activeShellExited = activeShellId !== null && activeShellId in exitedById

  return (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden',
        !shown && 'hidden'
      )}
      data-right-sidebar-terminal=""
    >
      {/* Compact terminal header bar */}
      <div className="flex h-8 shrink-0 items-center justify-between gap-1.5 border-b border-sidebar-border px-2.5 text-[11.5px]">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          <TerminalSquare className="size-3.5 shrink-0 text-muted-foreground" />
          {workspaceShells.length <= 1 ? (
            <span className="truncate font-medium text-foreground/90" title={resolvedCwd}>
              {workspaceLabel}
            </span>
          ) : (
            <div className="flex items-center gap-1">
              {workspaceShells.map((shell) => {
                const isSelected = shell.id === activeShellId
                return (
                  <div
                    key={shell.id}
                    className={cn(
                      'group/tab flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors',
                      isSelected
                        ? 'bg-foreground/[0.09] text-foreground font-medium'
                        : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setActiveShellIdByWorkspace((prev) => ({
                          ...prev,
                          [workspaceKey]: shell.id
                        }))
                      }
                      className="truncate"
                    >
                      {shell.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCloseShell(shell.id)}
                      className="opacity-60 hover:opacity-100"
                      aria-label={`Close ${shell.label}`}
                    >
                      <X className="size-2.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {activeShellId && activeShellExited ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => handleRestartShell(activeShellId)}
                  className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground transition-colors"
                  aria-label="Restart terminal"
                >
                  <RotateCw className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                Restart terminal
              </TooltipContent>
            </Tooltip>
          ) : null}

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={createShellForCurrentWorkspace}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground transition-colors"
                aria-label="New terminal"
              >
                <Plus className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              New terminal in {workspaceLabel}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Retained xterm panes — stay alive across Cmd+J open/close and tab switches */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {shells.map((shell) => (
          <SidebarTerminalInstanceView
            key={`${shell.id}:${shell.generation}`}
            instance={shell}
            hidden={!shown || shell.id !== activeShellId}
            onExited={handleExited}
          />
        ))}
      </div>
    </div>
  )
}
