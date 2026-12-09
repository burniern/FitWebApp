/**
 * Phase 13 — accessibilité des composants partagés : Toast (alerte, fermeture, pause), SegmentedControl
 * (flèches + tabindex itinérant), ResponsiveDialog (pile : Échap ne ferme que la fenêtre du dessus).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ToastProvider, useToast, type ToastOptions } from './Toast';
import { SegmentedControl, scrollLeftToReveal, segmentKeyTarget } from './SegmentedControl';
import { ResponsiveDialog, openDialogCount } from './ResponsiveDialog';

afterEach(() => {
  vi.useRealTimers();
});

function ToastTrigger({ message, options }: { message: string; options?: ToastOptions }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.show(message, options)}>
      show
    </button>
  );
}

describe('Toast', () => {
  it('erreur annoncée en alerte, information en statut ; bouton Fermer', async () => {
    render(
      <ToastProvider>
        <ToastTrigger message="Oups" options={{ variant: 'error' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('show'));
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Oups');
    await userEvent.click(screen.getByRole('button', { name: 'Fermer la notification' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('message ordinaire : role="status"', () => {
    render(
      <ToastProvider>
        <ToastTrigger message="Enregistré" options={{ variant: 'success' }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('show'));
    expect(screen.getByRole('status')).toHaveTextContent('Enregistré');
  });

  it('pause au survol et au focus, puis reprise pour le temps restant', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ToastTrigger message="Pause" options={{ duration: 3000 }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('show'));
    const toast = screen.getByTestId('toast-info');
    act(() => vi.advanceTimersByTime(1000));
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText('Pause')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(1500));
    expect(screen.getByText('Pause')).toBeInTheDocument();
    // Focus clavier sur le bouton Fermer : nouvelle pause.
    fireEvent.focus(screen.getByTestId('toast-dismiss'));
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.getByText('Pause')).toBeInTheDocument();
    fireEvent.blur(screen.getByTestId('toast-dismiss'));
    // Au moins 1 s restante après une pause.
    act(() => vi.advanceTimersByTime(1100));
    expect(screen.queryByText('Pause')).not.toBeInTheDocument();
  });
});

describe('SegmentedControl', () => {
  it('scrollLeftToReveal : ramène l’option choisie dans la ligne défilante, sans bouger si elle est visible', () => {
    // Conteneur de 390 px ; onglet à droite hors de la vue → défile juste assez (marge de 8 px).
    expect(scrollLeftToReveal(0, 390, 500, 600)).toBe(218);
    // Onglet à gauche hors de la vue → revient à son début (moins la marge), jamais négatif.
    expect(scrollLeftToReveal(300, 390, 100, 200)).toBe(92);
    expect(scrollLeftToReveal(300, 390, 4, 90)).toBe(0);
    // Déjà visible → inchangé.
    expect(scrollLeftToReveal(100, 390, 200, 300)).toBe(100);
  });

  it('scrollable : une seule ligne défilante, option choisie ramenée en vue au chargement et au clavier', async () => {
    const user = userEvent.setup();
    const options = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((value) => ({ value, label: `Onglet ${value}` }));
    function Wide() {
      const [v, setV] = useState('f');
      return <SegmentedControl ariaLabel="Onglets" scrollable value={v} onChange={setV} options={options} />;
    }
    // jsdom ne calcule pas la mise en page : largeurs simulées (100 px par onglet, conteneur de 250 px).
    const offsetLeft = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      const i = Array.from(this.parentElement?.children ?? []).indexOf(this);
      return i * 100;
    });
    const offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(250);
    try {
      render(<Wide />);
      const list = screen.getByRole('tablist');
      expect(list.className).toContain('flex-nowrap');
      expect(list.className).toContain('overflow-x-auto');
      expect(list.className).not.toContain('flex-wrap ');
      expect(list).toHaveAttribute('data-scrollable');
      // Onglet « f » (500–600 px) visible dès le chargement.
      expect(list.scrollLeft).toBe(358);
      for (const tab of screen.getAllByRole('tab')) expect(tab.className).toContain('min-h-touch');
      screen.getByRole('tab', { selected: true }).focus();
      await user.keyboard('{Home}');
      expect(screen.getByRole('tab', { name: 'Onglet a' })).toHaveFocus();
      expect(screen.getByRole('tab', { name: 'Onglet a' })).toHaveAttribute('aria-selected', 'true');
      expect(list.scrollLeft).toBe(0);
    } finally {
      offsetLeft.mockRestore();
      offsetWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it('segmentKeyTarget : flèches avec bouclage, Début/Fin, sens RTL', () => {
    expect(segmentKeyTarget('ArrowRight', 0, 3)).toBe(1);
    expect(segmentKeyTarget('ArrowLeft', 0, 3)).toBe(2);
    expect(segmentKeyTarget('ArrowDown', 2, 3)).toBe(0);
    expect(segmentKeyTarget('ArrowUp', 1, 3)).toBe(0);
    expect(segmentKeyTarget('Home', 2, 3)).toBe(0);
    expect(segmentKeyTarget('End', 0, 3)).toBe(2);
    expect(segmentKeyTarget('ArrowRight', 0, 3, true)).toBe(2);
    expect(segmentKeyTarget('a', 0, 3)).toBeNull();
  });

  function Harness({ kind }: { kind: 'tabs' | 'radio' }) {
    const [v, setV] = useState<'a' | 'b' | 'c'>('b');
    return (
      <SegmentedControl
        kind={kind}
        ariaLabel="Choix"
        value={v}
        onChange={setV}
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Bêta' },
          { value: 'c', label: 'Gamma' },
        ]}
      />
    );
  }

  it.each(['radio', 'tabs'] as const)('%s : un seul arrêt de tabulation, flèches = focus + sélection', async (kind) => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">avant</button>
        <Harness kind={kind} />
        <button type="button">après</button>
      </>,
    );
    const role = kind === 'radio' ? 'radio' : 'tab';
    const attr = kind === 'radio' ? 'aria-checked' : 'aria-selected';
    const [a, b, c] = screen.getAllByRole(role);
    expect(a).toHaveAttribute('tabindex', '-1');
    expect(b).toHaveAttribute('tabindex', '0');
    screen.getByText('avant').focus();
    await user.tab();
    expect(b).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(c).toHaveFocus();
    expect(c).toHaveAttribute(attr, 'true');
    await user.keyboard('{ArrowRight}');
    expect(a).toHaveFocus();
    expect(a).toHaveAttribute(attr, 'true');
    await user.keyboard('{End}');
    expect(c).toHaveFocus();
    await user.tab();
    expect(screen.getByText('après')).toHaveFocus();
  });
});

describe('ResponsiveDialog : dialogues imbriqués', () => {
  function Nested() {
    const [outer, setOuter] = useState(true);
    const [inner, setInner] = useState(true);
    return (
      <ResponsiveDialog open={outer} onClose={() => setOuter(false)} title="Dessous">
        <p>contenu</p>
        <ResponsiveDialog open={inner} onClose={() => setInner(false)} title="Dessus">
          <button type="button">ok</button>
        </ResponsiveDialog>
      </ResponsiveDialog>
    );
  }

  it('Échap ne ferme que la fenêtre du dessus, puis la suivante', async () => {
    const user = userEvent.setup();
    render(<Nested />);
    expect(screen.getByRole('dialog', { name: 'Dessus' })).toBeInTheDocument();
    expect(openDialogCount()).toBe(2);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Dessus' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Dessous' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(openDialogCount()).toBe(0);
  });
});

describe('ResponsiveDialog : verrou de défilement', () => {
  function Pair({ outer, inner }: { outer: boolean; inner: boolean }) {
    return (
      <ResponsiveDialog open={outer} onClose={() => undefined} title="Dessous">
        <ResponsiveDialog open={inner} onClose={() => undefined} title="Dessus">
          <p>x</p>
        </ResponsiveDialog>
      </ResponsiveDialog>
    );
  }

  it('la page redevient défilable quand la parente se ferme avec sa fenêtre imbriquée encore ouverte', () => {
    document.body.style.overflow = '';
    const { rerender } = render(<Pair outer inner />);
    expect(document.body.style.overflow).toBe('hidden');
    rerender(<Pair outer={false} inner />);
    expect(openDialogCount()).toBe(0);
    expect(document.body.style.overflow).toBe('');
  });

  it('deux fenêtres sœurs fermées dans le désordre : la page redevient défilable', () => {
    document.body.style.overflow = '';
    function Sisters({ a, b }: { a: boolean; b: boolean }) {
      return (
        <>
          <ResponsiveDialog open={a} onClose={() => undefined} title="A">
            <p>a</p>
          </ResponsiveDialog>
          <ResponsiveDialog open={b} onClose={() => undefined} title="B">
            <p>b</p>
          </ResponsiveDialog>
        </>
      );
    }
    const { rerender } = render(<Sisters a b={false} />);
    rerender(<Sisters a b />);
    rerender(<Sisters a={false} b />);
    rerender(<Sisters a={false} b={false} />);
    expect(document.body.style.overflow).toBe('');
  });
});
