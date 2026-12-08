import { StyleSheet } from 'react-native'
import { radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet } from '../theme/themed-styles'

export const activityCardRowStylesSheet = themedStyleSheet((colors) => ({
  cardShell: {
    marginHorizontal: spacing.lg,
    backgroundColor: colors.sheetGroup,
    overflow: 'hidden'
  },
  cardFirst: {
    borderTopLeftRadius: radii.surface,
    borderTopRightRadius: radii.surface
  },
  cardLast: {
    borderBottomLeftRadius: radii.surface,
    borderBottomRightRadius: radii.surface
  },
  cardSeparated: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator
  },
  row: {
    backgroundColor: colors.sheetGroup,
    paddingLeft: spacing.md,
    paddingRight: spacing.md,
    paddingVertical: 10
  },
  rowPressed: {
    backgroundColor: colors.translucentFill
  },
  accentBar: {
    position: 'absolute',
    left: 3,
    top: 9,
    bottom: 9,
    width: 3,
    borderRadius: radii.pill
  },
  cardContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    minWidth: 0
  },
  leadingAvatarWrap: {
    position: 'relative',
    width: 32,
    height: 32,
    marginTop: 2,
    flexShrink: 0
  },
  leadingAvatarWrapCompact: {
    position: 'relative',
    width: 24,
    height: 24,
    marginTop: 2,
    flexShrink: 0
  },
  // sheetSurface (#f5f5f5 light / #171717 dark) lifts off sheetGroup in both themes and keeps CLI marks high-contrast.
  agentAvatarTile: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.sheetSurface,
    borderWidth: 1,
    borderColor: colors.composerBorder,
    overflow: 'hidden'
  },
  avatarBadge: {
    position: 'absolute',
    right: -5,
    bottom: -5,
    borderRadius: 12,
    backgroundColor: colors.sheetGroup,
    padding: 1
  },
  cardBody: {
    flex: 1,
    gap: 4,
    minWidth: 0
  },
  dimmed: {
    opacity: 0.52
  },
  line1: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0
  },
  reasonPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.mark,
    flexShrink: 0
  },
  reasonPillText: {
    ...type.badge
  },
  title: {
    ...type.rowTitle,
    flex: 1,
    minWidth: 0,
    fontWeight: '500',
    color: colors.textPrimary
  },
  titleUnread: {
    fontWeight: '600'
  },
  line1Trailing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0
  },
  time: {
    ...type.meta,
    color: colors.textMuted
  },
  preview: {
    ...type.rowSubtitle,
    color: colors.textSecondary
  },
  previewAttention: {
    color: colors.textPrimary
  },
  line3: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minWidth: 0
  },
  workerBotBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 1,
    minWidth: 44,
    maxWidth: 124
  },
  metaBotName: {
    ...type.meta,
    color: colors.textPrimary,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 36,
    maxWidth: 124
  },
  workerBotName: {
    ...type.meta,
    color: colors.textPrimary,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 0
  },
  metaSep: {
    ...type.meta,
    color: colors.textMuted
  },
  metaLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0
  },
  metaAgent: {
    ...type.meta,
    color: colors.textMuted
  },
  metaHost: {
    ...type.meta,
    color: colors.textSecondary,
    fontWeight: '500',
    flexShrink: 1,
    minWidth: 48,
    maxWidth: 112
  },
  metaRepo: {
    ...type.meta,
    color: colors.textSecondary,
    fontWeight: '500',
    flexShrink: 2,
    minWidth: 36
  },
  metaBranch: {
    ...type.meta,
    color: colors.textMuted,
    flexShrink: 3,
    minWidth: 0
  },
  line3Trailing: {
    marginLeft: 'auto',
    flexShrink: 0,
    paddingLeft: 4
  },
  workersButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.pill,
    backgroundColor: colors.cardPillFill
  },
  workersLabel: {
    ...type.badge,
    color: colors.textSecondary
  },
  restorePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.cardPillFill
  },
  restoreText: {
    ...type.badge,
    color: colors.accentBlue
  }
}))
