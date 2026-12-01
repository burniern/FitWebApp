import { Outlet } from 'react-router-dom';
import { BottomNav } from '../components';

export function AppLayout() {
  return (
    <>
      {/* Masque le contenu qui défile sous la barre d'état iOS (status bar translucide). */}
      <div aria-hidden="true" className="fixed inset-x-0 top-0 z-30 bg-bg" style={{ height: 'var(--safe-top)' }} />
      <main className="pb-nav mx-auto min-h-[100dvh] max-w-lg px-4">
        <Outlet />
      </main>
      <BottomNav />
    </>
  );
}
