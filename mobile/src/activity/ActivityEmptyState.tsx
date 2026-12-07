import { SquareTerminal } from 'lucide-react-native'
import { MobileStateView } from '../components/feedback/MobileStateView'
import { MobileHomeTabEmpty } from '../home/tabs/MobileHomeTabEmpty'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { ActivityStatusFilter } from './activity-command-model'

export function ActivityEmptyState(props: {
  query: string
  statusFilter: ActivityStatusFilter
  anyLive: boolean
  awaitingDesktop: boolean
}) {
  const t = useMobileTranslation()
  const trimmed = props.query.trim()
  if (trimmed) {
    return (
      <MobileHomeTabEmpty
        icon={SquareTerminal}
        title={t('agents.list.noMatches', 'No agents match “{{query}}”', { query: trimmed })}
      />
    )
  }
  if (props.statusFilter !== 'all') {
    return (
      <MobileHomeTabEmpty
        icon={SquareTerminal}
        title={t('activity.empty.filteredTitle', 'Nothing here')}
        message={t('activity.empty.filteredBody', 'No sessions match this status right now.')}
      />
    )
  }
  if (!props.anyLive) {
    return props.awaitingDesktop ? (
      <MobileStateView loading title={t('agents.list.loading', 'Loading agents…')} />
    ) : (
      <MobileHomeTabEmpty
        icon={SquareTerminal}
        title={t('agents.list.noComputerTitle', 'No computer connected')}
        message={t('agents.list.noComputerBody', 'Agents show up here once a computer connects.')}
      />
    )
  }
  return (
    <MobileHomeTabEmpty
      icon={SquareTerminal}
      title={t('agents.list.emptyTitle', 'No agents running')}
      message={t('agents.list.emptyBody', 'Start an agent in any workspace and it shows up here.')}
    />
  )
}
