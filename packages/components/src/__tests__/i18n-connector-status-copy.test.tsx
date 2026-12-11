import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../i18n';
import { ConnectorStatus, type ConnectorStatusProps } from '../settings/connector-status';

const fr = { fr: {
  'connector_status.connected': 'Connecté',
  'connector_status.disconnected': 'Déconnecté',
  'connector_status.syncing': 'Synchronisation...',
  'connector_status.error': 'Erreur',
  'connector_status.last_sync': 'Dernière synchro : {time}',
  'connector_status.unsold_one': '{count} produit non vendu sur ce canal',
  'connector_status.unsold_other': '{count} produits non vendus sur ce canal',
  'connector_status.unsold_stale_one': '{count} produit non vendu sur ce canal (dernière vérification échouée)',
  'connector_status.unsold_stale_other': '{count} produits non vendus sur ce canal (dernière vérification échouée)',
} };

function renderStatus(props: Partial<ConnectorStatusProps>) {
  return render(
    <I18nProvider locale="fr" resources={fr}>
      <ConnectorStatus name="WooCommerce" status="connected" {...props} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe('French connector status copy', () => {
  it.each([
    ['connected', 'Connecté'], ['disconnected', 'Déconnecté'],
    ['syncing', 'Synchronisation...'], ['error', 'Erreur'],
  ] as const)('translates the %s status', (status, label) => {
    renderStatus({ status });
    expect(screen.getByText(label)).toBeDefined();
  });

  it('includes the supplied time in the translated last sync line', () => {
    renderStatus({ lastSync: 'il y a 2 minutes' });
    expect(screen.getByText('Dernière synchro : il y a 2 minutes')).toBeDefined();
  });

  it.each([
    [1, false, '1 produit non vendu sur ce canal'],
    [54, false, '54 produits non vendus sur ce canal'],
    [54, true, '54 produits non vendus sur ce canal (dernière vérification échouée)'],
    [1, true, '1 produit non vendu sur ce canal (dernière vérification échouée)'],
  ] as const)('translates the unsold count %i with stale=%s', (unsoldCount, unsoldStale, line) => {
    renderStatus({ unsoldCount, unsoldStale });
    expect(screen.getByText(line)).toBeDefined();
  });

  it.each([0, undefined])('omits the unsold line for count %s', (unsoldCount) => {
    const { container } = renderStatus({ unsoldCount });
    expect(container.textContent).toBe('WooCommerceConnecté');
  });

  it('uses the supplied formatter instead of the catalogue', () => {
    renderStatus({ unsoldCount: 54, unsoldStale: true, formatUnsold: (count, stale) => `custom ${count} ${stale}` });
    expect(screen.getByText('custom 54 true')).toBeDefined();
  });
});
