export const DEFAULT_STANDARD_MONTHLY_HOURS = 160;
export const DEFAULT_WORKING_HOURS_PER_DAY = 8;
export const DEFAULT_WORKING_DAYS_PER_MONTH = 22;

/**
 * Returns configured working days per month (defaults to 22).
 */
export function getWorkingDaysPerMonth(
  configuredWorkingDays: number = DEFAULT_WORKING_DAYS_PER_MONTH
): number {
  const days = Number(configuredWorkingDays);
  if (!Number.isFinite(days) || days <= 0) {
    return DEFAULT_WORKING_DAYS_PER_MONTH;
  }
  return days;
}

function toSafeNonNegative(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

/**
 * Converts a period volume into monthly volume without premature rounding.
 * - Annual: volume / 12
 * - Quarterly: volume / 3
 * - Monthly: volume
 * - Fortnightly: volume * (26 / 12)
 * - Weekly: volume * (52 / 12)
 * - Daily: volume * workingDaysPerMonth (default 20)
 */
export function calculateVolumesMonthlyFromFrequency(
  volumesPerFrequency: number,
  frequency: string,
  workingDaysPerMonth: number = DEFAULT_WORKING_DAYS_PER_MONTH
): number {
  const vol = toSafeNonNegative(volumesPerFrequency);
  if (vol === 0) return 0;
  const days = toSafeNonNegative(workingDaysPerMonth) || DEFAULT_WORKING_DAYS_PER_MONTH;

  switch (frequency) {
    case 'Daily':
      return vol * days;
    case 'Weekly':
      return (vol * 52) / 12;
    case 'Fortnightly':
      return (vol * 26) / 12;
    case 'Monthly':
      return vol;
    case 'Quarterly':
      return vol / 3;
    case 'Annual':
      return vol / 12;
    default:
      return vol;
  }
}

/**
 * Exact mathematical inverse of calculateVolumesMonthlyFromFrequency.
 */
export function calculateVolumesPerFrequency(
  volumesMonthly: number,
  frequency: string,
  workingDaysPerMonth: number = DEFAULT_WORKING_DAYS_PER_MONTH
): number {
  const monthly = toSafeNonNegative(volumesMonthly);
  if (monthly === 0) return 0;
  const days = toSafeNonNegative(workingDaysPerMonth) || DEFAULT_WORKING_DAYS_PER_MONTH;

  switch (frequency) {
    case 'Daily':
      return monthly / days;
    case 'Weekly':
      return (monthly * 12) / 52;
    case 'Fortnightly':
      return (monthly * 12) / 26;
    case 'Monthly':
      return monthly;
    case 'Quarterly':
      return monthly * 3;
    case 'Annual':
      return monthly * 12;
    default:
      return monthly;
  }
}

/**
 * Calculates monthly hours from monthly volume and minutes per transaction.
 * Matches backend WDTSubmission pre-save hook: (volumesMonthly * timePerTransactionMinutes) / 60.
 */
export function calculateMonthlyHours(
  volumesMonthly: number,
  timePerTransactionMinutes: number
): number {
  const vol = toSafeNonNegative(volumesMonthly);
  const mins = toSafeNonNegative(timePerTransactionMinutes);
  return (vol * mins) / 60;
}

/**
 * Calculates FTE from monthly hours and standard monthly hours (default 160).
 */
export function calculateFte(
  monthlyHours: number,
  standardMonthlyHours: number = DEFAULT_STANDARD_MONTHLY_HOURS
): number {
  const hrs = toSafeNonNegative(monthlyHours);
  const std = toSafeNonNegative(standardMonthlyHours) || DEFAULT_STANDARD_MONTHLY_HOURS;
  return hrs / std;
}
