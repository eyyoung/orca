import { useCallback, useMemo } from 'react'
import { hostBotsKey } from '../../bots/host-bots-read'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { homeNewBotComputers } from '../bots/home-bot-rows'
import { useSharedAgentRequests } from '../bots/MobileSharedAgentRequestRows'
import { useHomeNewGroup } from '../bots/use-home-new-group'
import type { MobileHomeData } from '../use-mobile-home-data'
import type { SessionsHostFilter } from './sessions-grouping-types'

export function useSessionsBotActions(
  args: Readonly<{
    data: MobileHomeData
    hostFilter: SessionsHostFilter
    active: boolean
  }>
) {
  const { data, hostFilter, active } = args
  const t = useMobileTranslation()

  const hostIds = useMemo(() => data.hostCatalog.map((host) => host.id), [data.hostCatalog])
  const sharedRequests = useSharedAgentRequests(hostIds)
  const preferredComputerKey = hostFilter
    ? hostBotsKey(hostFilter.pairedHostId, hostFilter.executionHostId)
    : undefined
  const clientOf = useCallback(
    (pairedHostId: string) =>
      data.allClients.find((entry) => entry.hostId === pairedHostId)?.client ?? null,
    [data.allClients]
  )
  const canCreateBot = useMemo(
    () => homeNewBotComputers(data.bots, t).some((computer) => computer.refusal === undefined),
    [data.bots, t]
  )
  const newGroup = useHomeNewGroup({
    hosts: data.sortedHosts,
    bots: data.bots,
    hostStates: data.hostStates,
    clientOf,
    router: data.router,
    preferredComputerKey,
    active
  })

  return { sharedRequests, preferredComputerKey, canCreateBot, newGroup }
}
