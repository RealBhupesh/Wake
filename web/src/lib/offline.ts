interface SendState {
  online: boolean;
  inFlight: boolean;
  canRetry: boolean;
  retryReason: string;
}

export function sendGuard(input: SendState): { canSend: boolean; reason: string } {
  if (!input.online) return { canSend: false, reason: 'Offline. Wake-ups are never queued.' };
  if (input.inFlight) return { canSend: false, reason: '' };
  return { canSend: input.canRetry, reason: input.retryReason };
}
