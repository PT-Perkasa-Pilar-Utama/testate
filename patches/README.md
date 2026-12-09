# Patched dependencies

No package is patched today. The Formisch patch went in 2.0.1: Formisch 1.3 ships a Solid 2 build
under `@formisch/solid/v2`, and the `formisch-forms` skill says how the app uses it. This folder
stays as the place a future patch and its reasons go.

## The `overrides` block in the root `package.json`

```json
"overrides": {
  "source-map-js": "1.2.2"
}
```

The Solid pins are gone with the Formisch patch. They existed because Formisch's old peer range
(`solid-js >=1.6 <2`) made Bun give Formisch a nested `solid-js` of its own, and two copies of
`@solidjs/signals` are two reactive graphs that do not see each other's writes. Formisch 1.3 accepts
Solid 2, so one copy is installed again. The check after any Solid bump is still one line, and it
is not "does it build":

```sh
ls node_modules/.bun | grep -E 'solidjs\+signals|^solid-js@'
```

One entry each. Two means a package's peer range pulled in a second copy. `bun install` alone will
not tell you: it reported "no changes" while `node_modules` still held the old tree, and only a
clean install made the disk match the lockfile.

### The advisory pin

`source-map-js` is pinned past GHSA-68fv-2mgg-jv7q (issue #43). It runs at build time and never
reaches the image or the browser. It is pinned so the build machines do not run the vulnerable code
and Scorecard stays clean.

// ponytail: `source-map-js` can go once `postcss` and Tailwind resolve 1.2.2 or later by themselves.
