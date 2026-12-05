// Native worktree-free Quick Session BottomDrawer launched from Home's + FAB.
import { Folder, GitBranch, Search, X } from 'lucide-react-native'
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View
} from 'react-native'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { HomeGlobalSessionsHandle } from '../sessions/use-home-global-sessions'
import { HomeQuickSessionAgentPicker } from './HomeQuickSessionAgentPicker'
import { useHomeQuickSession } from './use-home-quick-session'

export function HomeQuickSessionSheet(props: {
  visible: boolean
  globalSessions: HomeGlobalSessionsHandle
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
  onClose: () => void
  onOpenNewWorktree: (preferredHostId: string | null) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const state = useHomeQuickSession(props)

  const canSubmit =
    !state.submitting && state.selectedTarget !== null && state.selectedProject !== null

  return (
    <BottomDrawer
      visible={props.visible}
      onClose={props.onClose}
      dismissible={!state.submitting}
      contentScrollable
    >
      <View style={styles.sheet}>
        <View style={styles.header}>
          <Text style={styles.title}>{t('home.quickSession.title', 'New session')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.close', 'Close')}
            disabled={state.submitting}
            onPress={props.onClose}
            hitSlop={10}
            style={({ pressed }) => [styles.closeBtn, pressed && pressedStyle]}
          >
            <X size={18} color={colors.textSecondary} />
          </Pressable>
        </View>

        {state.onlineTargets.length > 1 ? (
          <View style={styles.block}>
            <Text style={styles.label}>{t('home.quickSession.hostLabel', 'Computer')}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillsRow}
              keyboardShouldPersistTaps="handled"
            >
              {state.onlineTargets.map((target) => {
                const selected = state.selectedTarget?.targetKey === target.targetKey
                return (
                  <Pressable
                    key={target.targetKey}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => state.selectTarget(target.targetKey)}
                    style={({ pressed }) => [
                      styles.pill,
                      selected && styles.pillActive,
                      pressed && pressedStyle
                    ]}
                  >
                    <Text style={[styles.pillText, selected && styles.pillTextActive]}>
                      {target.hostLabel}
                    </Text>
                  </Pressable>
                )
              })}
            </ScrollView>
          </View>
        ) : null}

        <View style={styles.block}>
          <View style={styles.labelRow}>
            <Text style={styles.label}>{t('home.quickSession.projectLabel', 'Project')}</Text>
            {state.projectsLoading ? (
              <ActivityIndicator size="small" color={colors.textMuted} />
            ) : null}
          </View>
          {state.projects.length > 5 ? (
            <View style={styles.searchBox}>
              <Search size={14} color={colors.textMuted} />
              <TextInput
                value={state.projectQuery}
                onChangeText={state.setProjectQuery}
                placeholder={t('home.quickSession.searchProjects', 'Filter projects')}
                placeholderTextColor={colors.textMuted}
                autoCorrect={false}
                autoCapitalize="none"
                style={styles.searchInput}
              />
            </View>
          ) : null}
          {state.filteredProjects.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillsRow}
              keyboardShouldPersistTaps="handled"
            >
              {state.filteredProjects.map((project) => {
                const selected = state.selectedProject?.id === project.id
                const Icon = project.kind === 'repo' ? GitBranch : Folder
                return (
                  <Pressable
                    key={project.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => state.setPickedProjectId(project.id)}
                    style={({ pressed }) => [
                      styles.projectPill,
                      selected && styles.pillActive,
                      pressed && pressedStyle
                    ]}
                  >
                    <Icon size={13} color={selected ? colors.onAccent : colors.textSecondary} />
                    <Text
                      style={[styles.pillText, selected && styles.pillTextActive]}
                      numberOfLines={1}
                    >
                      {project.name}
                    </Text>
                    {project.branch ? (
                      <Text
                        style={[styles.branchText, selected && styles.pillTextActive]}
                        numberOfLines={1}
                      >
                        {project.branch}
                      </Text>
                    ) : null}
                  </Pressable>
                )
              })}
            </ScrollView>
          ) : (
            <Text style={styles.hint}>
              {state.projectsLoading
                ? t('home.quickSession.loadingProjects', 'Loading projects…')
                : t('home.quickSession.noProjects', 'No projects found on this computer.')}
            </Text>
          )}
        </View>

        <View style={styles.worktreeRow}>
          <View style={styles.worktreeCopy}>
            <Text style={styles.worktreeTitle}>
              {t('home.quickSession.newWorktreeToggle', 'New worktree')}
            </Text>
            <Text style={styles.hint}>
              {t(
                'home.quickSession.newWorktreeHint',
                'Create an isolated Git branch instead of opening the main checkout.'
              )}
            </Text>
          </View>
          <Switch
            value={state.createWorktree}
            onValueChange={state.handleToggleCreateWorktree}
            disabled={state.submitting}
          />
        </View>

        <HomeQuickSessionAgentPicker
          agentOptions={state.agentOptions}
          surfaceChoice={state.surfaceChoice}
          effectiveChoiceKey={state.effectiveChoiceKey}
          onSelectChoice={state.setChoiceKey}
        />

        {state.effectiveChoiceKey !== 'terminal' ? (
          <View style={styles.block}>
            <Text style={styles.label}>
              {t('home.quickSession.promptLabel', 'Initial prompt (optional)')}
            </Text>
            <TextInput
              value={state.prompt}
              onChangeText={state.setPrompt}
              placeholder={t(
                'home.quickSession.promptPlaceholder',
                'Ask the agent to do something…'
              )}
              placeholderTextColor={colors.textMuted}
              multiline
              numberOfLines={2}
              style={styles.promptInput}
            />
          </View>
        ) : null}

        {state.errorMessage ? <Text style={styles.errorText}>{state.errorMessage}</Text> : null}

        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={() => void state.handleSubmit()}
          style={({ pressed }) => [
            styles.submitBtn,
            !canSubmit && styles.submitDisabled,
            pressed && pressedStyle
          ]}
        >
          {state.submitting ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
          <Text style={styles.submitText}>
            {state.submitting
              ? t('home.quickSession.starting', 'Starting…')
              : t('home.quickSession.startAction', 'Start session')}
          </Text>
        </Pressable>
      </View>
    </BottomDrawer>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  sheet: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...type.detailTitle, color: colors.textPrimary },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgRaised
  },
  block: { gap: spacing.xs },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...type.sectionHeader, color: colors.textSecondary },
  pillsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  projectPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radii.pill,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    maxWidth: 220
  },
  pillActive: { backgroundColor: colors.accentBlue, borderColor: colors.accentBlue },
  pillText: { ...type.rowSubtitle, color: colors.textPrimary, fontWeight: '500' },
  branchText: { ...type.meta, color: colors.textMuted, maxWidth: 80 },
  pillTextActive: { color: colors.onAccent },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    minHeight: 34,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  searchInput: { ...type.rowSubtitle, flex: 1, color: colors.textPrimary, paddingVertical: 5 },
  worktreeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup
  },
  worktreeCopy: { flex: 1, gap: 2 },
  worktreeTitle: { ...type.rowTitle, color: colors.textPrimary },
  hint: { ...type.meta, color: colors.textMuted },
  promptInput: {
    ...type.rowSubtitle,
    color: colors.textPrimary,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 60,
    textAlignVertical: 'top'
  },
  errorText: { ...type.rowSubtitle, color: colors.statusRed },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 46,
    borderRadius: radii.surface,
    backgroundColor: colors.accentBlue
  },
  submitDisabled: { opacity: 0.45 },
  submitText: { ...type.rowTitle, color: colors.onAccent, fontWeight: '600' }
}))
