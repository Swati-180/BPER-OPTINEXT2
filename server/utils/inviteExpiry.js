const SystemConfig = require('../models/SystemConfig');

const DEFAULT_INVITE_EXPIRY_DAYS = SystemConfig.DEFAULT_INVITE_SETTINGS.expiryDays;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function normalizeExpiryDays(value) {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > 365) return DEFAULT_INVITE_EXPIRY_DAYS;
  return days;
}

/**
 * Invite lifetime is configurable by Super Admin via SystemConfig.
 * Falls back to the 7-day default if the document is missing or unreadable.
 */
async function getInviteExpiryDays() {
  try {
    const config = await SystemConfig.findOne({ key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY })
      .select('inviteSettings.expiryDays')
      .lean();
    return normalizeExpiryDays(config?.inviteSettings?.expiryDays);
  } catch (err) {
    console.warn('Invite expiry configuration unavailable, using default:', err.message);
    return DEFAULT_INVITE_EXPIRY_DAYS;
  }
}

function buildExpiryDate(days) {
  return new Date(Date.now() + normalizeExpiryDays(days) * MS_PER_DAY);
}

async function getInviteExpiryDate() {
  return buildExpiryDate(await getInviteExpiryDays());
}

function formatExpiryLabel(days) {
  const value = normalizeExpiryDays(days);
  return `${value}-day`;
}

module.exports = {
  DEFAULT_INVITE_EXPIRY_DAYS,
  normalizeExpiryDays,
  getInviteExpiryDays,
  buildExpiryDate,
  getInviteExpiryDate,
  formatExpiryLabel
};
