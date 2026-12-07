const DEFAULT_STANDARD_MONTHLY_HOURS = 160;
const DEFAULT_WORKING_HOURS_PER_DAY = 8;
const DEFAULT_WORKING_DAYS_PER_MONTH = 22;

function toSafeNonNegative(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n;
}

function getWorkingDaysPerMonth(configuredWorkingDays = DEFAULT_WORKING_DAYS_PER_MONTH) {
  const days = Number(configuredWorkingDays);
  if (!Number.isFinite(days) || days <= 0) {
    return DEFAULT_WORKING_DAYS_PER_MONTH;
  }
  return days;
}

function calculateVolumesMonthlyFromFrequency(
  volumesPerFrequency,
  frequency,
  workingDaysPerMonth = DEFAULT_WORKING_DAYS_PER_MONTH
) {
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

function calculateVolumesPerFrequency(
  volumesMonthly,
  frequency,
  workingDaysPerMonth = DEFAULT_WORKING_DAYS_PER_MONTH
) {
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

function calculateMonthlyHours(volumesMonthly, timePerTransactionMinutes) {
  const vol = toSafeNonNegative(volumesMonthly);
  const mins = toSafeNonNegative(timePerTransactionMinutes);
  return (vol * mins) / 60;
}

function calculateFte(monthlyHours, standardMonthlyHours = DEFAULT_STANDARD_MONTHLY_HOURS) {
  const hrs = toSafeNonNegative(monthlyHours);
  const std = toSafeNonNegative(standardMonthlyHours) || DEFAULT_STANDARD_MONTHLY_HOURS;
  return hrs / std;
}

module.exports = {
  DEFAULT_STANDARD_MONTHLY_HOURS,
  DEFAULT_WORKING_HOURS_PER_DAY,
  getWorkingDaysPerMonth,
  calculateVolumesMonthlyFromFrequency,
  calculateVolumesPerFrequency,
  calculateMonthlyHours,
  calculateFte,
};
