/** What the frame loop knows about the table when it decides about the rule-decision dialog. */
export type DecisionView = { decide: boolean; shotNo: number; over: boolean }

/**
 * Whether the decision dialog shown at stroke number `shownAt` no longer fits the table, so the frame loop closes it:
 * the table left the decision without it (online: the seat's decision clock ran out, the server decided and the page
 * adopted that state), it is another decision (other options), or the online frame ended (a forfeit). Offline the
 * table leaves a decision only through the dialog, so it is never stale there.
 */
export function staleDecision(shownAt: number, now: DecisionView): boolean {
  return !now.decide || now.shotNo !== shownAt || now.over
}
