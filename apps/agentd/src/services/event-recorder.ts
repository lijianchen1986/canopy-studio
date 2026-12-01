import type { CanopyStudioEvent, EventDraft } from "@canopy-studio/contracts";
import type { EventHub } from "../ws/event-hub";

export type EventRecorder = (
  conversationId: string,
  event: EventDraft,
) => CanopyStudioEvent;

export function createEventRecorder(
  hub: EventHub,
): EventRecorder {
  let nextSequence = Date.now() * 1_000;
  return (conversationId, event) => {
    const ephemeral = {
      ...event,
      seq: nextSequence,
      timestamp: new Date().toISOString(),
    } as CanopyStudioEvent;
    nextSequence += 1;
    hub.broadcast(ephemeral);
    return ephemeral;
  };
}
