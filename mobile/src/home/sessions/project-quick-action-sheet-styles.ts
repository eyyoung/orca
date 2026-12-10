import { StyleSheet } from 'react-native'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet } from '../../theme/themed-styles'

export const quickActionSheetStyles = themedStyleSheet((colors) => ({
  sheet: {
    paddingBottom: spacing.sm,
    gap: spacing.md
  },
  cardGroup: {
    backgroundColor: colors.sheetGroup,
    borderRadius: radii.surface,
    overflow: 'hidden'
  },
  optionBox: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md
  },
  optionPressed: {
    backgroundColor: colors.translucentFill
  },
  optionDisabled: {
    opacity: 0.45
  },
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md
  },
  optionIconSlot: {
    width: 28,
    height: 28,
    borderRadius: radii.mark,
    backgroundColor: colors.translucentFill,
    alignItems: 'center',
    justifyContent: 'center'
  },
  optionTextBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2
  },
  optionTitle: {
    ...type.rowTitle,
    fontWeight: '600',
    color: colors.textPrimary
  },
  optionSubtitle: {
    ...type.rowSubtitle,
    color: colors.textSecondary
  },
  agentCapsulesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: 40,
    paddingTop: 2
  },
  agentCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  agentCapsuleBusy: {
    opacity: 0.65
  },
  agentCapsuleText: {
    ...type.buttonCompact,
    fontWeight: '500',
    color: colors.textPrimary
  },
  launchError: {
    ...type.meta,
    color: colors.statusRed,
    paddingLeft: 40
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginLeft: spacing.lg + 40
  }
}))
