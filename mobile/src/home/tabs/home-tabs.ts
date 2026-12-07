import { Easing } from 'react-native-reanimated'
import { EASE_OUT } from '../../components/motion/sheet-motion-values'

export type HomeTabId = 'activity' | 'servers' | 'bots' | 'usage'

export const HOME_TABS: readonly HomeTabId[] = ['activity', 'servers', 'bots', 'usage']

/** M0's strong ease-out, as Reanimated's easing. */
export const HOME_EASE_OUT = Easing.bezier(...EASE_OUT)
