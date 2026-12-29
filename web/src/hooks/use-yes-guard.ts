import { useEffect, useState } from "react";

import { questionOf, yesGuard, type Waiting } from "@/lib/agent/question";
import type { Approval } from "@/lib/agent/protocol";

/** Whether an answer to the question on the page counts: a yes in its first moment was meant for the one before it. */
export function useYesGuard(pending: Waiting | null | undefined): (approval: Approval) => boolean {
  const [guard] = useState(yesGuard);
  const question = questionOf(pending);
  useEffect(() => guard.shown(question), [guard, question]);
  return guard.takes;
}
