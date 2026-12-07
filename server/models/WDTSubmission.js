const mongoose = require('mongoose');
const { calculateMonthlyHours, DEFAULT_STANDARD_MONTHLY_HOURS } = require('../utils/workloadCalculations');

const wdtSubmissionSchema = new mongoose.Schema({
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Company',
    default: null,
    index: true
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    default: null,
    index: true
  },
  referenceId: { type: String, required: true, unique: true },
  submittedByUserId: { type: String, default: undefined, index: true },
  idempotencyKey: { type: String, default: undefined },
  idempotencyPayloadHash: { type: String, default: undefined },
  batchId: { type: String, index: true },
  reportingPeriod: { type: String, index: true }, // e.g. '2026-10'
  importedAt: { type: Date, default: Date.now },
  sourceExtractionDate: { type: Date, default: null },
  isHistoricalSnapshot: { type: Boolean, default: true },
  submittedAt: { type: Date, default: Date.now },
  month: { type: Number, required: true },
  year: { type: Number, required: true },
  status: { type: String, enum: ['Under Review', 'Approved', 'Changes Requested'], default: 'Under Review' },
  employee: {
    employeeId: String,
    name: String,
    email: String,
    department: String,
    designation: String,
    tower: String,
    grade: String, // Original grade preserved
    originalGradeAtSubmission: String, // Grade at submission time (Option A)
    standardizedGradeAtSubmission: String, // Standardized 6-band grade at submission time
    employeeType: String,
    occupancyStatus: { type: String, enum: ['Occupied', 'Vacant'], default: 'Occupied' },
    isVacant: { type: Boolean, default: false },
    organization: String,
    location: String
  },
  payload: {
    rows: [{
      activityCategory: String,
      majorProcess: String,
      process: String,
      subProcess: String,
      frequency: String,
      volumesMonthly: Number,
      timePerTransactionMinutes: Number,
      timeTakenHoursPerMonth: Number,
      fte: Number,
      processShare: Number,
      applicationsUsed: String,
      comments: String,
      isAiMapped: Boolean,
      aiConfidence: Number,
      originalCustomInput: String,
      activityRequestId: String,
      approvalStatus: { type: String, enum: ['Pending', 'Approved', 'Rejected'] },
      rejectionReason: String
    }]
  },
  totalHours: { type: Number },
  utilization: { type: Number },
  coreCount: { type: Number },
  supportCount: { type: Number },
  pendingFrom: { type: String },
  reviewHistory: [{
    reviewedAt: Date,
    managerName: String,
    status: String,
    comment: String
  }],
  editRequest: {
    status: { type: String, enum: ['none', 'pending', 'approved', 'rejected'], default: 'none' },
    reason: { type: String, default: '' },
    targetArea: { type: String, default: '' },
    details: { type: String, default: '' },
    requestedAt: { type: Date },
    requestedBy: { type: String, default: '' },
    decidedAt: { type: Date },
    decidedBy: { type: String, default: '' },
    decisionComment: { type: String, default: '' }
  }
}, { timestamps: true });

wdtSubmissionSchema.pre('save', async function(next) {
  const { getEffectiveStandardMonthlyHours } = require('../services/assumptionsService');
  let STANDARD_HOURS = 160;
  try {
    STANDARD_HOURS = await getEffectiveStandardMonthlyHours();
  } catch (err) {
    STANDARD_HOURS = 160;
  }
  let totalHours = 0;

  // 1. Calculate Per-Row Metrics (Hours, FTE)
  // Workload rule: Rejected custom activity requests are excluded from approved workload calculations
  this.payload.rows.forEach(row => {
    // Total Hours = (Monthly Volume * Time per Transaction) / 60
    if (row.volumesMonthly && row.timePerTransactionMinutes) {
      row.timeTakenHoursPerMonth = calculateMonthlyHours(row.volumesMonthly, row.timePerTransactionMinutes);
    }
    
    // FTE = Activity Hours / Standard Hours
    row.fte = (row.timeTakenHoursPerMonth || 0) / STANDARD_HOURS;
    if (row.approvalStatus !== 'Rejected') {
      totalHours += (row.timeTakenHoursPerMonth || 0);
    }
  });

  // 2. Calculate Aggregate Metrics (Total Hours, Utilization)
  this.totalHours = totalHours;
  this.utilization = totalHours / STANDARD_HOURS;

  // 3. Calculate Process Share % = (Activity Hours / Total Logged Hours) * 100
  this.payload.rows.forEach(row => {
    if (row.approvalStatus === 'Rejected') {
      row.processShare = 0;
    } else if (totalHours > 0) {
      row.processShare = ( (row.timeTakenHoursPerMonth || 0) / totalHours ) * 100;
    } else {
      row.processShare = 0;
    }
  });

  // 4. Populate Historical Grade & Occupancy metadata
  if (this.month && this.year && !this.reportingPeriod) {
    this.reportingPeriod = `${this.year}-${String(this.month).padStart(2, '0')}`;
  }
  if (this.employee) {
    const isVacant = String(this.employee.name || '').trim().toLowerCase() === 'vacant' || this.employee.isVacant === true;
    this.employee.isVacant = isVacant;
    this.employee.occupancyStatus = isVacant ? 'Vacant' : 'Occupied';
    if (!this.employee.originalGradeAtSubmission && this.employee.grade) {
      this.employee.originalGradeAtSubmission = this.employee.grade;
    }
    const { standardizeGrade } = require('../utils/gradeStandardizer');
    this.employee.standardizedGradeAtSubmission = standardizeGrade(
      this.employee.originalGradeAtSubmission || this.employee.grade,
      this.employee.employeeType
    );
  }

  next();
});

wdtSubmissionSchema.pre('validate', function (next) {
  const hasAnyIdemField =
    this.idempotencyKey !== undefined ||
    this.idempotencyPayloadHash !== undefined;

  if (!hasAnyIdemField) {
    return next();
  }

  if (typeof this.submittedByUserId !== 'string' || this.submittedByUserId.trim().length === 0) {
    this.invalidate('submittedByUserId', 'submittedByUserId is required for idempotent submissions.');
  }
  if (!this.companyId || !mongoose.Types.ObjectId.isValid(this.companyId)) {
    this.invalidate('companyId', 'Valid companyId ObjectId is required for idempotent submissions.');
  }
  if (!this.projectId || !mongoose.Types.ObjectId.isValid(this.projectId)) {
    this.invalidate('projectId', 'Valid projectId ObjectId is required for idempotent submissions.');
  }
  if (typeof this.idempotencyKey !== 'string' || this.idempotencyKey.trim().length === 0) {
    this.invalidate('idempotencyKey', 'idempotencyKey is required for idempotent submissions.');
  }
  if (
    typeof this.idempotencyPayloadHash !== 'string' ||
    !/^v1:[a-f0-9]{64}$/i.test(this.idempotencyPayloadHash)
  ) {
    this.invalidate('idempotencyPayloadHash', 'idempotencyPayloadHash must be a valid v1 SHA-256 hash.');
  }

  return next();
});

wdtSubmissionSchema.index(
  { submittedByUserId: 1, companyId: 1, projectId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: {
      submittedByUserId: { $type: 'string' },
      companyId: { $type: 'objectId' },
      projectId: { $type: 'objectId' },
      idempotencyKey: { $type: 'string' },
    },
  }
);

module.exports = mongoose.model('WDTSubmission', wdtSubmissionSchema);
