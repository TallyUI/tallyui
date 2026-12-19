// WCPOS v2's product filter-bar pills (packages/core/src/screens/main/components/product/filter-bar/*-pill.tsx).
import type { ReactElement } from 'react';
import { CurrencyIcon, FeaturedIcon, type ProductFilterChip, WarehouseIcon } from '@tallyui/components';
import { CategoryIcon } from '@tallyui/components/ui/icon/category-icon';

export function demoFilterChipIcon(chip: ProductFilterChip): ReactElement {
  switch (chip) {
    case 'inStock':
      return <WarehouseIcon size={16} />;
    case 'featured':
      return <FeaturedIcon size={16} />;
    case 'onSale':
      return <CurrencyIcon size={16} />;
    case 'category':
    case 'tag':
    case 'brand':
      return <CategoryIcon size={16} />;
  }
}
