# TallyUI Medusa connector

## Capabilities

- The admin-user connector can edit an order's existing billing or shipping address, one per save. The country cannot change, canceled orders cannot be edited, and status is read-only.

## Errors

Requests with expired or rejected credentials reject with `ConnectorUnauthorizedError`, defined in `@tallyui/core` and re-exported by this connector. `error.status` is `401` (`code: 'unauthorized'`, sign in again) or `403` (`code: 'forbidden'`, signed in but not allowed: the pull retries on the store schedule; don't sign out).

Sign-in itself rejects with `SignInError`.
