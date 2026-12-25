import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cashier, StoreClosure } from '@tallyui/core';
import { closeSession, registerCommandCollection, writeClosure, type RecountResult, type RegisterCommandCollection } from '@tallyui/pos';
import { PortalHost } from '@tallyui/primitives';
import { I18nProvider } from '../i18n';
import { ClosureSheet } from '../register/closure-sheet';
import { RecountSheet, type RecountSheetProps } from '../register/recount-sheet';
import { createRegisterDb, RegisterHarness, seedSession, type RegisterDb } from './register-harness';

const fr = { fr: {
  'register.label_count': '{label} ({number})',
  'common.cash': 'Espèces',
  'register_count.tender_card': 'Carte',
  'register_count.variance_short': 'en moins',
  'register_count.variance_over': 'en trop',
  'closure_sheet.cards_to_check_carried': 'Dont un paiement d’une session précédente',
  'closure_sheet.cards_to_check_carried_number': 'Dont un paiement de la session n° {n}',
  'closure_sheet.cards_to_check_carried_date': 'Dont un paiement de la session n° {n} du {date}',
  'closure_sheet.late_card_payments': 'Paiements par carte dont le résultat est connu après la clôture de la session',
  'closure_sheet.late_card_note': 'Ces paiements concernent des sessions précédentes. Ils sont exclus des ventes, des encaissements et des taxes de ce rapport.',
  'closure_sheet.late_card_confirmed': 'Confirmé · session n° {n} · {amount}',
  'closure_sheet.late_card_confirmed_date': 'Confirmé · session n° {n} du {date} · {amount}',
  'closure_sheet.late_card_not_taken': 'Non encaissé · session n° {n} · {amount}',
  'closure_sheet.late_card_not_taken_date': 'Non encaissé · session n° {n} du {date} · {amount}',
  'closure_sheet.late_card_hold_open': 'Non encaissé, montant toujours bloqué · session n° {n} · {amount}',
  'closure_sheet.late_card_hold_open_date': 'Non encaissé, montant toujours bloqué · session n° {n} du {date} · {amount}',
  'closure_sheet.late_card_add_sale': 'Ajoute cette vente au nombre de ventes et aux taxes.',
  'closure_sheet.late_card_remove_sale': 'Retire cette vente du nombre de ventes et des taxes.',
  'closure_sheet.late_card_in': 'Ajouté',
  'closure_sheet.late_card_out': 'Retiré',
  'closure_sheet.late_card_net': 'Variation nette',
  'closure_sheet.late_card_sales': 'Ventes',
  'closure_sheet.late_card_tax': 'Taxe de {rate} % sur {net}',
  'closure_sheet.late_card_tax_code': 'Taxe de {rate} % ({code}) sur {net}',
  'closure_sheet.late_card_unknown': 'La session n° {n} a été clôturée avec une version antérieure. Cette caisse ne peut pas savoir si ce paiement figurait dans le rapport.',
  'closure_sheet.title': 'Caisse fermée',
  'closure_sheet.approval_unverified': 'Approbation pas encore vérifiée par le magasin',
  'closure_sheet.note': 'Remarque · {note}',
  'closure_sheet.print_z': 'Imprimer le rapport Z',
  'recount_sheet.title': 'Recomptage',
  'recount_sheet.reason': 'Motif du recomptage',
  'recount_sheet.reason_too_long': 'Limitez le motif à 500 caractères',
  'recount_sheet.approval': 'Approbation du responsable',
  'recount_sheet.approval_optional': 'Approbation du responsable (facultative)',
  'recount_sheet.username': 'Identifiant',
  'recount_sheet.password': 'Mot de passe',
  'recount_sheet.offline': 'Connectez-vous pour recompter',
  'recount_sheet.recording': 'Enregistrement…',
  'recount_sheet.record': 'Enregistrer le comptage',
  'recount_sheet.failed': 'Échec du recomptage. Réessayez.',
  'recount_sheet.refused': 'Le magasin a refusé ce recomptage. Réessayez.',
  'recount_sheet.refresh_failed': 'Recomptage enregistré. Échec de l’actualisation de la clôture.',
  'recount_sheet.refusal_approval_required': 'Ce recomptage nécessite une approbation. Saisissez les identifiants d’un responsable.',
  'recount_sheet.refusal_approval_invalid': 'L’identifiant ou le mot de passe est incorrect.',
  'recount_sheet.refusal_approval_forbidden': 'Ce compte ne peut pas approuver les recomptages.',
  'recount_sheet.refusal_approval_locked': 'Trop de mots de passe incorrects. L’approbation est bloquée pour ce compte. Réessayez plus tard.',
  'recount_sheet.refusal_invalid': 'Le magasin a refusé ces montants. Vérifiez-les et réessayez.',
  'recount_sheet.refusal_not_found': 'Cette clôture n’est plus disponible dans le magasin.',
  'register_count.tender_counted': 'Montant compté pour {tender} ({symbol})',
  'register_count.by_notes_and_coins': 'Compter par billets et pièces',
  'closure_panel.title': 'Clôture n° {number}',
  'closure_panel.variance_eyebrow': 'Écart · {word}',
  'closure_panel.counted': 'Compté',
  'closure_panel.expected': 'Attendu',
  'closure_panel.counted_amount': 'Compté : {amount}',
  'closure_panel.sales_amount': 'Ventes : {amount}',
  'closure_panel.refunds_amount': 'Remboursements : {amount}',
  'closure_panel.expected_amount': 'Attendu : {amount}',
  'closure_panel.approved_by': 'Approuvé par {name}',
  'closure_panel.printing': 'Impression…',
  'register_panel.cards_to_check': 'Paiements par carte à vérifier',
  'register_panel.refunds_owed': 'Remboursements dus',
  'common.done': 'Terminé',
} };

const clerk: Cashier = { id: '2', name: 'Sam', permissions: ['refund'] };
const closure: StoreClosure = {
  id: 'z-1', number: 1, registerId: 'r-1', sessionId: 's-1', reason: 'close',
  openedAt: '2026-12-01T08:00:00.000Z', closedAt: '2026-12-01T17:00:00.000Z', printCount: 0, unsyncedCount: 0,
  expected: { cash: 20000 }, counted: { cash: 19500 }, variance: { cash: -500 }, corrections: [],
};

function showRecount(props: Partial<RecountSheetProps> = {}) {
  render(<I18nProvider locale="fr" resources={fr}>
    <RecountSheet closure={closure} currency="EUR" online onRecount={async () => ({ closure })}
      onSaved={vi.fn()} onOpenChange={vi.fn()} {...props} />
    <PortalHost />
  </I18nProvider>);
}

function submit() {
  fireEvent.change(screen.getByTestId('recount-tender-cash'), { target: { value: '195' } });
  fireEvent.change(screen.getByTestId('recount-reason'), { target: { value: 'Miscount' } });
  fireEvent.click(screen.getByTestId('recount-save'));
}

describe('RecountSheet in French', () => {
  afterEach(cleanup);

  it('labels the count fields, reason, offline message and idle action', () => {
    showRecount({ online: false });
    expect(screen.getByText('Recomptage')).toBeTruthy();
    expect(screen.getByTestId('recount-tender-cash-label').textContent).toBe('Montant compté pour Espèces (€)');
    expect(screen.getByTestId('recount-denominations').textContent).toBe('Compter par billets et pièces');
    expect(screen.getByText('Motif du recomptage')).toBeTruthy();
    const reason = screen.getByRole('textbox', { name: 'Motif du recomptage' });
    expect(reason.getAttribute('aria-label')).toBe('Motif du recomptage');
    fireEvent.change(reason, { target: { value: 'a'.repeat(501) } });
    expect(screen.getByTestId('recount-reason-error').textContent).toBe('Limitez le motif à 500 caractères');
    expect(screen.getByTestId('recount-offline').textContent).toBe('Connectez-vous pour recompter');
    expect(screen.getByTestId('recount-save').textContent).toBe('Enregistrer le comptage');
  });

  it.each([
    [clerk, 'Approbation du responsable'],
    [undefined, 'Approbation du responsable (facultative)'],
  ] as const)('labels the approval fields for %j', (cashier, heading) => {
    showRecount({ cashier });
    expect(screen.getByTestId('recount-approval-heading').textContent).toBe(heading);
    expect(screen.getByText('Identifiant')).toBeTruthy();
    expect(screen.getByText('Mot de passe')).toBeTruthy();
  });

  it('labels a pending recount', async () => {
    let finish!: (value: RecountResult) => void;
    showRecount({ onRecount: () => new Promise((resolve) => { finish = resolve; }) });
    submit();
    expect(screen.getByTestId('recount-save').textContent).toBe('Enregistrement…');
    await act(async () => finish({ closure }));
  });

  it.each([
    ['approval_required', 'recount_sheet.refusal_approval_required'],
    ['approval_invalid', 'recount_sheet.refusal_approval_invalid'],
    ['approval_forbidden', 'recount_sheet.refusal_approval_forbidden'],
    ['approval_locked', 'recount_sheet.refusal_approval_locked'],
    ['invalid', 'recount_sheet.refusal_invalid'],
    ['not_found', 'recount_sheet.refusal_not_found'],
    ['something_new', 'recount_sheet.refused'],
  ] as const)('explains a %s refusal', async (refused, key) => {
    showRecount({ onRecount: async () => ({ refused }) as RecountResult });
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(fr.fr[key]);
  });

  it.each([
    ['onRecount', 'recount_sheet.failed'],
    ['onSaved', 'recount_sheet.refresh_failed'],
  ] as const)('explains a failure in %s', async (handler, key) => {
    showRecount({ [handler]: vi.fn().mockRejectedValue(new Error('Offline')) });
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(fr.fr[key]);
  });
});

describe('ClosureSheet in French', () => {
  let db: RegisterDb;
  beforeEach(async () => {
    db = await createRegisterDb();
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  });
  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await db.remove();
  });

  it('translates carried and decided payments and formats fractional rates in French', async () => {
    const session = await seedSession(db, 10000);
    const closed = await closeSession(db.register_sessions, session.id, { counted: { cash: 10000 } });
    const saved = await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 10000,
      otherTenders: {}, movements: [], orders: [], softwareVersion: '1.0.0',
    });
    const card = { order_id: 'o', payment_id: 'p', session_id: 's', closure_number: 12, amount_minor: 800, state: 'captured' };
    await saved.incrementalPatch({ breakdowns: { ...saved.breakdowns,
      cards_to_check: { count: 1, amount_minor: 800, carried: [{ ...card, payment_id: 'c' }] },
      late_card_payments: { lines: [card], unknown: [{ ...card, payment_id: 'u', state: 'failed', hold_released: false }],
        in_minor: 800, net_minor: 800, sale_count: 1, tax_rates: [{ rate_ppm: 81234, net_minor: 740, tax_minor: 60 }] },
    } });
    render(<I18nProvider locale="fr" resources={fr}>
      <RegisterHarness db={db}>
        {register => <ClosureSheet register={register} currency="EUR" onDone={vi.fn()} />}
      </RegisterHarness>
    </I18nProvider>);
    expect(await screen.findByText(fr.fr['closure_sheet.late_card_payments'])).toBeTruthy();
    expect(screen.getByTestId('closure-late-card-note').textContent).toBe(fr.fr['closure_sheet.late_card_note']);
    expect(screen.getByTestId('closure-cards-to-check-carried-c').textContent).toBe('Dont un paiement de la session n° 12€8.00');
    expect(screen.getByTestId('closure-late-card-p').textContent).toBe('Confirmé · session n° 12 · €8.00');
    expect(screen.getByTestId('closure-late-card-totals').textContent).toBe('Ajouté€8.00Variation nette€8.00Ventes+1Taxe de 8,1234 % sur €7.40€0.60');
    expect(screen.getByTestId('closure-late-card-unknown-u').textContent).toBe('Non encaissé, montant toujours bloqué · session n° 12 · €8.00' +
      fr.fr['closure_sheet.late_card_unknown'].replace('{n}', '12'));
  });

  it('labels the figures, approval, note and print states', async () => {
    await db.addCollections({ register_commands: registerCommandCollection() });
    const commands = (db as unknown as { register_commands: RegisterCommandCollection }).register_commands;
    const session = await seedSession(db, 10000);
    const closed = await closeSession(db.register_sessions, session.id, {
      counted: { cash: 6330, external: 2200 }, approvedBy: 'mgr-1', note: 'Float short',
    });
    const saved = await writeClosure({
      closures: db.closures, register: db.register_sessions, storeKey: 'store', session: closed, counted: 6330,
      otherTenders: { external: 2200 }, movements: [], orders: [], softwareVersion: '1.0.0',
      labels: { register_name: '', closed_by_name: '', approved_by_name: 'Morgan Lee' },
    });
    await saved.incrementalPatch({ breakdowns: { ...saved.breakdowns,
      cards_to_check: { count: 1, amount_minor: 700 }, terminal_refunds_owed: { count: 2, amount_minor: 450 },
      payment_methods: { external: { sales_minor: 2500, refunds_minor: 300 } },
    } });
    let finish!: () => void;
    const onPrint = () => new Promise<void>((resolve) => { finish = resolve; });
    render(<I18nProvider locale="fr" resources={fr}>
      <RegisterHarness db={db} overrides={{ commands, capabilities: { orderCreate: 1, register: 3, registerApproval: { thresholdMinor: 500 } } }}>
        {(register) => <ClosureSheet register={register} currency="EUR" onPrint={onPrint} onDone={vi.fn()} />}
      </RegisterHarness>
    </I18nProvider>);
    expect((await screen.findByTestId('closure-title')).textContent).toBe('Caisse fermée');
    expect(screen.getByTestId('closure-number').textContent).toBe('Clôture n° 1');
    expect(screen.getByTestId('closure-variance-eyebrow').textContent).toBe('Écart · en moins');
    expect(screen.getByText('Carte')).toBeTruthy();
    expect(screen.getByTestId('closure-variance-external').textContent).toBe('€22.00 en trop');
    expect(screen.getByText('Compté')).toBeTruthy();
    expect(screen.getByText('Attendu')).toBeTruthy();
    expect(screen.getByTestId('closure-counted-external').textContent).toBe('Compté : €22.00');
    expect(screen.getByTestId('closure-sales-external').textContent).toBe('Ventes : €25.00');
    expect(screen.getByTestId('closure-refunds-external').textContent).toBe('Remboursements : −€3.00');
    expect(screen.getByTestId('closure-expected-external').textContent).toBe('Attendu : €0.00');
    expect(screen.getByText('Paiements par carte à vérifier (1)')).toBeTruthy();
    expect(screen.getByText('Remboursements dus (2)')).toBeTruthy();
    expect(screen.getByTestId('closure-approved-by').textContent).toBe('Approuvé par Morgan Lee');
    expect((await screen.findByTestId('closure-approval-unverified')).textContent).toBe('Approbation pas encore vérifiée par le magasin');
    expect(screen.getByTestId('closure-variance-note').textContent).toBe('Remarque · Float short');
    expect(screen.getByTestId('closure-done').textContent).toBe('Terminé');
    const print = screen.getByTestId('closure-print');
    expect(print.textContent).toBe('Imprimer le rapport Z');
    fireEvent.click(print);
    expect(print.textContent).toBe('Impression…');
    await act(async () => finish());
  });
});
