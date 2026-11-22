import { TrancheType } from '../dto/plan.dto';

export function getInstallmentCount(type: TrancheType, value: number): number {
  switch (type) {
    case TrancheType.Week:
    case TrancheType.Month:
      return value;
    default:
      throw new Error(`Unsupported tranche type`);
  }
}

export function getInstallmentDueDate(type: TrancheType, index: number, from: Date = new Date()): Date {
  const dueDate = new Date(from);

  switch (type) {
    case TrancheType.Week:
      dueDate.setDate(dueDate.getDate() + (index + 1) * 7);
      return dueDate;
    case TrancheType.Month:
      dueDate.setMonth(dueDate.getMonth() + (index + 1));
      return dueDate;
    default:
      throw new Error(`Unsupported tranche type`);
  }
}
