import { emitNativeChatMessageSent } from '@/components/native-chat/telemetry/native-chat-telemetry'
import { useAppStore } from '@/store/index'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'
import type { NativeChatStructuredComposerTransport } from './native-chat-structured-composer-transport'

// User admission owns reveal; draft consumption belongs only to draft submission.
export function completeNativeChatStructuredUserAction(
  agent: AgentType,
  transport: NativeChatStructuredComposerTransport,
  reveal: (() => void) | undefined
): void {
  if (transport.sessionId) {
    useAppStore.getState().noteSessionUserActivity(chatPaneKey(transport.sessionId))
  }
  emitNativeChatMessageSent({ agent, runtime: transport.runtime })
  reveal?.()
}
