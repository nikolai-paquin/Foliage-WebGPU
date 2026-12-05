# @foliage/element

The `<foliage-plant>` web component: one plant in any page, no interface. three.js is a peer dependency.

Part of Foliage, an open-source generator for trees, bushes, grass, ferns, flowers and more, each grown from a recipe under 2 KB. The full guide, the recipe format and the plants are in the [Foliage repository](https://github.com/nikolai-paquin/WebGPU-Foliage-Generator) (`docs/USAGE.md`, `docs/RECIPE.md`, `docs/EXPORT.md`).

```html
<script type="module">import '@foliage/element/define';</script>
<foliage-plant recipe='{"kind":"fern","seed":4}'></foliage-plant>
<foliage-plant src="/plants/birch.json"><img src="/birch.jpg" alt="A birch tree"></foliage-plant>
```

It starts when scrolled into view, pauses off screen, honours reduced motion, and shows its children when WebGL is missing. The only request it makes is for the `src` you give it; an inline `recipe` attribute needs none.

MIT licence.
