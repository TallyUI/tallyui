import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@tallyui/core';
import { I18nProvider } from '../i18n';
import { LiveTabScreen } from '../layout/live-tab-screen';
import { StoreSettingsChoiceScreen } from '../layout/store-settings-choice-screen';
import { ProductCard } from '../product/product-card';
import { createTestConnector, medusaDoc } from './helpers';

const fr = {
  'live_tab.parked_title': 'La caisse est ouverte dans un autre onglet',
  'live_tab.parked_body': 'Cet onglet est en pause. Voulez-vous utiliser la caisse ici ?',
  'live_tab.use_here': 'Utiliser ici',
  'live_tab.blocked_body': 'Fermez l’autre onglet pour utiliser la caisse ici, ou rechargez cet onglet.',
  'live_tab.reload': 'Recharger',
  'store_settings_choice.title': 'Configurer cette caisse',
  'store_settings_choice.body': 'Ce magasin possède plusieurs points de vente. Choisissez celui de cette caisse.',
  'store_settings_choice.region': 'Région',
  'common.country': 'Pays',
  'store_settings_choice.channel': 'Canal de vente',
  'store_settings_choice.continue': 'Continuer',
  'products.not_sold_here': 'Non vendu ici',
};
const french = (children: ReactNode) => <I18nProvider locale="fr" resources={{ fr }}>{children}</I18nProvider>;
const choices = { regions: [{ id: 'r1', name: 'Europe' }], countries: ['de', 'fr'], channels: [{ id: 'k1', name: 'Default' }] };

describe('translated prop defaults', () => {
  it('shows French copy in a parked tab', () => {
    render(french(<LiveTabScreen state="parked" onUseHere={vi.fn()} onReload={vi.fn()} />));
    expect(screen.getByText(fr['live_tab.parked_title'])).toBeDefined();
    expect(screen.getByText(fr['live_tab.parked_body'])).toBeDefined();
    expect(screen.getByText('Utiliser ici')).toBeDefined();
  });

  it('shows French copy in a blocked tab', () => {
    render(french(<LiveTabScreen state="blocked" onUseHere={vi.fn()} onReload={vi.fn()} />));
    expect(screen.getByText(fr['live_tab.blocked_body'])).toBeDefined();
    expect(screen.getByText('Recharger')).toBeDefined();
  });

  it('shows French copy for all three store settings sections', () => {
    render(french(<StoreSettingsChoiceScreen choices={choices} onSubmit={vi.fn()} />));
    expect(screen.getByText(fr['store_settings_choice.title'])).toBeDefined();
    expect(screen.getByText(fr['store_settings_choice.body'])).toBeDefined();
    expect(screen.getByText('Région')).toBeDefined();
    expect(screen.getByText('Pays')).toBeDefined();
    expect(screen.getByText('Canal de vente')).toBeDefined();
    expect(screen.getByText('Continuer')).toBeDefined();
  });

  it('hides a null store settings title and keeps the supplied submit label', () => {
    render(french(<StoreSettingsChoiceScreen choices={choices} onSubmit={vi.fn()} title={null} submitLabel="Go" />));
    expect(screen.queryByText(fr['store_settings_choice.title'])).toBeNull();
    expect(screen.getByText('Go')).toBeDefined();
    expect(screen.queryByText('Continuer')).toBeNull();
  });

  it('shows the French not-sold label for a draft product', () => {
    render(french(
      <ConnectorProvider connector={createTestConnector('medusa')}>
        <ProductCard doc={{ ...medusaDoc, status: 'draft' }} />
      </ConnectorProvider>,
    ));
    expect(screen.getByText('Non vendu ici')).toBeDefined();
  });

  it('keeps the supplied reload label in a blocked tab', () => {
    render(french(<LiveTabScreen state="blocked" onUseHere={vi.fn()} onReload={vi.fn()} reloadLabel="Refresh" />));
    expect(screen.getByText('Refresh')).toBeDefined();
    expect(screen.queryByText('Recharger')).toBeNull();
  });
});
