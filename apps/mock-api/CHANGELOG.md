# @tallyui/mock-api

## 6.65.0

## 6.64.0

## 6.63.0

## 6.62.0

## 6.61.0

## 6.60.0

## 6.59.0

## 6.58.0

## 6.57.0

## 6.56.0

## 6.55.0

## 6.54.0

## 6.53.0

## 6.52.0

## 6.51.0

## 6.50.0

## 6.49.1

## 6.49.0

## 6.48.0

## 6.47.0

## 6.46.0

## 6.45.1

## 6.45.0

## 6.44.0

## 6.43.0

## 6.42.0

## 6.41.0

## 6.40.0

## 6.39.0

## 6.38.0

## 6.37.0

## 6.36.0

## 6.35.0

## 6.34.1

## 6.34.0

## 6.33.0

## 6.32.0

## 6.31.0

## 6.30.0

## 6.29.0

## 6.28.0

## 6.27.0

## 6.26.0

## 6.25.0

## 6.24.0

## 6.23.1

## 6.23.0

## 6.22.0

## 6.21.0

## 6.20.0

## 6.19.0

## 6.18.0

## 6.17.0

## 6.16.1

## 6.16.0

## 6.15.0

## 6.14.0

## 6.13.0

## 6.12.0

## 6.11.0

## 6.10.0

## 6.9.1

## 6.9.0

## 6.8.0

## 6.7.0

## 6.6.0

## 6.5.0

## 6.4.0

## 6.3.0

## 6.2.0

## 6.1.0

## 6.0.0

## 5.13.0

## 5.12.0

## 5.11.0

## 5.10.0

## 5.9.1

## 5.9.0

## 5.8.0

## 5.7.0

## 5.6.1

## 5.6.0

## 5.5.0

## 5.4.0

## 5.3.0

## 5.2.0

## 5.1.0

## 5.0.0

## 4.2.0

## 4.1.0

## 4.0.1

## 4.0.0

## 3.20.1

## 3.20.0

## 3.19.0

## 3.18.0

## 3.17.0

## 3.16.0

## 3.15.0

## 3.14.0

## 3.13.0

## 3.12.0

## 3.11.0

## 3.10.0

## 3.9.2

## 3.9.1

## 3.9.0

## 3.8.0

## 3.7.1

## 3.7.0

## 3.6.0

## 3.5.3

## 3.5.2

## 3.5.1

## 3.5.0

## 3.4.0

## 3.3.0

## 3.2.1

## 3.2.0

## 3.1.1

## 3.1.0

## 3.0.4

## 3.0.3

## 3.0.2

## 3.0.1

## 3.0.0

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

## 2.0.0

### Patch Changes

- [#45](https://github.com/TallyUI/tallyui/pull/45) [`14620d9`](https://github.com/TallyUI/tallyui/commit/14620d9ee5853f61ad5b638acd57f0236e6bcb8f) Thanks [@kilbot](https://github.com/kilbot)! - Fix Vendure product pagination with fixed timestamp windows and ID ordering. Add an opt-in barcode field and stock-location configuration, use available stock from stockLevels, and support the Admin API in the mock.

  Complete pull passes using totalItems, restart empty mid-pass pages, and use a pass-start high-water mark with idle detection to preserve updates in RxDB replication. Include GraphQL error messages on failed HTTP responses. Existing users must set barcodeField to read barcodes: getBarcode now returns undefined unless barcodeField is configured.

  Guard each pull pass against skewed Vendure updatedAt filters and add updatedAtSkewMs to widen lower bounds when the server cannot run with TZ=UTC.
