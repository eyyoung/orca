import type React from 'react'
import { ArchiveRestore, ChevronDown, FolderOpen, PanelsTopLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { AiVaultGroup } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { AiVaultSortMenu } from '../scope/ai-vault-sort-options'

/** Left-hand label while searching: how many hits the list is showing. */
export function aiVaultResultCountLabel(count: number, t: Translate = translate): string {
  return t('sessionSearch.panel.resultCount', '{{count}} results', {
    count,
    defaultValue_one: '{{count}} result'
  })
}

/** Left-hand label while browsing: the count, and how much of the scan filters hid. */
export function aiVaultSessionCountLabel(
  shown: number,
  loaded: number,
  t: Translate = translate
): string {
  if (shown !== loaded) {
    return t('sessionSearch.panel.sessionsShownOfLoaded', '{{shown}} of {{count}} sessions', {
      shown,
      count: loaded,
      defaultValue_one: '{{shown}} of {{count}} session'
    })
  }
  return t('sessionSearch.panel.sessionCount', '{{count}} sessions', {
    count: shown,
    defaultValue_one: '{{count}} session'
  })
}

/** Toggle between ungrouped flat recency order and project grouping. */
export function toggleAiVaultFlatGroup(group: AiVaultGroup): AiVaultGroup {
  return group === 'none' ? 'project' : 'none'
}

function VaultListGroupToggle({
  group,
  onGroupChange
}: {
  group: AiVaultGroup
  onGroupChange: (group: AiVaultGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const grouped = group !== 'none'
  const label = grouped
    ? t('auto.components.right.sidebar.AiVaultPanelControls.showFlatList', 'Show flat list')
    : t('auto.components.right.sidebar.AiVaultPanelControls.groupByProject', 'Group by project')
  const Icon = group === 'folder' ? FolderOpen : group === 'agent' ? ArchiveRestore : PanelsTopLeft

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="muted-field-icon"
          size="icon-xs"
          aria-label={label}
          aria-pressed={grouped}
          onClick={() => onGroupChange(toggleAiVaultFlatGroup(group))}
        >
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** Report the visible count, optional flat/group toggle, and current sort together. */
export function AiVaultSessionListBar<Value extends string>({
  label,
  value,
  menu,
  onChange,
  group,
  onGroupChange
}: {
  label: string
  value: Value
  menu: AiVaultSortMenu<Value>
  onChange: (value: Value) => void
  group?: AiVaultGroup
  onGroupChange?: (group: AiVaultGroup) => void
}): React.JSX.Element {
  const selected = menu.options.find((option) => option.value === value)
  return (
    <div className="flex h-8 shrink-0 items-center gap-1 border-y border-sidebar-border bg-sidebar-accent/60 pl-3 pr-1.5">
      <span className="min-w-0 flex-1 truncate text-xs font-semibold tabular-nums text-foreground">
        {label}
      </span>
      {group !== undefined && onGroupChange ? (
        <VaultListGroupToggle group={group} onGroupChange={onGroupChange} />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            aria-label={menu.ariaLabel(selected?.label ?? '')}
          >
            {selected?.label}
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-0">
          <DropdownMenuRadioGroup
            value={value}
            // Radix hands back a bare string; the option list is what narrows it.
            onValueChange={(next) => {
              const picked = menu.options.find((option) => option.value === next)
              if (picked) {
                onChange(picked.value)
              }
            }}
          >
            {menu.options.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
