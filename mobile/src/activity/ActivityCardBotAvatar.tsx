import { Gauge } from 'lucide-react-native'
import { View } from 'react-native'
import type { AgentWorkingMode } from '../../../src/shared/agent-status/contracts/agent-status-types'
import { AgentSpinner } from '../agents/presentation/AgentSpinner'
import type { MobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { MobileBotAvatar } from '../bots/MobileBotAvatar'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { AgentDotState } from '../worktree/agent-lineage/agent-row-display'
import { activityCardRowStylesSheet } from './activity-card-row-styles'
import {
  activityBotAvatarBadgeFor,
  type ActivityInterventionReason
} from './activity-row-presentation'

/** 32x32 Bot Home avatar with corner status badge ringed in `colors.sheetGroup`. */
export function ActivityBotHomeAvatar({
  avatar,
  dotState,
  shownReason,
  stale,
  locallyCleared,
  workingMode
}: {
  avatar: MobileBotAvatarSource
  dotState: AgentDotState
  shownReason: ActivityInterventionReason
  stale: boolean
  locallyCleared: boolean
  workingMode?: AgentWorkingMode
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(activityCardRowStylesSheet)
  const badge = activityBotAvatarBadgeFor({ dotState, shownReason, stale, locallyCleared })
  return (
    <View style={styles.botAvatarWrap}>
      <MobileBotAvatar avatar={avatar} size={32} />
      {badge === 'usage-limit' ? (
        <View style={styles.botAvatarBadge}>
          <Gauge size={12} color={colors.statusAmber} />
        </View>
      ) : badge !== null ? (
        <View style={styles.botAvatarBadge}>
          <AgentSpinner status={badge} workingMode={workingMode} />
        </View>
      ) : null}
    </View>
  )
}
