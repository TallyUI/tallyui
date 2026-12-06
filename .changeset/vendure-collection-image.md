---
'@tallyui/connector-vendure': minor
---
Category browse tiles show a Vendure collection's featured asset: products now fetch `collections { featuredAsset { id preview } }` and `getCategories` returns it as `imageUrl`. The products schema goes to version 5, so the products collection drops and resyncs once.
