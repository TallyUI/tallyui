# web

This is a Next.js application generated with
[Create Fumadocs](https://github.com/fuma-nama/fumadocs).

Run development server:

```bash
npm run dev
# or
pnpm dev
# or
yarn dev
```

Open http://localhost:3000 with your browser to see the result.

## Explore

In the project, you can see:

- `lib/source.ts`: Code for content source adapter, [`loader()`](https://fumadocs.dev/docs/headless/source-api) provides the interface to access your content.
- `lib/layout.shared.tsx`: Shared options for layouts, optional but preferred to keep.

| Route                     | Description                                            |
| ------------------------- | ------------------------------------------------------ |
| `app/(home)`              | The route group for your landing page and other pages. |
| `app/docs`                | The documentation layout and pages.                    |
| `app/api/search/route.ts` | The Route Handler for search.                          |

### Fumadocs MDX

A `source.config.ts` config file has been included, you can customise different options like frontmatter schema.

Read the [Introduction](https://fumadocs.dev/docs/mdx) for further details.

## Learn More

To learn more about Next.js and Fumadocs, take a look at the following
resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js
  features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.
- [Fumadocs](https://fumadocs.dev) - learn about Fumadocs

## Changelog page

`pnpm changelog:docs`, run from the repo root, writes the main page `content/docs/changelog.mdx` and the archive pages in `content/docs/(changelog-archive)/changelog/` from the published packages' `CHANGELOG.md` files, released versions only.
Size decides the split: the main page takes the newest versions that fit the budget in `scripts/build-changelog.mjs` and links every older one, which is on an archive page. An archive page is named after its oldest version: `3-0-1.mdx` is `/docs/changelog/3-0-1`.
Changing the size budget or the estimate's constants moves the cuts and so renames archive pages that are already published: add redirects for the old addresses in the same PR. Links of the form `/docs/changelog#301` keep working either way.
Run it in the version PR after `pnpm changeset version`; never edit any of these pages by hand.
A test fails when a generated page is stale.

## What works today page

`content/docs/status.mdx` is written by hand. Refresh it when one of the three apps (wcpos/tallyui-woocommerce, medusapos/app, vendurepos/app) merges a feature: a "works" cell links the merged pull request, or a test file pinned to a commit, and may end with a comma and a few words on what the store needs or how the demo differs. The proof is code or a test on the app's main branch, not its README's not-yet list.
Update the "Checked on" date in the page when you do.
`status.test.ts` fails on a cell in any other form and on one of its listed not-yet cells marked as working. The weekly `status-page-date.yml` workflow goes red when the date is over six weeks old.
