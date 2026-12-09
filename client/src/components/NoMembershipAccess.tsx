import { useNavigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { clearAuthUser } from '../lib/authStorage';

export default function NoMembershipAccess({ onLogout }: { onLogout?: () => void }) {
  const navigate = useNavigate();

  const handleLogout = () => {
    if (onLogout) {
      onLogout();
    } else {
      clearAuthUser();
    }
    navigate('/auth/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#EAF2FB] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-[#D9E4F2] bg-white p-8 text-center shadow-[0_8px_24px_rgba(16,42,80,0.08)]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
          <ShieldAlert size={22} />
        </div>
        <h1 className="mt-4 text-xl font-bold text-[#102846]">No company or project access</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#607A9A]">
          You are not part of any company or project. Please contact your manager if you have
          any queries, or check back later.
        </p>
        <Button
          onClick={handleLogout}
          className="mt-6 bg-[#165BAA] font-semibold text-white hover:bg-[#124a8a]"
        >
          Logout
        </Button>
      </div>
    </div>
  );
}
