export enum MessageScheduleStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  SENT = 'SENT',
  FAILED = 'FAILED',
}

export enum MessageType {
  RECOVERY = 'RECOVERY',
  ACTIVATION = 'ACTIVATION',
  CASE_CREATED = 'CASE_CREATED',
}
