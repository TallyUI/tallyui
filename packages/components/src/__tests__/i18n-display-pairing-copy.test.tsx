import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialDisplayState, type DisplayClientError, type DisplayClientPhase } from '@tallyui/pos';
import { I18nProvider } from '../i18n';
import catalogue from '../i18n/locales/en/components.json';
import { CustomerDisplayPairing } from '../sale';

// ADR-102 point 7, slice 5g: the display's pairing screen reads its copy through `t`, in the same English as before.
afterEach(cleanup);

const TABLE: Record<string, string> = {
  'common.cancel': 'Cancel',
  // v2's own keys and English.
  'common.code': 'Code', 'common.status_offline': 'Offline',
  // New keys.
  'customer_display.pair_error_claim_refused': "That code didn't work. Check it on the till and try again.",
  'customer_display.pair_error_collect_refused': 'The till declined, or the code expired. Enter a new code.',
  'customer_display.pair_error_forgotten': 'This display was removed from its till. Enter a new code to pair it again.',
  'customer_display.pair_error_network': "Can't reach the store. Check the connection and try again.",
  'customer_display.pair_error_server': "The store couldn't finish that. Try again.",
  'customer_display.pair_title': 'Pair with a till', 'customer_display.display_name': 'Display name', 'customer_display.pair': 'Pair',
  'customer_display.pair_hint': 'Ask the cashier for a code: Settings › Customer display › Pair a display on the till.',
  'customer_display.default_name': 'Customer display', 'customer_display.check_code': 'Check code',
  'customer_display.confirm_hint': 'The cashier types this code on the till to confirm.',
};

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'sale/customer-display-pairing.tsx');

// Bare words, caught in any quoting: `>W<` as JSX text, `{'W'}`, `{"W"}` and `{`W`}`; the sentences by their first words, anywhere.
const WORDS = ['Pair with a till', 'Code', 'Display name', 'Pair', 'Offline', 'Check code', 'Cancel', 'Customer display'];
const SENTENCES = ['That code didn', 'The till declined', 'This display was removed', "Can't reach the store", 'The store couldn',
  'Ask the cashier for a code', 'The cashier types this code'];
const PATTERNS = [...WORDS.flatMap((word) => [`>${word}<`, `'${word}'`, `"${word}"`, `\`${word}\``]), ...SENTENCES];

/** The patterns left in `source` once its block comments (JSX `{/* … *\/}` too) and line comments are gone. */
function literalsIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  return PATTERNS.filter((pattern) => code.includes(pattern));
}

const ERRORS: DisplayClientError[] = ['claim_refused', 'collect_refused', 'forgotten', 'network', 'server'];

const fr = { fr: {
  'common.cancel': 'Annuler', 'common.code': 'Code d’appairage', 'common.status_offline': 'Hors ligne',
  'customer_display.pair_error_claim_refused': 'Ce code n’a pas fonctionné.', 'customer_display.pair_error_collect_refused': 'La caisse a refusé.',
  'customer_display.pair_error_forgotten': 'Cet écran a été retiré de sa caisse.', 'customer_display.pair_error_network': 'Boutique injoignable.',
  'customer_display.pair_error_server': 'La boutique n’a pas pu terminer.', 'customer_display.pair_title': 'Appairer avec une caisse',
  'customer_display.display_name': 'Nom de l’écran', 'customer_display.pair': 'Appairer', 'customer_display.pair_hint': 'Demandez un code au caissier.',
  'customer_display.default_name': 'Écran client', 'customer_display.check_code': 'Code de vérification',
  'customer_display.confirm_hint': 'Le caissier saisit ce code sur la caisse.',
} };

const LOCALES = [{
  name: 'French reaches each site', wrap: (children: ReactNode) => <I18nProvider locale="fr" resources={fr}>{children}</I18nProvider>,
  copy: fr.fr as Record<string, string>,
}, {
  name: 'English is unchanged without a provider', wrap: (children: ReactNode) => <>{children}</>, copy: TABLE,
}];

const paired = (online: boolean): DisplayClientPhase => ({ phase: 'paired', link: 'open', source: 'peer', online });
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
const value = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;

describe('customer-display-pairing copy catalogue', () => {
  it.each(Object.entries(TABLE))('%s reads %j in English', (key, english) => {
    expect((catalogue as Record<string, string>)[key]).toBe(english);
  });

  it('the pairing screen keeps no hard-coded literal', () => {
    expect(literalsIn(readFileSync(FILE, 'utf8'))).toEqual([]);
  });

  it('the guard catches a word in any quoting and a sentence anywhere, and skips comments', () => {
    expect(literalsIn("/* a */ <Text>{'Pair'}</Text> /* b */")).toEqual(["'Pair'"]);
    expect(literalsIn("// {'Pair'}\n/** default \"Customer display\" */\n")).toEqual([]);
    expect(literalsIn("const s = 'a//b'; <Text>{'Pair'}</Text>\n")).toEqual(["'Pair'"]);
    expect(literalsIn('<Text>\n  The cashier types this code on the till.\n</Text>')).toEqual(['The cashier types this code']);
    expect(literalsIn('<Text>Offline</Text>')).toEqual(['>Offline<']);
  });
});

describe.each(LOCALES)('$name', ({ wrap, copy }) => {
  const show = (phase: DisplayClientPhase, defaultName?: string) => {
    const handlers = { onClaim: vi.fn(), onCancel: vi.fn() };
    render(wrap(<CustomerDisplayPairing client={{ phase, state: initialDisplayState }} defaultName={defaultName} {...handlers} />));
    return handlers;
  };

  it('enter-code: the title, both labels, Pair and the hint', () => {
    show({ phase: 'enter-code' });
    expect(screen.getByText(copy['customer_display.pair_title'])).toBeTruthy();
    expect(screen.getByText(copy['common.code'])).toBeTruthy();
    expect(screen.getByText(copy['customer_display.display_name'])).toBeTruthy();
    expect(screen.getByTestId('display-pair').textContent).toBe(copy['customer_display.pair']);
    expect(screen.getByText(copy['customer_display.pair_hint'])).toBeTruthy();
  });

  it.each(ERRORS)('enter-code with %s shows its message', (error) => {
    show({ phase: 'enter-code', error });
    expect(screen.getByTestId('pairing-error').textContent).toBe(copy[`customer_display.pair_error_${error}`]);
  });

  it('paired and offline: the Offline badge', () => {
    show(paired(false));
    expect(screen.getByTestId('display-offline').textContent).toBe(copy['common.status_offline']);
  });

  it('waiting: Check code, the confirm hint and Cancel', () => {
    show({ phase: 'waiting', checkCode: '4821' });
    expect(screen.getByText(copy['customer_display.check_code'])).toBeTruthy();
    expect(screen.getByText(copy['customer_display.confirm_hint'])).toBeTruthy();
    expect(screen.getByTestId('display-cancel').textContent).toBe(copy['common.cancel']);
  });

  it('D3: with no defaultName the field starts at the catalogue name, and Pair sends it as shown', () => {
    const { onClaim } = show({ phase: 'enter-code' });
    expect(value('display-name')).toBe(copy['customer_display.default_name']);
    type('display-code', '482913');
    fireEvent.click(screen.getByTestId('display-pair'));
    expect(onClaim).toHaveBeenCalledWith('482913', copy['customer_display.default_name']);
  });

  it("D3: a caller's defaultName wins", () => {
    const { onClaim } = show({ phase: 'enter-code' }, 'Till 2 screen');
    expect(value('display-name')).toBe('Till 2 screen');
    type('display-code', '482913');
    fireEvent.click(screen.getByTestId('display-pair'));
    expect(onClaim).toHaveBeenCalledWith('482913', 'Till 2 screen');
  });
});

it('D3: English with no provider and no defaultName sends "Customer display"', () => {
  const onClaim = vi.fn();
  render(<CustomerDisplayPairing client={{ phase: { phase: 'enter-code' }, state: initialDisplayState }} onClaim={onClaim} onCancel={vi.fn()} />);
  type('display-code', '482913');
  fireEvent.click(screen.getByTestId('display-pair'));
  expect(onClaim).toHaveBeenCalledWith('482913', 'Customer display');
});
