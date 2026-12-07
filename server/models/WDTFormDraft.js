const mongoose = require('mongoose');

const wdtFormDraftSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    month: {
      type: Number,
      required: true,
      default: () => new Date().getMonth() + 1,
    },
    year: {
      type: Number,
      required: true,
      default: () => new Date().getFullYear(),
    },
    currentStep: {
      type: Number,
      default: 1,
      min: 1,
      max: 4,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    clientUpdatedAt: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

wdtFormDraftSchema.index({ userId: 1, companyId: 1, projectId: 1, month: 1, year: 1 }, { unique: true });

module.exports = mongoose.model('WDTFormDraft', wdtFormDraftSchema);
