export interface DeviceView {
  deviceId?: string;
  enabled: boolean;
  ready: boolean;
  readiness?: Record<string, boolean>;
  appVersion?: string;
  registrationEpoch?: number;
  lastContactAtMs: number | null;
  fcmTokenValid: boolean;
}

export interface AttemptView {
  attemptId: string;
  sequence: number;
  dispatchStatus: string;
  deviceStatus: string;
  ringSeconds?: number;
  requestedAtMs: number;
  expiresAtMs: number;
  startedAtMs: number | null;
  endedAtMs: number | null;
  terminalReason: string | null;
}

export interface SessionView {
  updatedAtMs?: number;
  sessionId: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAtMs: number | null;
  expiresAtMs: number;
  confirmedAtMs: number | null;
  terminalReason: string | null;
  activeAttempt: AttemptView | null;
}

export interface MyState {
  serverTimeMs: number;
  role: 'receiver' | 'controller';
  uid: string;
  displayName: string;
  pair: {
    pairId: string;
    status: string;
    pairEpoch: number;
    receiverDisplayName: string;
    controllerDisplayName: string;
    approvedAtMs: number | null;
  } | null;
  receiver: {
    displayName: string;
    armed: boolean;
    policyRevision: number;
    allowedDays: number[];
    startMinute: number;
    endMinute: number;
    timezone: string;
    requireConfirmation: boolean;
    localRepeatEnabled: boolean;
    maxRingSeconds: number;
    remainingAttemptsToday?: number;
    pendingPairId: string | null;
    device: DeviceView | null;
  } | null;
  session: SessionView | null;
  limits: {
    maxAttemptsPerSession: number;
    retryCooldownMs: number;
    maxRingSeconds: number;
    commandValidityMs: number;
    dailyAttemptCap: number;
  };
}

export interface TriggerResult {
  sessionId: string;
  attemptId: string;
  replayed: boolean;
  sessionStatus: string;
  attemptExpiresAtMs: number;
  ringSeconds: number;
  sequence: number;
  nextRetryAtMs: number | null;
  dispatch: { status: string; messageId?: string; reason?: string; errorCode?: string };
}

export interface RedeemResult {
  pairId: string;
  status: string;
  receiverDisplayName: string;
  alreadyPaired: boolean;
}
