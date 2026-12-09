import { Lightbulb } from 'lucide-react';

export type PostOnboardingTipStep = 'superManagerInvite' | 'processSelection' | 'assumptions' | 'teamInvites';

// Where each onboarding step's data can be changed after onboarding
// completes. Rendered inside the step, between its explanation paragraph
// and its form.
const STEP_POST_ONBOARDING_TIPS: Record<PostOnboardingTipStep, string> = {
  superManagerInvite: 'Change the Super Manager anytime in the admin portal under the Invite tab, Super Manager segment.',
  processSelection: 'Edit the approved process list anytime under Process Operations, in the Edit section.',
  assumptions: 'Update these Organization Assumptions anytime in the admin sidebar under Assumptions. Only company admins can save changes; project admins have read-only access.',
  teamInvites: 'Invite more people anytime in the admin portal under the Invite tab, Employee or Manager segment, and manage existing users under Users.',
};

export default function PostOnboardingTip({ step }: { step: PostOnboardingTipStep }) {
  return (
    <div
      className="flex gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3"
      role="note"
      aria-label="After onboarding tip"
    >
      <Lightbulb size={18} className="mt-0.5 shrink-0 text-primary" />
      <p className="text-sm text-slate-700">
        <span className="font-semibold text-slate-900">After onboarding:</span>{' '}
        {STEP_POST_ONBOARDING_TIPS[step]}
      </p>
    </div>
  );
}
