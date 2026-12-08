import { Gauge } from 'lucide-react-native'
import { View } from 'react-native'
import type { AgentWorkingMode } from '../../../src/shared/agent-status/contracts/agent-status-types'
import { AgentSpinner } from '../agents/presentation/AgentSpinner'
import type { MobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { MobileBotAvatar } from '../bots/MobileBotAvatar'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import { activityCardAvatarBadgeFor } from './activity-card-leading'
import { activityCardRowStylesSheet } from './activity-card-row-styles'
import type { ActivityInterventionReason } from './activity-row-presentation'

type ActivityCardStatusBadgeProps = Readonly<{
  dotState: AgentDotState
  shownReason: ActivityInterventionReason
  stale: boolean
  locallyCleared: boolean
  workingMode?: AgentWorkingMode
  surface: string
}>

function ActivityCardStatusBadge({
  dotState,
  shownReason,
  stale,
  locallyCleared,
  workingMode,
  surface
}: ActivityCardStatusBadgeProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(activityCardRowStylesSheet)
  const badge = activityCardAvatarBadgeFor({ dotState, shownReason, stale, locallyCleared })
  if (badge === null) {
    return null
  }
  return (
    <View style={[styles.avatarBadge, { backgroundColor: surface }]}>
      {badge === 'usage-limit' ? (
        <Gauge size={12} color={colors.statusAmber} />
      ) : (
        <AgentSpinner status={badge} workingMode={workingMode} />
      )}
    </View>
  )
}

export type ActivityCardLeadingAvatarProps = Readonly<{
  kind: 'bot' | 'agent'
  botAvatar: MobileBotAvatarSource | null
  agentIconId: string
  slotSize: 32 | 24
  agentIconSize: 18 | 14
  dotState: AgentDotState
  shownReason: ActivityInterventionReason
  stale: boolean
  locallyCleared: boolean
  workingMode?: AgentWorkingMode
  surface?: string
}>

/** Unified leading slot (Bot avatar or rounded CLI icon plate) with a shared corner status badge. */
export function ActivityCardLeadingAvatar({
  kind,
  botAvatar,
  agentIconId,
  slotSize,
  agentIconSize,
  dotState,
  shownReason,
  stale,
  locallyCleared,
  workingMode,
  surface
}: ActivityCardLeadingAvatarProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(activityCardRowStylesSheet)
  const badgeSurface = surface ?? colors.sheetGroup
  const wrapStyle = slotSize === 24 ? styles.leadingAvatarWrapCompact : styles.leadingAvatarWrap

  return (
    <View style={wrapStyle}>
      {kind === 'bot' && botAvatar ? (
        <MobileBotAvatar avatar={botAvatar} size={slotSize} />
      ) : (
        <View style={[styles.agentAvatarTile, { borderRadius: slotSize / 4 }]}>
          <MobileAgentIcon agentId={agentIconId} size={agentIconSize} />
        </View>
      )}
      <ActivityCardStatusBadge
        dotState={dotState}
        shownReason={shownReason}
        stale={stale}
        locallyCleared={locallyCleared}
        workingMode={workingMode}
        surface={badgeSurface}
      />
    </View>
  )
}
