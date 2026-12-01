export const LEAVE_REQUESTS_UPDATED_EVENT = "sitebolt:leave-requests-updated";

export function broadcastLeaveRequestsUpdated(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(LEAVE_REQUESTS_UPDATED_EVENT));
}

/** Debounced so rapid approve/reject/bulk saves do not stampede calendar reloads. */
export function subscribeLeaveRequestsUpdated(
  callback: () => void,
  debounceMs = 250
): () => void {
  if (typeof window === "undefined") return () => undefined;

  let timer: ReturnType<typeof setTimeout> | null = null;
  const handler = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      callback();
    }, debounceMs);
  };
  window.addEventListener(LEAVE_REQUESTS_UPDATED_EVENT, handler);
  return () => {
    if (timer) clearTimeout(timer);
    window.removeEventListener(LEAVE_REQUESTS_UPDATED_EVENT, handler);
  };
}
