import type { ChatTurn } from '@echospar/shared';

/**
 * Race-free history trimming mirroring `twilio-agent-connect-typescript`
 * (`getting_started/examples/features/voice-streaming.ts` & `relay-only.ts`).
 *
 * Invariant:
 *  - Record `replyIndex = history.length` BEFORE streaming begins.
 *  - On interrupt, `history.splice(replyIndex)` and push `utteranceUntilInterrupt`
 *    (status `'incomplete'`) ONLY if non-empty.
 *  - On normal stream completion, push `fullResponse` ONLY if `!aborted && history.length === replyIndex`.
 *  - `replyIndex` survives that commit: tokens finish streaming seconds before Twilio finishes
 *    speaking them, so most barge-ins arrive afterwards and must still trim to what was heard.
 */
export class InterruptHistoryTracker {
  private readonly history: ChatTurn[] = [];
  private replyIndex: number | undefined;

  beginUserTurn(userMessage: string): number {
    this.history.push({ role: 'user', content: userMessage, status: 'completed' });
    this.replyIndex = this.history.length;
    return this.replyIndex;
  }

  commitAssistantTurn(fullResponse: string, aborted: boolean): boolean {
    if (aborted || this.replyIndex === undefined) return false;
    if (this.history.length !== this.replyIndex) return false;
    const trimmed = fullResponse.trim();
    if (!trimmed) return false;
    this.history.push({ role: 'assistant', content: trimmed, status: 'completed' });
    return true;
  }

  handleInterrupt(utteranceUntilInterrupt: string | undefined): void {
    if (this.replyIndex === undefined) return;
    this.history.splice(this.replyIndex);
    const heard = utteranceUntilInterrupt?.trim();
    if (heard) {
      this.history.push({ role: 'assistant', content: heard, status: 'incomplete' });
    }
    this.replyIndex = undefined;
  }

  /** Adds a line the agent says unprompted; a barge-in on it trims that line only. */
  addAgentLine(text: string): void {
    this.replyIndex = this.history.length;
    this.history.push({ role: 'assistant', content: text, status: 'completed' });
  }

  getHistory(): ChatTurn[] {
    return [...this.history];
  }

  getTranscriptTail(maxTurns = 4, maxChars = 2000): string {
    const tail = this.history
      .slice(-maxTurns)
      .map((t) => `${t.role === 'user' ? 'Caller' : 'NPC'}: ${t.content}${t.status === 'incomplete' ? ' [interrupted]' : ''}`)
      .join('\n');
    return tail.slice(-maxChars);
  }
}
