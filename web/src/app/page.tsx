'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
    } else if (user.role === 'erp_admin') {
      router.replace('/admin');
    } else {
      router.replace('/dashboard');
    }
  }, [user, loading, router]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F6F7F9]">
      <p className="text-sm text-[#5E6673]">Loading workspace</p>
    </main>
  );
}
